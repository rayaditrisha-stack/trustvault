import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcrypt';
import {
  GENESIS_HASH,
  canonicalizeMetadata,
  computeAuditHash,
  recordAuditLog,
  verifyAuditChain,
} from '../src/utils/audit.js';
import { requireAuth, signAuthToken, getCookieName } from '../src/middleware/auth.js';
import { pool } from '../src/db/pool.js';
import { createApp } from '../src/app.js';

process.env.JWT_SECRET = 'test-secret-for-trustvault-unit-tests-32chars';

describe('audit hash utilities', () => {
  it('canonicalizes nested metadata keys deterministically', () => {
    const a = canonicalizeMetadata({ b: 2, a: { z: 1, m: [ { d: 4, c: 3 } ] } });
    const b = canonicalizeMetadata({ a: { m: [ { c: 3, d: 4 } ], z: 1 }, b: 2 });
    assert.equal(JSON.stringify(a), JSON.stringify(b));
  });

  it('produces different hashes if any chained field changes', () => {
    const base = {
      prevHash: GENESIS_HASH,
      actorId: '11111111-1111-1111-1111-111111111111',
      action: 'LOGIN',
      documentId: null,
      metadata: { ip: '127.0.0.1' },
      createdAt: '2026-12-08T00:00:00.000Z',
    };
    const h1 = computeAuditHash(base);
    assert.equal(h1.length, 64);
    assert.notEqual(h1, computeAuditHash({ ...base, action: 'LOGOUT' }));
    assert.notEqual(h1, computeAuditHash({ ...base, prevHash: 'a'.repeat(64) }));
    assert.notEqual(h1, computeAuditHash({ ...base, metadata: { ip: '10.0.0.1' } }));
  });

  it('acquires LOCK TABLE audit_logs IN EXCLUSIVE MODE and chains hashes', async () => {
    const queries = [];
    const storedRows = [];

    const fakeClient = {
      async query(sql, params) {
        queries.push(sql.trim());
        if (sql.includes('SELECT entry_hash FROM audit_logs')) {
          if (storedRows.length === 0) {
            return { rowCount: 0, rows: [] };
          }
          return { rowCount: 1, rows: [{ entry_hash: storedRows[storedRows.length - 1].entry_hash }] };
        }
        if (sql.includes('INSERT INTO audit_logs')) {
          const row = {
            id: storedRows.length + 1,
            actor_id: params[0],
            action: params[1],
            document_id: params[2],
            metadata: JSON.parse(params[3]),
            prev_hash: params[4],
            entry_hash: params[5],
            created_at: new Date(params[6]),
          };
          storedRows.push(row);
          return { rowCount: 1, rows: [row] };
        }
        return { rowCount: 0, rows: [] };
      },
    };

    const first = await recordAuditLog({
      client: fakeClient,
      actorId: 'user-1',
      action: 'LOGIN',
      metadata: { b: 2, a: 1 },
    });
    const second = await recordAuditLog({
      client: fakeClient,
      actorId: 'user-1',
      action: 'DOC_VIEW',
      documentId: 'doc-1',
      metadata: { ok: true },
    });

    assert.ok(queries.includes('LOCK TABLE audit_logs IN EXCLUSIVE MODE'));
    assert.equal(first.prev_hash, GENESIS_HASH);
    assert.equal(second.prev_hash, first.entry_hash);

    const verification = await verifyAuditChain({
      async query() {
        return { rows: storedRows };
      },
    });
    assert.deepEqual(verification, { valid: true, totalEntries: 2, brokenAtId: null });

    // Tamper with a row and confirm verification detects it
    storedRows[0].metadata = { b: 999, a: 1 };
    const tampered = await verifyAuditChain({
      async query() {
        return { rows: storedRows };
      },
    });
    assert.equal(tampered.valid, false);
    assert.equal(tampered.brokenAtId, 1);
  });
});

describe('requireAuth middleware', () => {
  it('rejects requests without cookie with 401', () => {
    const req = { cookies: {} };
    let statusCode = null;
    let body = null;
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(payload) {
        body = payload;
        return this;
      },
    };
    let calledNext = false;
    requireAuth(req, res, () => {
      calledNext = true;
    });
    assert.equal(calledNext, false);
    assert.equal(statusCode, 401);
    assert.equal(body.error, 'Authentication required');
  });

  it('verifies valid JWT cookie and sets req.user = { id, email, role }', () => {
    const token = signAuthToken({
      id: 'uuid-123',
      email: 'alice@example.com',
      role: 'USER',
    });
    const req = { cookies: { [getCookieName()]: token } };
    const res = {
      status() {
        throw new Error('Should not set status on valid token');
      },
    };
    let calledNext = false;
    requireAuth(req, res, () => {
      calledNext = true;
    });
    assert.equal(calledNext, true);
    assert.deepEqual(req.user, {
      id: 'uuid-123',
      email: 'alice@example.com',
      role: 'USER',
    });
  });
});

