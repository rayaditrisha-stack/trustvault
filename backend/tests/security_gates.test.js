import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import { pool } from '../src/db/pool.js';
import { createApp } from '../src/app.js';
import { signAuthToken, getCookieName } from '../src/middleware/auth.js';

process.env.JWT_SECRET = 'test-secret-for-trustvault-security-gates-32c';

describe('TrustVault Security Gates (G1-G5) & Cross-Origin Deployment', () => {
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
    id: '10000000-0000-4000-8000-000000000001',
    email: 'owner@trustvault.test',
    role: 'USER',
  };
  const colleague = {
    id: '20000000-0000-4000-8000-000000000002',
    email: 'colleague@trustvault.test',
    role: 'USER',
  };
  const attacker = {
    id: '30000000-0000-4000-8000-000000000003',
    email: 'attacker@trustvault.test',
    role: 'USER',
  };

  function cookieFor(user) {
    return `${getCookieName()}=${signAuthToken(user)}`;
  }

  before(async () => {
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'trustvault-gates-'));
    originalStorageEnv = process.env.PRIVATE_STORAGE_DIR;
    process.env.PRIVATE_STORAGE_DIR = tempStorageDir;

    originalQuery = pool.query.bind(pool);
    originalConnect = pool.connect.bind(pool);

    const fakeQuery = async (sql, params = []) => {
      const normalized = sql.replace(/\s+/g, ' ').trim();

      if (
        normalized.startsWith('BEGIN') ||
        normalized.startsWith('COMMIT') ||
        normalized.startsWith('ROLLBACK') ||
        normalized.startsWith('LOCK TABLE')
      ) {
        return { rowCount: 0, rows: [] };
      }

      if (normalized.includes('FROM users') && normalized.includes('WHERE email = $1')) {
        for (const u of users.values()) {
          if (u.email === params[0]) return { rowCount: 1, rows: [u] };
        }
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
        return found
          ? { rowCount: 1, rows: [{ permission: found.permission }] }
          : { rowCount: 0, rows: [] };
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
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  beforeEach(async () => {
    users.clear();
    documents.clear();
    shares.length = 0;
    auditLogs.length = 0;
    const passwordHash = await bcrypt.hash('GatePass123!', 4);
    for (const u of [owner, colleague, attacker]) {
      users.set(u.id, { ...u, password_hash: passwordHash, created_at: new Date() });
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

  async function uploadPrivateDoc(title = 'Sensitive Financial Model') {
    const form = new FormData();
    form.append('title', title);
    form.append('file', new Blob(['TOP_SECRET_DATA'], { type: 'text/plain' }), 'model.txt');
    const res = await fetch(`${baseUrl}/api/documents`, {
      method: 'POST',
      headers: { Cookie: cookieFor(owner) },
      body: form,
    });
    assert.equal(res.status, 201);
    return (await res.json()).document;
  }

  it('G1: blocks IDOR attempts on view, download, and audit for unshared documents and logs DENIED_ACCESS', async () => {
    const doc = await uploadPrivateDoc();

    const viewAttempt = await fetch(`${baseUrl}/api/documents/${doc.id}/view`, {
      headers: { Cookie: cookieFor(attacker) },
    });
    assert.equal(viewAttempt.status, 403);
    assert.equal(auditLogs.at(-1).action, 'DENIED_ACCESS');
    assert.equal(auditLogs.at(-1).actor_id, attacker.id);

    const downloadAttempt = await fetch(`${baseUrl}/api/documents/${doc.id}/download`, {
      headers: { Cookie: cookieFor(attacker) },
    });
    assert.equal(downloadAttempt.status, 403);
    assert.equal(auditLogs.at(-1).action, 'DENIED_ACCESS');
    assert.equal(auditLogs.at(-1).actor_id, attacker.id);

    const auditAttempt = await fetch(`${baseUrl}/api/documents/${doc.id}/audit`, {
      headers: { Cookie: cookieFor(attacker) },
    });
    assert.equal(auditAttempt.status, 403);
    assert.equal(auditLogs.at(-1).action, 'DENIED_ACCESS');
    assert.equal(auditLogs.at(-1).actor_id, attacker.id);
  });

  it('G2: enforces immediate revocation of shared access', async () => {
    const doc = await uploadPrivateDoc();

    const shareRes = await fetch(`${baseUrl}/api/documents/${doc.id}/share`, {
      method: 'POST',
      headers: { Cookie: cookieFor(owner), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: colleague.email, permission: 'DOWNLOAD' }),
    });
    assert.equal(shareRes.status, 200);

    const allowedView = await fetch(`${baseUrl}/api/documents/${doc.id}/view`, {
      headers: { Cookie: cookieFor(colleague) },
    });
    assert.equal(allowedView.status, 200);

    const revokeRes = await fetch(`${baseUrl}/api/documents/${doc.id}/share/${colleague.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookieFor(owner) },
    });
    assert.equal(revokeRes.status, 200);
    assert.equal(auditLogs.at(-1).action, 'REVOKE');

    const postRevokeView = await fetch(`${baseUrl}/api/documents/${doc.id}/view`, {
      headers: { Cookie: cookieFor(colleague) },
    });
    assert.equal(postRevokeView.status, 403);
    assert.equal(auditLogs.at(-1).action, 'DENIED_ACCESS');

    const postRevokeDownload = await fetch(`${baseUrl}/api/documents/${doc.id}/download`, {
      headers: { Cookie: cookieFor(colleague) },
    });
    assert.equal(postRevokeDownload.status, 403);
    assert.equal(auditLogs.at(-1).action, 'DENIED_ACCESS');
  });

  it('G3: allows VIEW-only recipient to view inline but rejects download with 403 + DENIED_ACCESS', async () => {
    const doc = await uploadPrivateDoc();

    const shareRes = await fetch(`${baseUrl}/api/documents/${doc.id}/share`, {
      method: 'POST',
      headers: { Cookie: cookieFor(owner), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: colleague.email, permission: 'VIEW' }),
    });
    assert.equal(shareRes.status, 200);

    const viewRes = await fetch(`${baseUrl}/api/documents/${doc.id}/view`, {
      headers: { Cookie: cookieFor(colleague) },
    });
    assert.equal(viewRes.status, 200);
    assert.match(viewRes.headers.get('content-disposition'), /^inline;/);

    const downloadRes = await fetch(`${baseUrl}/api/documents/${doc.id}/download`, {
      headers: { Cookie: cookieFor(colleague) },
    });
    assert.equal(downloadRes.status, 403);
    assert.equal(auditLogs.at(-1).action, 'DENIED_ACCESS');
  });

  it('G4: blocks non-owners (including shared recipients) from sharing, revoking, or deleting documents', async () => {
    const doc = await uploadPrivateDoc();

    // Grant colleague DOWNLOAD permission; still NOT an owner
    await fetch(`${baseUrl}/api/documents/${doc.id}/share`, {
      method: 'POST',
      headers: { Cookie: cookieFor(owner), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: colleague.email, permission: 'DOWNLOAD' }),
    });

    const shareByColleague = await fetch(`${baseUrl}/api/documents/${doc.id}/share`, {
      method: 'POST',
      headers: { Cookie: cookieFor(colleague), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: attacker.email, permission: 'VIEW' }),
    });
    assert.equal(shareByColleague.status, 403);
    assert.equal(auditLogs.at(-1).action, 'DENIED_ACCESS');

    const revokeByAttacker = await fetch(
      `${baseUrl}/api/documents/${doc.id}/share/${colleague.id}`,
      {
        method: 'DELETE',
        headers: { Cookie: cookieFor(attacker) },
      }
    );
    assert.equal(revokeByAttacker.status, 403);
    assert.equal(auditLogs.at(-1).action, 'DENIED_ACCESS');

    const deleteByColleague = await fetch(`${baseUrl}/api/documents/${doc.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookieFor(colleague) },
    });
    assert.equal(deleteByColleague.status, 403);
    assert.equal(auditLogs.at(-1).action, 'DENIED_ACCESS');

    // Document and its stored file must still exist
    assert.equal(documents.has(doc.id), true);
    const files = await fs.readdir(tempStorageDir);
    assert.equal(files.length, 1);
  });

  it('G5: verifies tamper-evident SHA-256 chain and pinpoints tampered entry ID', async () => {
    const doc = await uploadPrivateDoc();
    await fetch(`${baseUrl}/api/documents/${doc.id}/share`, {
      method: 'POST',
      headers: { Cookie: cookieFor(owner), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: colleague.email, permission: 'VIEW' }),
    });
    await fetch(`${baseUrl}/api/documents/${doc.id}/view`, {
      headers: { Cookie: cookieFor(colleague) },
    });

    const validRes = await fetch(`${baseUrl}/api/audit/verify`, {
      headers: { Cookie: cookieFor(owner) },
    });
    assert.equal(validRes.status, 200);
    assert.deepEqual(await validRes.json(), {
      valid: true,
      totalEntries: 3,
      brokenAtId: null,
    });

    // Tamper with entry #2 directly
    auditLogs[1].metadata = { tampered: true };

    const tamperedRes = await fetch(`${baseUrl}/api/audit/verify`, {
      headers: { Cookie: cookieFor(owner) },
    });
    assert.equal(tamperedRes.status, 200);
    assert.deepEqual(await tamperedRes.json(), {
      valid: false,
      totalEntries: 3,
      brokenAtId: 2,
    });
  });

  it('sets Secure + SameSite=None cookies in production and honors FRONTEND_URL CORS + trust proxy', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevFrontendUrl = process.env.FRONTEND_URL;
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://trustvault-ui.vercel.app';

    const prodApp = createApp();
    assert.equal(prodApp.get('trust proxy'), 1);

    const prodServer = http.createServer(prodApp);
    await new Promise((resolve) => prodServer.listen(0, '127.0.0.1', resolve));
    const prodUrl = `http://127.0.0.1:${prodServer.address().port}`;

    try {
      const loginRes = await fetch(`${prodUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://trustvault-ui.vercel.app',
        },
        body: JSON.stringify({ email: owner.email, password: 'GatePass123!' }),
      });
      assert.equal(loginRes.status, 200);
      assert.equal(
        loginRes.headers.get('access-control-allow-origin'),
        'https://trustvault-ui.vercel.app'
      );
      assert.equal(loginRes.headers.get('access-control-allow-credentials'), 'true');

      const setCookie = loginRes.headers.get('set-cookie');
      assert.ok(setCookie);
      assert.match(setCookie, /HttpOnly/i);
      assert.match(setCookie, /Secure/i);
      assert.match(setCookie, /SameSite=None/i);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevFrontendUrl === undefined) {
        delete process.env.FRONTEND_URL;
      } else {
        process.env.FRONTEND_URL = prevFrontendUrl;
      }
      await new Promise((resolve) => prodServer.close(resolve));
    }
  });
});
