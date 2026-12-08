# TrustVault Security Threat Model

This document details the primary security threats against **TrustVault**, the server-side and database controls that mitigate each vector, and the automated tests that verify each control.

---

## Threat Matrix Summary

| # | Threat Vector | Primary Mitigation (`backend/src/` & `migrations/`) | Verification Test (`backend/tests/`) |
|---|---|---|---|
| 1 | IDOR via guessed document UUIDs | `requireAuth`, `isOwnerOrAdmin`, `getSharePermission`, `DENIED_ACCESS` logging | `security_gates.test.js` (G1), `documents.test.js` |
| 2 | Post-revocation link / tab replay | Real-time `document_shares` lookup + `DELETE /api/documents/:id/share/:targetUserId` | `security_gates.test.js` (G2), `documents.test.js` |
| 3 | `VIEW` -> `DOWNLOAD` privilege escalation | Strict `sharePermission === 'DOWNLOAD'` check in `GET /api/documents/:id/download` | `security_gates.test.js` (G3), `documents.test.js` |
| 4 | Unauthorized re-sharing or deletion by recipient | `isOwnerOrAdmin` check on share, revoke, and delete routes | `security_gates.test.js` (G4), `documents.test.js` |
| 5 | Path traversal & static directory exposure | UUID `storage_key`, `resolveStoragePath`, no `express.static` | `documents.test.js` |
| 6 | Audit log tampering or deletion via SQL / API | `trg_audit_logs_immutable` trigger, `EXCLUSIVE` lock, SHA-256 chain & `/api/audit/verify` | `audit_and_auth.test.js`, `documents.test.js`, `security_gates.test.js` (G5) |
| 7 | XSS token theft & CSRF | `HttpOnly` + `SameSite` + `Secure` cookies, no JSON tokens, strict `CORS` + `helmet` | `audit_and_auth.test.js`, `security_gates.test.js` |

---

## Detailed Threat Vectors

