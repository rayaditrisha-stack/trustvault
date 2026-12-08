import crypto from 'node:crypto';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import multer from 'multer';
import { pool, withTransaction } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { recordAuditLog, verifyAuditChain } from '../utils/audit.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_STORAGE_DIR = path.resolve(__dirname, '../../private_storage');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_PERMISSIONS = new Set(['VIEW', 'DOWNLOAD']);

export function getPrivateStorageDir() {
  return path.resolve(process.env.PRIVATE_STORAGE_DIR || DEFAULT_STORAGE_DIR);
}

function resolveStoragePath(storageKey) {
  if (!storageKey || typeof storageKey !== 'string' || /[/\\]/.test(storageKey)) {
    throw new Error('Invalid storage key');
  }
  const baseDir = getPrivateStorageDir();
  const resolved = path.resolve(baseDir, storageKey);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Storage path escapes private directory');
  }
  return resolved;
}

async function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    await fsPromises.unlink(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }
}

function buildContentDisposition(dispositionType, filename) {
  const cleanName = String(filename || 'document').replace(/[\r\n\0"]/g, '_');
  const asciiFallback = cleanName.replace(/[^\x20-\x7E]/g, '_') || 'document';
  const encoded = encodeURIComponent(cleanName);
  return `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    const dir = getPrivateStorageDir();
    fs.mkdir(dir, { recursive: true }, (err) => {
      cb(err, dir);
    });
  },
  filename: (_req, _file, cb) => {
    cb(null, crypto.randomUUID());
  },
});

const maxFileSizeBytes = Number(process.env.MAX_FILE_SIZE_BYTES) || 50 * 1024 * 1024;
const upload = multer({
  storage,
  limits: {
    fileSize: maxFileSizeBytes,
  },
});

function handleUpload(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ error: 'Uploaded file exceeds maximum allowed size' });
      }
      return res.status(400).json({ error: err.message });
    }
    return next(err);
  });
}

function isOwnerOrAdmin(doc, user) {
  return doc.owner_id === user.id || user.role === 'ADMIN';
}

async function findDocumentById(id) {
  const result = await pool.query(
    `SELECT id, owner_id, title, original_filename, mime_type, file_size, storage_key, created_at
     FROM documents
     WHERE id = $1`,
    [id]
  );
  return result.rowCount > 0 ? result.rows[0] : null;
}

async function getSharePermission(documentId, userId) {
  const result = await pool.query(
    `SELECT permission
     FROM document_shares
     WHERE document_id = $1 AND shared_with_user_id = $2`,
    [documentId, userId]
  );
  return result.rowCount > 0 ? result.rows[0].permission : null;
}

function formatPublicDocument(doc) {
  return {
    id: doc.id,
    owner_id: doc.owner_id,
    title: doc.title,
    original_filename: doc.original_filename,
    mime_type: doc.mime_type,
    file_size: Number(doc.file_size),
    created_at: doc.created_at,
  };
}

const documentsRouter = Router();
documentsRouter.use(requireAuth);

// 2. POST /api/documents
documentsRouter.post('/', handleUpload, async (req, res, next) => {
  const uploadedFile = req.file;
  if (!uploadedFile) {
    return res.status(400).json({ error: 'A file upload ("file") is required' });
  }

  const rawTitle = req.body?.title;
  if (rawTitle !== undefined && typeof rawTitle !== 'string') {
    await safeUnlink(uploadedFile.path);
    return res.status(400).json({ error: 'Document title must be a string' });
  }

  const title = (rawTitle || '').trim() || uploadedFile.originalname;
  const storageKey = uploadedFile.filename;
  const mimeType = uploadedFile.mimetype || 'application/octet-stream';

  try {
    const document = await withTransaction(async (client) => {
      const insertResult = await client.query(
        `INSERT INTO documents (
           owner_id,
           title,
           original_filename,
           mime_type,
           file_size,
           storage_key
         )
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, owner_id, title, original_filename, mime_type, file_size, created_at`,
        [
          req.user.id,
          title,
          uploadedFile.originalname,
          mimeType,
          uploadedFile.size,
          storageKey,
        ]
      );

      const createdDoc = insertResult.rows[0];

      await recordAuditLog({
        client,
        actorId: req.user.id,
        action: 'UPLOAD',
        documentId: createdDoc.id,
        metadata: {
          title: createdDoc.title,
          originalFilename: createdDoc.original_filename,
          mimeType: createdDoc.mime_type,
          fileSize: Number(createdDoc.file_size),
        },
      });

      return createdDoc;
    });

    return res.status(201).json({ document: formatPublicDocument(document) });
  } catch (error) {
    await safeUnlink(uploadedFile.path);
    return next(error);
  }
});

// 3. GET /api/documents
documentsRouter.get('/', async (req, res, next) => {
  try {
    const ownedResult = await pool.query(
      `SELECT id, owner_id, title, original_filename, mime_type, file_size, created_at
       FROM documents
       WHERE owner_id = $1
       ORDER BY created_at DESC`,
      [req.user.id]
    );

    const ownedIds = ownedResult.rows.map((doc) => doc.id);
    const sharesByDocId = new Map();

    if (ownedIds.length > 0) {
      const sharesResult = await pool.query(
        `SELECT ds.id, ds.document_id, ds.shared_with_user_id, u.email AS shared_with_email,
                ds.permission, ds.created_at
         FROM document_shares ds
         JOIN users u ON u.id = ds.shared_with_user_id
         WHERE ds.document_id = ANY($1::uuid[])
         ORDER BY ds.created_at DESC`,
        [ownedIds]
      );

      for (const share of sharesResult.rows) {
        if (!sharesByDocId.has(share.document_id)) {
          sharesByDocId.set(share.document_id, []);
        }
        sharesByDocId.get(share.document_id).push({
          id: share.id,
          shared_with_user_id: share.shared_with_user_id,
          shared_with_email: share.shared_with_email,
          permission: share.permission,
          created_at: share.created_at,
        });
      }
    }

    const owned = ownedResult.rows.map((doc) => ({
      ...formatPublicDocument(doc),
      shares: sharesByDocId.get(doc.id) || [],
    }));

    const sharedResult = await pool.query(
      `SELECT d.id, d.owner_id, u.email AS owner_email, d.title, d.original_filename,
              d.mime_type, d.file_size, d.created_at,
              ds.permission, ds.created_at AS shared_at
       FROM document_shares ds
       JOIN documents d ON d.id = ds.document_id
       JOIN users u ON u.id = d.owner_id
       WHERE ds.shared_with_user_id = $1
       ORDER BY ds.created_at DESC`,
      [req.user.id]
    );

    const sharedWithMe = sharedResult.rows.map((row) => ({
      ...formatPublicDocument(row),
      owner_email: row.owner_email,
      permission: row.permission,
      shared_at: row.shared_at,
    }));

    return res.status(200).json({ owned, sharedWithMe });
  } catch (error) {
    return next(error);
  }
});

// 4. POST /api/documents/:id/share
documentsRouter.post('/:id/share', async (req, res, next) => {
  const { id } = req.params;
  if (!UUID_REGEX.test(id)) {
    return res.status(400).json({ error: 'Invalid document ID' });
  }

  try {
    const doc = await findDocumentById(id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }

    if (!isOwnerOrAdmin(doc, req.user)) {
      await recordAuditLog({
        actorId: req.user.id,
        action: 'DENIED_ACCESS',
        documentId: doc.id,
        metadata: {
          endpoint: 'POST /api/documents/:id/share',
          reason: 'not_owner',
        },
      });
      return res.status(403).json({ error: 'Only the document owner or an admin can share it' });
    }

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const permission =
      typeof req.body?.permission === 'string' ? req.body.permission.trim().toUpperCase() : '';

    if (!EMAIL_REGEX.test(email)) {
      return res.status(400).json({ error: 'A valid target user email is required' });
    }
    if (!VALID_PERMISSIONS.has(permission)) {
      return res.status(400).json({ error: 'Permission must be VIEW or DOWNLOAD' });
    }

    const targetResult = await pool.query(
      'SELECT id, email FROM users WHERE email = $1',
      [email]
    );
    if (targetResult.rowCount === 0) {
      return res.status(404).json({ error: 'Target user not found' });
    }
    const targetUser = targetResult.rows[0];

    if (targetUser.id === doc.owner_id) {
      return res.status(400).json({ error: 'Cannot share a document with its owner' });
    }

    const share = await withTransaction(async (client) => {
      const upsertResult = await client.query(
        `INSERT INTO document_shares (document_id, shared_with_user_id, permission)
         VALUES ($1, $2, $3)
         ON CONFLICT (document_id, shared_with_user_id)
         DO UPDATE SET permission = EXCLUDED.permission
         RETURNING id, document_id, shared_with_user_id, permission, created_at`,
        [doc.id, targetUser.id, permission]
      );

      const savedShare = upsertResult.rows[0];

      await recordAuditLog({
        client,
        actorId: req.user.id,
        action: 'SHARE',
        documentId: doc.id,
        metadata: {
          sharedWithUserId: targetUser.id,
          sharedWithEmail: targetUser.email,
          permission,
        },
      });

      return savedShare;
    });

    return res.status(200).json({
      share: {
        ...share,
        shared_with_email: targetUser.email,
      },
    });
  } catch (error) {
    return next(error);
  }
});

// 5. DELETE /api/documents/:id/share/:targetUserId
documentsRouter.delete('/:id/share/:targetUserId', async (req, res, next) => {
  const { id, targetUserId } = req.params;
  if (!UUID_REGEX.test(id) || !UUID_REGEX.test(targetUserId)) {
    return res.status(400).json({ error: 'Invalid document or user ID' });
  }

  try {
    const doc = await findDocumentById(id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }

    if (!isOwnerOrAdmin(doc, req.user)) {
      await recordAuditLog({
        actorId: req.user.id,
        action: 'DENIED_ACCESS',
        documentId: doc.id,
        metadata: {
          endpoint: 'DELETE /api/documents/:id/share/:targetUserId',
          reason: 'not_owner',
          targetUserId,
        },
      });
      return res.status(403).json({ error: 'Only the document owner or an admin can revoke access' });
    }

    const deleted = await withTransaction(async (client) => {
      const deleteResult = await client.query(
        `DELETE FROM document_shares
         WHERE document_id = $1 AND shared_with_user_id = $2
         RETURNING id, permission`,
        [doc.id, targetUserId]
      );

      if (deleteResult.rowCount === 0) {
        return null;
      }

      await recordAuditLog({
        client,
        actorId: req.user.id,
        action: 'REVOKE',
        documentId: doc.id,
        metadata: {
          targetUserId,
          previousPermission: deleteResult.rows[0].permission,
        },
      });

      return deleteResult.rows[0];
    });

    if (!deleted) {
      return res.status(404).json({ error: 'Share access record not found' });
    }

    return res.status(200).json({ message: 'Share access revoked' });
  } catch (error) {
    return next(error);
  }
});

// 6. DELETE /api/documents/:id
documentsRouter.delete('/:id', async (req, res, next) => {
  const { id } = req.params;
  if (!UUID_REGEX.test(id)) {
    return res.status(400).json({ error: 'Invalid document ID' });
  }

  try {
    const doc = await findDocumentById(id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }

    if (!isOwnerOrAdmin(doc, req.user)) {
      await recordAuditLog({
        actorId: req.user.id,
        action: 'DENIED_ACCESS',
        documentId: doc.id,
        metadata: {
          endpoint: 'DELETE /api/documents/:id',
          reason: 'not_owner',
        },
      });
      return res.status(403).json({ error: 'Only the document owner or an admin can delete it' });
    }

    await withTransaction(async (client) => {
      await client.query('DELETE FROM documents WHERE id = $1', [doc.id]);

      await recordAuditLog({
        client,
        actorId: req.user.id,
        action: 'DELETE',
        documentId: doc.id,
        metadata: {
          title: doc.title,
          originalFilename: doc.original_filename,
        },
      });
    });

    const filePath = resolveStoragePath(doc.storage_key);
    await safeUnlink(filePath);

    return res.status(200).json({ message: 'Document deleted' });
  } catch (error) {
    return next(error);
  }
});

// 7. GET /api/documents/:id/view
documentsRouter.get('/:id/view', async (req, res, next) => {
  const { id } = req.params;
  if (!UUID_REGEX.test(id)) {
    return res.status(400).json({ error: 'Invalid document ID' });
  }

  try {
    const doc = await findDocumentById(id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }

    let allowed = isOwnerOrAdmin(doc, req.user);
    if (!allowed) {
      const permission = await getSharePermission(doc.id, req.user.id);
      allowed = permission === 'VIEW' || permission === 'DOWNLOAD';
    }

    if (!allowed) {
      await recordAuditLog({
        actorId: req.user.id,
        action: 'DENIED_ACCESS',
        documentId: doc.id,
        metadata: {
          endpoint: 'GET /api/documents/:id/view',
          reason: 'no_view_permission',
        },
      });
      return res.status(403).json({ error: 'You do not have permission to view this document' });
    }

    const filePath = resolveStoragePath(doc.storage_key);
    try {
      await fsPromises.access(filePath, fs.constants.R_OK);
    } catch {
      return res.status(404).json({ error: 'Document file not found in storage' });
    }

    await recordAuditLog({
      actorId: req.user.id,
      action: 'VIEW',
      documentId: doc.id,
      metadata: {
        mimeType: doc.mime_type,
      },
    });

    const allowedOrigin =
      process.env.FRONTEND_URL || process.env.CORS_ORIGIN || 'http://localhost:5173';
    res.removeHeader('X-Frame-Options');
    res.setHeader('Content-Security-Policy', `frame-ancestors 'self' ${allowedOrigin}`);
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', buildContentDisposition('inline', doc.original_filename));
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const stream = fs.createReadStream(filePath);
    stream.on('error', (err) => next(err));
    return stream.pipe(res);
  } catch (error) {
    return next(error);
  }
});

// 8. GET /api/documents/:id/download
documentsRouter.get('/:id/download', async (req, res, next) => {
  const { id } = req.params;
  if (!UUID_REGEX.test(id)) {
    return res.status(400).json({ error: 'Invalid document ID' });
  }

  try {
    const doc = await findDocumentById(id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }

    let allowed = isOwnerOrAdmin(doc, req.user);
    let sharePermission = null;
    if (!allowed) {
      sharePermission = await getSharePermission(doc.id, req.user.id);
      allowed = sharePermission === 'DOWNLOAD';
    }

    if (!allowed) {
      await recordAuditLog({
        actorId: req.user.id,
        action: 'DENIED_ACCESS',
        documentId: doc.id,
        metadata: {
          endpoint: 'GET /api/documents/:id/download',
          reason:
            sharePermission === 'VIEW'
              ? 'view_only_permission_cannot_download'
              : 'no_download_permission',
        },
      });
      return res.status(403).json({ error: 'You do not have permission to download this document' });
    }

    const filePath = resolveStoragePath(doc.storage_key);
    try {
      await fsPromises.access(filePath, fs.constants.R_OK);
    } catch {
      return res.status(404).json({ error: 'Document file not found in storage' });
    }

    await recordAuditLog({
      actorId: req.user.id,
      action: 'DOWNLOAD',
      documentId: doc.id,
      metadata: {
        originalFilename: doc.original_filename,
        fileSize: Number(doc.file_size),
      },
    });

    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      buildContentDisposition('attachment', doc.original_filename)
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const stream = fs.createReadStream(filePath);
    stream.on('error', (err) => next(err));
    return stream.pipe(res);
  } catch (error) {
    return next(error);
  }
});

// 9a. GET /api/documents/:id/audit
documentsRouter.get('/:id/audit', async (req, res, next) => {
  const { id } = req.params;
  if (!UUID_REGEX.test(id)) {
    return res.status(400).json({ error: 'Invalid document ID' });
  }

  try {
    const doc = await findDocumentById(id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found' });
    }

    if (!isOwnerOrAdmin(doc, req.user)) {
      await recordAuditLog({
        actorId: req.user.id,
        action: 'DENIED_ACCESS',
        documentId: doc.id,
        metadata: {
          endpoint: 'GET /api/documents/:id/audit',
          reason: 'not_owner',
        },
      });
      return res.status(403).json({ error: 'Only the document owner or an admin can view its audit log' });
    }

    const logsResult = await pool.query(
      `SELECT a.id, a.actor_id, u.email AS actor_email, a.action, a.document_id,
              COALESCE(d.title, a.metadata->>'title') AS document_title,
              a.metadata, a.prev_hash, a.entry_hash, a.created_at
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_id
       LEFT JOIN documents d ON d.id = a.document_id
       WHERE a.document_id = $1
       ORDER BY a.id DESC`,
      [doc.id]
    );

    return res.status(200).json({ logs: logsResult.rows });
  } catch (error) {
    return next(error);
  }
});

// 9b. GET /api/audit & GET /api/audit/verify
const auditRouter = Router();
auditRouter.use(requireAuth);

auditRouter.get('/', async (req, res, next) => {
  try {
    const isAdmin = req.user.role === 'ADMIN';
    const logsResult = isAdmin
      ? await pool.query(
          `SELECT a.id, a.actor_id, u.email AS actor_email, a.action, a.document_id,
                  COALESCE(d.title, a.metadata->>'title') AS document_title,
                  a.metadata, a.prev_hash, a.entry_hash, a.created_at
           FROM audit_logs a
           LEFT JOIN users u ON u.id = a.actor_id
           LEFT JOIN documents d ON d.id = a.document_id
           ORDER BY a.id DESC
           LIMIT 200`
        )
      : await pool.query(
          `SELECT a.id, a.actor_id, u.email AS actor_email, a.action, a.document_id,
                  COALESCE(d.title, a.metadata->>'title') AS document_title,
                  a.metadata, a.prev_hash, a.entry_hash, a.created_at
           FROM audit_logs a
           LEFT JOIN users u ON u.id = a.actor_id
           LEFT JOIN documents d ON d.id = a.document_id
           WHERE a.actor_id = $1 OR d.owner_id = $1
           ORDER BY a.id DESC
           LIMIT 200`,
          [req.user.id]
        );

    return res.status(200).json({ logs: logsResult.rows });
  } catch (error) {
    return next(error);
  }
});

auditRouter.get('/verify', async (_req, res, next) => {
  try {
    const result = await verifyAuditChain(pool);
    return res.status(200).json({
      valid: result.valid,
      totalEntries: result.totalEntries,
      brokenAtId: result.brokenAtId ?? null,
    });
  } catch (error) {
    return next(error);
  }
});

export { auditRouter };
export default documentsRouter;
