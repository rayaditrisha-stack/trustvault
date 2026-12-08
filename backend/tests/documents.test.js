import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pool } from '../src/db/pool.js';
import { createApp } from '../src/app.js';
import { signAuthToken, getCookieName } from '../src/middleware/auth.js';

process.env.JWT_SECRET = 'test-secret-for-trustvault-unit-tests-32chars';

describe('document management, access control, and audit endpoints', () => {
  let server;
  let baseUrl;
  let tempStorageDir;
  let originalQuery;
  let originalConnect;
  let originalStorageEnv;

  const users = new Map();
  const documents = new Map();
  const shares = [];
  const auditLogs = [];

  const owner = {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'owner@example.com',
    role: 'USER',
  };
  const viewer = {
    id: '22222222-2222-4222-8222-222222222222',
    email: 'viewer@example.com',
    role: 'USER',
  };
  const outsider = {
    id: '33333333-3333-4333-8333-333333333333',
    email: 'outsider@example.com',
    role: 'USER',
  };
  const admin = {
    id: '44444444-4444-4444-8444-444444444444',
    email: 'admin@example.com',
    role: 'ADMIN',
  };

  function cookieFor(user) {
    return `${getCookieName()}=${signAuthToken(user)}`;
  }

  before(async () => {
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trustvault-storage-'));
    originalStorageEnv = process.env.PRIVATE_STORAGE_DIR;
    process.env.PRIVATE_STORAGE_DIR = tempStorageDir;

    originalQuery = pool.query.bind(pool);
    originalConnect = pool.connect.bind(pool);

    const fakeQuery = async (sql, params = []) => {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (normalized.startsWith('BEGIN') || normalized.startsWith('COMMIT') || normalized.startsWith('ROLLBACK') || normalized.startsWith('LOCK TABLE')) {
        return { rowCount: 0, rows: [] };
      }

      if (normalized.includes('INSERT INTO documents')) {
        const doc = {
          id: crypto.randomUUID(),
          owner_id: params[0],
          title: params[1],
          original_filename: params[2],
          mime_type: params[3],
          file_size: params[4],
          storage_key: params[5],
          created_at: new Date(),
        };
        documents.set(doc.id, doc);
        return { rowCount: 1, rows: [doc] };
      }

      if (normalized.includes('FROM documents WHERE id = $1')) {
        const doc = documents.get(params[0]);
        return doc ? { rowCount: 1, rows: [doc] } : { rowCount: 0, rows: [] };
      }

      if (normalized.includes('FROM documents WHERE owner_id = $1')) {
        const rows = [...documents.values()].filter((d) => d.owner_id === params[0]);
        return { rowCount: rows.length, rows };
      }

      if (normalized.includes('FROM document_shares ds JOIN users u') && normalized.includes('ANY($1::uuid[])')) {
        const docIds = new Set(params[0]);
        const rows = shares
          .filter((s) => docIds.has(s.document_id))
          .map((s) => ({
            ...s,
            shared_with_email: users.get(s.shared_with_user_id)?.email || null,
          }));
        return { rowCount: rows.length, rows };
      }

      if (normalized.includes('FROM document_shares ds JOIN documents d')) {
        const userId = params[0];
        const rows = shares
          .filter((s) => s.shared_with_user_id === userId)
          .map((s) => {
            const doc = documents.get(s.document_id);
            return {
              ...doc,
              owner_email: users.get(doc.owner_id)?.email || null,
              permission: s.permission,
              shared_at: s.created_at,
            };
          });
        return { rowCount: rows.length, rows };
      }

      if (normalized.includes('SELECT id, email FROM users WHERE email = $1')) {
        for (const u of users.values()) {
          if (u.email === params[0]) return { rowCount: 1, rows: [{ id: u.id, email: u.email }] };
        }
        return { rowCount: 0, rows: [] };
      }

      if (normalized.includes('INSERT INTO document_shares')) {
        const [documentId, sharedWithUserId, permission] = params;
        let existing = shares.find(
          (s) => s.document_id === documentId && s.shared_with_user_id === sharedWithUserId
        );
        if (existing) {
          existing.permission = permission;
        } else {
          existing = {
            id: crypto.randomUUID(),
            document_id: documentId,
            shared_with_user_id: sharedWithUserId,
            permission,
            created_at: new Date(),
          };
          shares.push(existing);
        }
        return { rowCount: 1, rows: [existing] };
      }

      if (normalized.includes('SELECT permission FROM document_shares')) {
        const [documentId, userId] = params;
        const found = shares.find(
          (s) => s.document_id === documentId && s.shared_with_user_id === userId
        );
        return found ? { rowCount: 1, rows: [{ permission: found.permission }] } : { rowCount: 0, rows: [] };
      }

      if (normalized.includes('DELETE FROM document_shares')) {
        const [documentId, targetUserId] = params;
        const idx = shares.findIndex(
          (s) => s.document_id === documentId && s.shared_with_user_id === targetUserId
        );
        if (idx === -1) return { rowCount: 0, rows: [] };
        const [removed] = shares.splice(idx, 1);
        return { rowCount: 1, rows: [{ id: removed.id, permission: removed.permission }] };
      }

      if (normalized.includes('DELETE FROM documents WHERE id = $1')) {
        const docId = params[0];
        documents.delete(docId);
        for (let i = shares.length - 1; i >= 0; i -= 1) {
          if (shares[i].document_id === docId) shares.splice(i, 1);
        }
        return { rowCount: 1, rows: [] };
      }

      if (normalized.includes('SELECT entry_hash FROM audit_logs')) {
        if (auditLogs.length === 0) return { rowCount: 0, rows: [] };
        return { rowCount: 1, rows: [{ entry_hash: auditLogs[auditLogs.length - 1].entry_hash }] };
      }

      if (normalized.includes('INSERT INTO audit_logs')) {
        const entry = {
          id: auditLogs.length + 1,
          actor_id: params[0],
          action: params[1],
          document_id: params[2],
          metadata: JSON.parse(params[3]),
          prev_hash: params[4],
          entry_hash: params[5],
          created_at: new Date(params[6]),
        };
        auditLogs.push(entry);
        return { rowCount: 1, rows: [entry] };
      }

      if (normalized.includes('FROM audit_logs a LEFT JOIN users u')) {
        let rows = auditLogs.slice().reverse();
        if (normalized.includes('WHERE a.document_id = $1')) {
          rows = rows.filter((a) => a.document_id === params[0]);
        } else if (normalized.includes('WHERE a.actor_id = $1 OR d.owner_id = $1')) {
          rows = rows.filter((a) => {
            const doc = a.document_id ? documents.get(a.document_id) : null;
            return a.actor_id === params[0] || (doc && doc.owner_id === params[0]);
          });
        }
        const enriched = rows.map((a) => {
          const doc = a.document_id ? documents.get(a.document_id) : null;
          return {
            ...a,
            actor_email: users.get(a.actor_id)?.email || null,
            document_title: doc?.title || a.metadata?.title || null,
          };
        });
        return { rowCount: enriched.length, rows: enriched };
      }

      if (normalized.includes('FROM audit_logs ORDER BY id ASC')) {
        return { rowCount: auditLogs.length, rows: auditLogs };
      }

      return { rowCount: 0, rows: [] };
    };

    pool.query = fakeQuery;
    pool.connect = async () => ({
      query: fakeQuery,
      release() {},
    });

    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(async () => {
    users.clear();
    documents.clear();
    shares.length = 0;
    auditLogs.length = 0;
    for (const u of [owner, viewer, outsider, admin]) {
      users.set(u.id, u);
    }
    const existingFiles = await fs.readdir(tempStorageDir);
    await Promise.all(existingFiles.map((f) => fs.unlink(path.join(tempStorageDir, f))));
  });

  after(async () => {
    pool.query = originalQuery;
    pool.connect = originalConnect;
    if (originalStorageEnv === undefined) {
      delete process.env.PRIVATE_STORAGE_DIR;
    } else {
      process.env.PRIVATE_STORAGE_DIR = originalStorageEnv;
    }
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(tempStorageDir, { recursive: true, force: true });
  });

  async function uploadSampleDocument(cookie, title = 'Secret Contract', content = 'Confidential PDF body') {
    const form = new FormData();
    form.append('title', title);
    form.append('file', new Blob([content], { type: 'text/plain' }), 'contract.txt');

    const res = await fetch(`${baseUrl}/api/documents`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: form,
    });
    return { res, body: await res.json() };
  }

  it('uploads into private_storage with UUID key, lists owned & sharedWithMe, and never exposes static files', async () => {
    const { res, body } = await uploadSampleDocument(cookieFor(owner));
    assert.equal(res.status, 201);
    assert.equal(body.document.title, 'Secret Contract');
    assert.equal(body.document.original_filename, 'contract.txt');
    assert.equal(body.document.storage_key, undefined);

    const files = await fs.readdir(tempStorageDir);
    assert.equal(files.length, 1);
    assert.match(files[0], /^[0-9a-f-]{36}$/i);

    // Ensure private_storage is not statically exposed
    const staticAttempt = await fetch(`${baseUrl}/private_storage/${files[0]}`);
    assert.equal(staticAttempt.status, 404);

    // Ensure UPLOAD audit log was written
    assert.equal(auditLogs.length, 1);
    assert.equal(auditLogs[0].action, 'UPLOAD');
    assert.equal(auditLogs[0].document_id, body.document.id);

    // Owner lists documents
    const listRes = await fetch(`${baseUrl}/api/documents`, {
      headers: { Cookie: cookieFor(owner) },
    });
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.owned.length, 1);
    assert.equal(listBody.sharedWithMe.length, 0);
  });

  it('enforces VIEW vs DOWNLOAD permissions, logs DENIED_ACCESS, and supports share upsert & revocation', async () => {
    const { body: up } = await uploadSampleDocument(cookieFor(owner), 'Board Deck', 'Top Secret Content');
    const docId = up.document.id;

    // Non-owner cannot share
    const badShare = await fetch(`${baseUrl}/api/documents/${docId}/share`, {
      method: 'POST',
      headers: { Cookie: cookieFor(outsider), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: viewer.email, permission: 'VIEW' }),
    });
    assert.equal(badShare.status, 403);
    assert.equal(auditLogs.at(-1).action, 'DENIED_ACCESS');

    // Owner shares with viewer as VIEW
    const shareRes = await fetch(`${baseUrl}/api/documents/${docId}/share`, {
      method: 'POST',
      headers: { Cookie: cookieFor(owner), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: viewer.email, permission: 'VIEW' }),
    });
    assert.equal(shareRes.status, 200);
    assert.equal(auditLogs.at(-1).action, 'SHARE');

    // Viewer sees it in sharedWithMe
    const viewerList = await fetch(`${baseUrl}/api/documents`, {
      headers: { Cookie: cookieFor(viewer) },
    });
    const viewerListBody = await viewerList.json();
    assert.equal(viewerListBody.sharedWithMe.length, 1);
    assert.equal(viewerListBody.sharedWithMe[0].permission, 'VIEW');

    // Viewer CAN view inline
    const viewRes = await fetch(`${baseUrl}/api/documents/${docId}/view`, {
      headers: { Cookie: cookieFor(viewer) },
    });
    assert.equal(viewRes.status, 200);
    assert.match(viewRes.headers.get('content-disposition'), /^inline;/);
    assert.equal(viewRes.headers.get('x-frame-options'), null);
    assert.equal(viewRes.headers.get('cross-origin-resource-policy'), 'cross-origin');
    assert.equal(await viewRes.text(), 'Top Secret Content');
    assert.equal(auditLogs.at(-1).action, 'VIEW');

    // Viewer CANNOT download with VIEW-only permission
    const deniedDownload = await fetch(`${baseUrl}/api/documents/${docId}/download`, {
      headers: { Cookie: cookieFor(viewer) },
    });
    assert.equal(deniedDownload.status, 403);
    assert.equal(auditLogs.at(-1).action, 'DENIED_ACCESS');

    // Outsider CANNOT view
    const deniedView = await fetch(`${baseUrl}/api/documents/${docId}/view`, {
      headers: { Cookie: cookieFor(outsider) },
    });
    assert.equal(deniedView.status, 403);
    assert.equal(auditLogs.at(-1).action, 'DENIED_ACCESS');

    // Owner upgrades share to DOWNLOAD (upsert)
    const upgradeRes = await fetch(`${baseUrl}/api/documents/${docId}/share`, {
      method: 'POST',
      headers: { Cookie: cookieFor(owner), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: viewer.email, permission: 'DOWNLOAD' }),
    });
    assert.equal(upgradeRes.status, 200);

    // Viewer CAN now download as attachment
    const dlRes = await fetch(`${baseUrl}/api/documents/${docId}/download`, {
      headers: { Cookie: cookieFor(viewer) },
    });
    assert.equal(dlRes.status, 200);
    assert.match(dlRes.headers.get('content-disposition'), /^attachment;/);
    assert.equal(await dlRes.text(), 'Top Secret Content');
    assert.equal(auditLogs.at(-1).action, 'DOWNLOAD');

    // Non-owner cannot revoke
    const badRevoke = await fetch(`${baseUrl}/api/documents/${docId}/share/${viewer.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookieFor(outsider) },
    });
    assert.equal(badRevoke.status, 403);
    assert.equal(auditLogs.at(-1).action, 'DENIED_ACCESS');

    // Owner revokes access -> immediately blocked
    const revokeRes = await fetch(`${baseUrl}/api/documents/${docId}/share/${viewer.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookieFor(owner) },
    });
    assert.equal(revokeRes.status, 200);
    assert.equal(auditLogs.at(-1).action, 'REVOKE');

    const postRevokeView = await fetch(`${baseUrl}/api/documents/${docId}/view`, {
      headers: { Cookie: cookieFor(viewer) },
    });
    assert.equal(postRevokeView.status, 403);
    assert.equal(auditLogs.at(-1).action, 'DENIED_ACCESS');
  });

  it('allows owner/admin audit viewing, deletes file + DB record on DELETE, and verifies hash chain', async () => {
    const { body: up } = await uploadSampleDocument(cookieFor(owner), 'Tax Return', '2026 numbers');
    const docId = up.document.id;

    // Non-owner cannot read document audit log
    const deniedAudit = await fetch(`${baseUrl}/api/documents/${docId}/audit`, {
      headers: { Cookie: cookieFor(outsider) },
    });
    assert.equal(deniedAudit.status, 403);

    // Owner and Admin can read document audit log
    const ownerAudit = await fetch(`${baseUrl}/api/documents/${docId}/audit`, {
      headers: { Cookie: cookieFor(owner) },
    });
    assert.equal(ownerAudit.status, 200);
    const ownerAuditBody = await ownerAudit.json();
    assert.ok(ownerAuditBody.logs.length >= 2);

    const adminAudit = await fetch(`${baseUrl}/api/documents/${docId}/audit`, {
      headers: { Cookie: cookieFor(admin) },
    });
    assert.equal(adminAudit.status, 200);

    // Non-owner cannot delete document
    const badDelete = await fetch(`${baseUrl}/api/documents/${docId}`, {
      method: 'DELETE',
      headers: { Cookie: cookieFor(outsider) },
    });
    assert.equal(badDelete.status, 403);

    // Owner deletes document -> file removed from storage + DELETE logged
    const delRes = await fetch(`${baseUrl}/api/documents/${docId}`, {
      method: 'DELETE',
      headers: { Cookie: cookieFor(owner) },
    });
    assert.equal(delRes.status, 200);
    assert.equal(auditLogs.at(-1).action, 'DELETE');
    const remainingFiles = await fs.readdir(tempStorageDir);
    assert.equal(remainingFiles.length, 0);

    // /api/audit lists user-scoped and admin-scoped logs
    const ownerLedgerRes = await fetch(`${baseUrl}/api/audit`, {
      headers: { Cookie: cookieFor(owner) },
    });
    assert.equal(ownerLedgerRes.status, 200);
    const ownerLedgerBody = await ownerLedgerRes.json();
    assert.ok(ownerLedgerBody.logs.length >= 2);

    // /api/audit/verify passes
    const verifyRes = await fetch(`${baseUrl}/api/audit/verify`, {
      headers: { Cookie: cookieFor(owner) },
    });
    assert.equal(verifyRes.status, 200);
    const verifyBody = await verifyRes.json();
    assert.deepEqual(verifyBody, {
      valid: true,
      totalEntries: auditLogs.length,
      brokenAtId: null,
    });

    // Simulate tampering and verify detection
    auditLogs[1].action = 'TAMPERED';
    const tamperedVerify = await fetch(`${baseUrl}/api/audit/verify`, {
      headers: { Cookie: cookieFor(admin) },
    });
    const tamperedBody = await tamperedVerify.json();
    assert.deepEqual(tamperedBody, {
      valid: false,
      totalEntries: auditLogs.length,
      brokenAtId: 2,
    });
  });
});