### 1. Insecure Direct Object Reference (IDOR) via Guessed Document UUIDs
- **Attack Vector:** An authenticated attacker enumerates or guesses a victim's document UUID and requests `GET /api/documents/:id/view`, `GET /api/documents/:id/download`, or `GET /api/documents/:id/audit`.
- **Blocking Control:**
  - `requireAuth` in [auth.js](file:///d:/trustvault/backend/src/middleware/auth.js) derives the caller's identity exclusively from the signed JWT cookie (`req.user = { id, email, role }`).
  - Every document route in [documents.js](file:///d:/trustvault/backend/src/routes/documents.js) validates `:id` against `UUID_REGEX`, fetches the document via `findDocumentById`, and verifies either `isOwnerOrAdmin(doc, req.user)` or an active `document_shares` entry via `getSharePermission(doc.id, req.user.id)`.
  - Unauthorized requests write a `DENIED_ACCESS` row to `audit_logs` via `recordAuditLog` ([audit.js](file:///d:/trustvault/backend/src/utils/audit.js)) and return HTTP `403`.
- **Test Verification:**
  - `G1: blocks IDOR attempts on view, download, and audit for unshared documents and logs DENIED_ACCESS` in [security_gates.test.js](file:///d:/trustvault/backend/tests/security_gates.test.js).
  - `enforces VIEW vs DOWNLOAD permissions, logs DENIED_ACCESS, and supports share upsert & revocation` in [documents.test.js](file:///d:/trustvault/backend/tests/documents.test.js).

---

### 2. Post-Revocation Link or Tab Replay
- **Attack Vector:** A previously authorized colleague bookmarks `/api/documents/:id/view` or `/api/documents/:id/download`, or leaves an authenticated session open after the owner revokes their access, then attempts to replay the URL.
- **Blocking Control:**
  - Permissions are never embedded in stateless URLs or JWT claims.
  - `DELETE /api/documents/:id/share/:targetUserId` in [documents.js](file:///d:/trustvault/backend/src/routes/documents.js) immediately deletes the row from `document_shares` inside a transaction (`withTransaction`) and logs `REVOKE`.
  - Every `GET /api/documents/:id/view` and `GET /api/documents/:id/download` request queries `document_shares` via `getSharePermission` at request time, immediately rejecting revoked users with HTTP `403` and logging `DENIED_ACCESS`.
- **Test Verification:**
  - `G2: enforces immediate revocation of shared access` in [security_gates.test.js](file:///d:/trustvault/backend/tests/security_gates.test.js).
  - `enforces VIEW vs DOWNLOAD permissions, logs DENIED_ACCESS, and supports share upsert & revocation` in [documents.test.js](file:///d:/trustvault/backend/tests/documents.test.js).

---

### 3. Privilege Escalation from `VIEW` to `DOWNLOAD` via Direct API Call
- **Attack Vector:** A recipient with `VIEW` permission sees the UI hiding the Download button, so they issue a direct `GET /api/documents/:id/download` request (e.g., via `curl` or browser DevTools) to extract the file as an attachment.
- **Blocking Control:**
  - `GET /api/documents/:id/download` in [documents.js](file:///d:/trustvault/backend/src/routes/documents.js) enforces `isOwnerOrAdmin(doc, req.user)` or `sharePermission === 'DOWNLOAD'` strictly.
  - A `VIEW`-only share fails the check, records `DENIED_ACCESS` with `metadata.reason = 'view_only_permission_cannot_download'`, and returns HTTP `403`.
- **Test Verification:**
  - `G3: allows VIEW-only recipient to view inline but rejects download with 403 + DENIED_ACCESS` in [security_gates.test.js](file:///d:/trustvault/backend/tests/security_gates.test.js).
  - `enforces VIEW vs DOWNLOAD permissions, logs DENIED_ACCESS, and supports share upsert & revocation` in [documents.test.js](file:///d:/trustvault/backend/tests/documents.test.js).

---

### 4. Unauthorized Re-Sharing, Revocation, or Deletion by a Shared Recipient
- **Attack Vector:** A shared recipient (even one granted `DOWNLOAD` permission) calls `POST /api/documents/:id/share`, `DELETE /api/documents/:id/share/:targetUserId`, or `DELETE /api/documents/:id` to invite third parties or delete the owner's document.
- **Blocking Control:**
  - `POST /api/documents/:id/share`, `DELETE /api/documents/:id/share/:targetUserId`, and `DELETE /api/documents/:id` in [documents.js](file:///d:/trustvault/backend/src/routes/documents.js) check `isOwnerOrAdmin(doc, req.user)` (`doc.owner_id === req.user.id || req.user.role === 'ADMIN'`).
  - Non-owners (including active share recipients) are rejected with HTTP `403`, logged as `DENIED_ACCESS`, and prevented from mutating `document_shares`, `documents`, or files in `private_storage`.
- **Test Verification:**
  - `G4: blocks non-owners (including shared recipients) from sharing, revoking, or deleting documents` in [security_gates.test.js](file:///d:/trustvault/backend/tests/security_gates.test.js).
  - `allows owner/admin audit viewing, deletes file + DB record on DELETE, and verifies hash chain` in [documents.test.js](file:///d:/trustvault/backend/tests/documents.test.js).

---

### 5. Direct File Path Traversal & Static Directory Exposure
- **Attack Vector:** An attacker requests `/private_storage/<key>` directly over HTTP, uploads a crafted `originalname` containing `../` sequences to write outside the storage directory, or triggers header injection via filename characters.
- **Blocking Control:**
  - [app.js](file:///d:/trustvault/backend/src/app.js) never mounts `express.static` for `private_storage`; files are streamed only through authorized routes in [documents.js](file:///d:/trustvault/backend/src/routes/documents.js).
  - `multer.diskStorage` in [documents.js](file:///d:/trustvault/backend/src/routes/documents.js) ignores user-supplied filenames on disk and generates `crypto.randomUUID()` as `storage_key` (which `formatPublicDocument` omits from API responses).
  - `resolveStoragePath(storageKey)` rejects path separators (`/` and `\`) and asserts `resolved.startsWith(baseDir + path.sep)` before reading or unlinking.
  - `buildContentDisposition` strips `\r`, `\n`, `\0`, and `"` and emits `X-Content-Type-Options: nosniff`.
- **Test Verification:**
  - `uploads into private_storage with UUID key, lists owned & sharedWithMe, and never exposes static files` in [documents.test.js](file:///d:/trustvault/backend/tests/documents.test.js).

---

### 6. Audit Log Tampering, Deletion, or Chain Forking via SQL / API
- **Attack Vector:** An attacker or privileged insider executes `UPDATE` or `DELETE` on `audit_logs` via SQL to cover tracks, deletes a document hoping cascading deletes erase its audit trail, or races concurrent writes to fork the hash chain.
- **Blocking Control:**
  - **Immutable SQL Trigger:** [001_init.sql](file:///d:/trustvault/backend/migrations/001_init.sql) creates `trg_audit_logs_immutable` (`BEFORE UPDATE OR DELETE ON audit_logs`) calling `prevent_audit_log_mutation()`, which raises an exception on any `UPDATE` or `DELETE` attempt. `audit_logs.document_id` carries no `ON DELETE CASCADE` foreign key, preserving historical logs after document deletion.
  - **Serialized Cryptographic Hash Chain:** `recordAuditLog` in [audit.js](file:///d:/trustvault/backend/src/utils/audit.js) executes `LOCK TABLE audit_logs IN EXCLUSIVE MODE` inside a transaction, reads the latest `entry_hash` (or `GENESIS_HASH`), canonicalizes `metadata` keys (`canonicalizeMetadata`), and hashes `[prevHash, actorId, action, documentId, canonicalMeta, normalizedCreatedAt]` via SHA-256 (`computeAuditHash`).
  - **Chain Verifier:** `verifyAuditChain` ([audit.js](file:///d:/trustvault/backend/src/utils/audit.js)) exposed via `GET /api/audit/verify` ([documents.js](file:///d:/trustvault/backend/src/routes/documents.js)) recomputes every hash from ID 1 to N and pinpoints `brokenAtId` on any mismatch.
- **Test Verification:**
  - `acquires LOCK TABLE audit_logs IN EXCLUSIVE MODE and chains hashes` in [audit_and_auth.test.js](file:///d:/trustvault/backend/tests/audit_and_auth.test.js).
  - `allows owner/admin audit viewing, deletes file + DB record on DELETE, and verifies hash chain` in [documents.test.js](file:///d:/trustvault/backend/tests/documents.test.js).
  - `G5: verifies tamper-evident SHA-256 chain and pinpoints tampered entry ID` in [security_gates.test.js](file:///d:/trustvault/backend/tests/security_gates.test.js).

---

### 7. XSS Session Token Theft & Cross-Site Request Forgery (CSRF)
- **Attack Vector:** Malicious JavaScript attempts to exfiltrate authentication tokens from `localStorage` or `document.cookie`, or an attacker's origin attempts to make credentialed cross-site requests or register an `ADMIN` account directly.
- **Blocking Control:**
  - `POST /api/auth/register` and `POST /api/auth/login` in [auth.js](file:///d:/trustvault/backend/src/routes/auth.js) never return JWTs in response JSON; tokens are set strictly as `HttpOnly` cookies (`secure: process.env.NODE_ENV === 'production'`, `sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax'`).
  - `POST /api/auth/register` ignores any client-supplied `role` field and relies on PostgreSQL's `DEFAULT 'USER'` constraint ([001_init.sql](file:///d:/trustvault/backend/migrations/001_init.sql)).
  - [app.js](file:///d:/trustvault/backend/src/app.js) applies `helmet()`, sets `app.set('trust proxy', 1)`, and restricts `cors` to the explicit origin `process.env.FRONTEND_URL || process.env.CORS_ORIGIN || 'http://localhost:5173'` with `credentials: true`.
- **Test Verification:**
  - `registers, sets HttpOnly SameSite=Lax cookie without token in JSON, logs in with audit log, checks /me, and logs out` and `rejects requests without cookie with 401` in [audit_and_auth.test.js](file:///d:/trustvault/backend/tests/audit_and_auth.test.js).
  - `sets Secure + SameSite=None cookies in production and honors FRONTEND_URL CORS + trust proxy` in [security_gates.test.js](file:///d:/trustvault/backend/tests/security_gates.test.js).