describe('auth HTTP endpoints (with in-memory DB stub)', () => {
  let server;
  let baseUrl;
  let originalQuery;
  let originalConnect;

  const users = new Map();
  const auditLogs = [];

  before(async () => {
    originalQuery = pool.query.bind(pool);
    originalConnect = pool.connect.bind(pool);

    const fakeDbQuery = async (sql, params = []) => {
      if (sql.includes('INSERT INTO users')) {
        const email = params[0];
        for (const u of users.values()) {
          if (u.email === email) {
            const err = new Error('duplicate key');
            err.code = '23505';
            throw err;
          }
        }
        const user = {
          id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
          email,
          password_hash: params[1],
          role: 'USER',
          created_at: new Date(),
        };
        users.set(user.id, user);
        return {
          rowCount: 1,
          rows: [{ id: user.id, email: user.email, role: user.role, created_at: user.created_at }],
        };
      }

      if (sql.includes('FROM users') && sql.includes('WHERE email = $1')) {
        const email = params[0];
        for (const u of users.values()) {
          if (u.email === email) {
            return { rowCount: 1, rows: [u] };
          }
        }
        return { rowCount: 0, rows: [] };
      }

      if (sql.includes('FROM users') && sql.includes('WHERE id = $1')) {
        const user = users.get(params[0]);
        if (!user) return { rowCount: 0, rows: [] };
        return {
          rowCount: 1,
          rows: [{ id: user.id, email: user.email, role: user.role, created_at: user.created_at }],
        };
      }

      if (sql.includes('SELECT entry_hash FROM audit_logs')) {
        if (auditLogs.length === 0) return { rowCount: 0, rows: [] };
        return { rowCount: 1, rows: [{ entry_hash: auditLogs[auditLogs.length - 1].entry_hash }] };
      }

      if (sql.includes('INSERT INTO audit_logs')) {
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

      return { rowCount: 0, rows: [] };
    };

    pool.query = fakeDbQuery;
    pool.connect = async () => ({
      query: fakeDbQuery,
      release() {},
    });

    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(() => {
    users.clear();
    auditLogs.length = 0;
  });

  after(async () => {
    pool.query = originalQuery;
    pool.connect = originalConnect;
    await new Promise((resolve) => server.close(resolve));
  });

  it('registers, sets HttpOnly SameSite=Lax cookie without token in JSON, logs in with audit log, checks /me, and logs out', async () => {
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'Alice@Example.com', password: 'StrongPassword123!' }),
    });
    assert.equal(regRes.status, 201);
    const regBody = await regRes.json();
    assert.equal(regBody.user.email, 'alice@example.com');
    assert.equal(regBody.user.role, 'USER');
    assert.equal(regBody.token, undefined);

    const regCookie = regRes.headers.get('set-cookie');
    assert.ok(regCookie);
    assert.match(regCookie, /HttpOnly/i);
    assert.match(regCookie, /SameSite=Lax/i);

    // Login
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'StrongPassword123!' }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = await loginRes.json();
    assert.equal(loginBody.token, undefined);
    assert.equal(loginBody.user.email, 'alice@example.com');

    const loginCookie = loginRes.headers.get('set-cookie');
    assert.ok(loginCookie);
    assert.match(loginCookie, /HttpOnly/i);
    assert.match(loginCookie, /SameSite=Lax/i);

    const cookiePair = loginCookie.split(';')[0];

    // Verify LOGIN audit log was recorded and chain is valid
    const loginLogs = auditLogs.filter((l) => l.action === 'LOGIN');
    assert.equal(loginLogs.length, 1);
    assert.equal(loginLogs[0].actor_id, loginBody.user.id);
    const chainCheck = await verifyAuditChain({ query: async () => ({ rows: auditLogs }) });
    assert.equal(chainCheck.valid, true);

    // /me with cookie
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookiePair },
    });
    assert.equal(meRes.status, 200);
    const meBody = await meRes.json();
    assert.equal(meBody.user.email, 'alice@example.com');

    // /me without cookie
    const unauthMe = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(unauthMe.status, 401);

    // Logout clears cookie
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookiePair },
    });
    assert.equal(logoutRes.status, 200);
    const clearedCookie = logoutRes.headers.get('set-cookie');
    assert.ok(clearedCookie);
    assert.match(clearedCookie, /Expires=Thu, 01 Jan 1970/i);
  });

  it('rejects bad password with 401 and does not record LOGIN audit entry', async () => {
    const hash = await bcrypt.hash('CorrectPass123!', 4);
    users.set('u1', {
      id: 'u1',
      email: 'bob@example.com',
      password_hash: hash,
      role: 'USER',
      created_at: new Date(),
    });

    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bob@example.com', password: 'WrongPassword' }),
    });
    assert.equal(res.status, 401);
    assert.equal(auditLogs.length, 0);
  });
});
