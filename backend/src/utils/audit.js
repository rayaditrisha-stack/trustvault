import crypto from 'node:crypto';
import { pool } from '../db/pool.js';

export const GENESIS_HASH = '0'.repeat(64);

/**
 * Recursively sorts object keys so JSONB values hash deterministically
 * both before insertion and after reading back from PostgreSQL.
 */
export function canonicalizeMetadata(value) {
  if (value === null || value === undefined) {
    return {};
  }
  if (Array.isArray(value)) {
    return value.map((item) =>
      item !== null && typeof item === 'object' ? canonicalizeMetadata(item) : item
    );
  }
  if (typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      const prop = value[key];
      if (prop !== undefined) {
        sorted[key] =
          prop !== null && typeof prop === 'object' ? canonicalizeMetadata(prop) : prop;
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Computes the SHA-256 hash chaining:
 * prev_hash + actor_id + action + document_id + metadata + created_at
 */
export function computeAuditHash({
  prevHash,
  actorId,
  action,
  documentId,
  metadata,
  createdAt,
}) {
  const normalizedCreatedAt =
    createdAt instanceof Date ? createdAt.toISOString() : new Date(createdAt).toISOString();
  const canonicalMeta = JSON.stringify(canonicalizeMetadata(metadata ?? {}));

  const payload = JSON.stringify([
    prevHash,
    actorId ?? '',
    action,
    documentId ?? '',
    canonicalMeta,
    normalizedCreatedAt,
  ]);

  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

async function insertAuditEntry(dbClient, { actorId = null, action, documentId = null, metadata = {} }) {
  // Serialize writers so prev_hash -> entry_hash forms a strict linear chain.
  await dbClient.query('LOCK TABLE audit_logs IN EXCLUSIVE MODE');

  const latest = await dbClient.query(
    'SELECT entry_hash FROM audit_logs ORDER BY id DESC LIMIT 1'
  );
  const prevHash = latest.rowCount > 0 ? latest.rows[0].entry_hash : GENESIS_HASH;

  const createdAt = new Date().toISOString();
  const normalizedMetadata = canonicalizeMetadata(metadata ?? {});
  const entryHash = computeAuditHash({
    prevHash,
    actorId,
    action,
    documentId,
    metadata: normalizedMetadata,
    createdAt,
  });

  const result = await dbClient.query(
    `INSERT INTO audit_logs (
       actor_id,
       action,
       document_id,
       metadata,
       prev_hash,
       entry_hash,
       created_at
     )
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)
     RETURNING id, actor_id, action, document_id, metadata, prev_hash, entry_hash, created_at`,
    [
      actorId,
      action,
      documentId,
      JSON.stringify(normalizedMetadata),
      prevHash,
      entryHash,
      createdAt,
    ]
  );

  return result.rows[0];
}

/**
 * Records a tamper-evident entry in audit_logs inside an exclusive table lock.
 * If a transaction-bound pg client is supplied, participates in that transaction;
 * otherwise manages its own transaction.
 */
export async function recordAuditLog({
  actorId = null,
  action,
  documentId = null,
  metadata = {},
  client = null,
}) {
  if (!action || typeof action !== 'string') {
    throw new Error('Audit log action must be a non-empty string');
  }

  if (client) {
    return insertAuditEntry(client, { actorId, action, documentId, metadata });
  }

  const ownedClient = await pool.connect();
  try {
    await ownedClient.query('BEGIN');
    const row = await insertAuditEntry(ownedClient, { actorId, action, documentId, metadata });
    await ownedClient.query('COMMIT');
    return row;
  } catch (error) {
    await ownedClient.query('ROLLBACK');
    throw error;
  } finally {
    ownedClient.release();
  }
}

/**
 * Verifies the entire audit_logs hash chain in id order.
 */
export async function verifyAuditChain(queryable = pool) {
  const { rows } = await queryable.query(
    `SELECT id, actor_id, action, document_id, metadata, prev_hash, entry_hash, created_at
     FROM audit_logs
     ORDER BY id ASC`
  );

  let expectedPrevHash = GENESIS_HASH;
  for (const row of rows) {
    if (row.prev_hash !== expectedPrevHash) {
      return {
        valid: false,
        totalEntries: rows.length,
        brokenAtId: row.id,
        reason: 'prev_hash mismatch',
      };
    }

    const expectedEntryHash = computeAuditHash({
      prevHash: row.prev_hash,
      actorId: row.actor_id,
      action: row.action,
      documentId: row.document_id,
      metadata: row.metadata,
      createdAt: row.created_at,
    });

    if (row.entry_hash !== expectedEntryHash) {
      return {
        valid: false,
        totalEntries: rows.length,
        brokenAtId: row.id,
        reason: 'entry_hash mismatch',
      };
    }

    expectedPrevHash = row.entry_hash;
  }

  return { valid: true, totalEntries: rows.length, brokenAtId: null };
}
