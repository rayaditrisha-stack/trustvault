# TrustVault AI Engineering & Prompt Log

This log documents how AI assistance was directed, verified, and corrected throughout the build of **TrustVault** on **December 8, 2026**.

---

### Entry 1 — December 8, 2026 · Database Schema, HttpOnly Auth & Migration Bootstrap (`88c15b9`)
- **Goal:** Scaffold `/backend` and `/frontend`, create PostgreSQL tables (`users`, `documents`, `document_shares`, `audit_logs`) with an immutability trigger, and implement `bcrypt` + `HttpOnly` JWT cookie authentication.
- **Key Prompt Focus:** Strictly avoid returning JWTs in response JSON (no `localStorage` tokens), default user registration to `'USER'`, and enforce SQL-level append-only behavior on `audit_logs`.
- **Pitfall Caught & Fixed (`dotenv` loading in `migrate.js`):** When running standalone CLI scripts (`npm run migrate`), `pool.js` is imported before any Express bootstrap runs. Ensuring `import 'dotenv/config';` is placed at line 1 of both [migrate.js](file:///d:/trustvault/backend/src/db/migrate.js) and [server.js](file:///d:/trustvault/backend/src/server.js) prevented `DATABASE_URL` from being `undefined` when executing migrations outside the main server entrypoint.
- **Outcome:** Committed in `88c15b9` (`feat: initialize database schema, auth cookies, and immutable audit log`) with `npm test` passing 7/7 tests.

---

### Entry 2 — December 8, 2026 · Tamper-Evident Audit Hash Chain & JSONB Canonicalization (`88c15b9`, `d9e01d4`)
- **Goal:** Implement `recordAuditLog` and `verifyAuditChain` in [audit.js](file:///d:/trustvault/backend/src/utils/audit.js) using SHA-256 hash chaining inside an exclusive PostgreSQL table lock.
- **Key Prompt Focus:** Guarantee strict linear ordering (`prev_hash -> entry_hash`) under concurrent requests and expose `/api/audit/verify` returning `{ valid, totalEntries, brokenAtId }`.
- **Pitfall Caught & Fixed (JSONB key reordering & timestamp drift):**
  1. PostgreSQL `JSONB` normalizes object keys alphabetically on write, so hashing `JSON.stringify(rawMetadata)` before `INSERT` and re-hashing the parsed `JSONB` row during verification would trigger **false tampering alerts** whenever key order differed (`{ b: 2, a: 1 }` vs `{ a: 1, b: 2 }`). Added recursive `canonicalizeMetadata()` so pre-insert hashing and post-query verification always serialize keys deterministically.
  2. Using PostgreSQL `DEFAULT NOW()` for `created_at` would create a microsecond difference between JS and DB timestamps. Instead, `recordAuditLog` generates `createdAt = new Date().toISOString()` in Node, passes it explicitly to `INSERT`, and normalizes `row.created_at` via `.toISOString()` during `verifyAuditChain`.
  3. Acquired `LOCK TABLE audit_logs IN EXCLUSIVE MODE` inside the transaction so concurrent logins or document actions cannot read the same `prev_hash` and fork the chain.
- **Outcome:** Verified via unit and integration tests in [audit_and_auth.test.js](file:///d:/trustvault/backend/tests/audit_and_auth.test.js) and [documents.test.js](file:///d:/trustvault/backend/tests/documents.test.js).

---

### Entry 3 — December 8, 2026 · Server-Side Authorization & Private Storage (`d9e01d4`)
- **Goal:** Build [documents.js](file:///d:/trustvault/backend/src/routes/documents.js) for private `multer` uploads (`backend/private_storage/`), `VIEW` vs `DOWNLOAD` enforcement, and owner-only sharing/deletion.
- **Key Prompt Focus:** Reject `express.static`, store files under random UUID `storage_key` names, and ensure `VIEW`-only recipients cannot access `/download` even via direct API calls.
- **Pitfall Caught & Fixed (Orphaned files & FK cascade traps):**
  1. If a DB transaction failed after `multer` wrote the upload to disk, the file would remain orphaned in `private_storage/`. Added `safeUnlink(uploadedFile.path)` cleanup in the error path and `resolveStoragePath()` traversal guards.
  2. Kept `audit_logs.document_id` without a cascading foreign key in [001_init.sql](file:///d:/trustvault/backend/migrations/001_init.sql) so `DELETE /api/documents/:id` removes the document and its `document_shares` while keeping immutable `UPLOAD`/`VIEW`/`DELETE` audit history intact.
- **Outcome:** Committed in `d9e01d4` (`feat: add server-side access control, streaming access, instant revoke, and chain verifier`).

---

### Entry 4 — December 8, 2026 · Instant Revocation & Real-Time Permission Evaluation (`d9e01d4`, `682b2aa`)
- **Goal:** Ensure `DELETE /api/documents/:id/share/:targetUserId` terminates access immediately for active sessions or bookmarked `/view` and `/download` URLs.
- **Key Prompt Focus:** Every view/download request must re-evaluate `isOwnerOrAdmin` and `document_shares` in PostgreSQL rather than caching share permissions in JWTs or signed URLs.
- **Pitfall Caught & Fixed (Non-owner revoke & audit leakage):** Confirmed that non-owners attempting `POST /share`, `DELETE /share/:targetUserId`, or `GET /:id/audit` are blocked with `403` and recorded as `DENIED_ACCESS` before inspecting or mutating share state. Also ensured `DELETE /api/documents/:id/share/:targetUserId` validates both UUIDs up front to return `400` instead of PostgreSQL syntax errors.
- **Outcome:** Covered by `G2` and `G4` tests in [security_gates.test.js](file:///d:/trustvault/backend/tests/security_gates.test.js).

---

### Entry 5 — December 8, 2026 · React + Tailwind Frontend, Theme Toggle & In-App Viewer (`dee1c2d`)
- **Goal:** Build the high-contrast React + Vite + Tailwind UI in `/frontend` with Auth, 3 dashboard tabs (`My Documents`, `Shared With Me`, `Audit Ledger & Integrity Verifier`), Share/Revoke modal, In-App Document Viewer modal, and Dark/Light/System theme toggle.
- **Key Prompt Focus:** Enforce `credentials: 'include'` across all requests, hide Download buttons for `VIEW ONLY` shares, highlight `DENIED_ACCESS` in red, and display the live green `Chain Verified` banner from `/api/audit/verify`.
- **Pitfall Caught & Fixed (Cross-origin iframe & text preview headers):** Helmet's default `X-Frame-Options: SAMEORIGIN` and `Cross-Origin-Resource-Policy: same-origin` block `<iframe>` and `<img>` previews when the Vite frontend (`localhost:5173`) embeds `/api/documents/:id/view` from a different backend port (`localhost:5000`). Updated `GET /api/documents/:id/view` in [documents.js](file:///d:/trustvault/backend/src/routes/documents.js) to remove `X-Frame-Options`, set `Cross-Origin-Resource-Policy: cross-origin`, and set `Content-Security-Policy: frame-ancestors 'self' <FRONTEND_URL>`, while adding `GET /api/audit` for user-scoped ledger browsing.
- **Outcome:** Committed in `dee1c2d` (`feat: build TrustVault frontend UI with document viewer, share modal, and ledger verifier`) with `vite build` succeeding cleanly.

---

### Entry 6 — December 8, 2026 · Vercel + Render Cross-Origin Cookies & G1–G5 Security Gates (`682b2aa`)
- **Goal:** Harden cookie and proxy settings for cross-origin production deployment (Vercel frontend + Render backend) and formalize G1–G5 security gate tests.
- **Key Prompt Focus:** Configure `app.set('trust proxy', 1)`, `FRONTEND_URL` CORS origin, and `SameSite=None; Secure` cookies in production while keeping `SameSite=Lax` for local HTTP development.
- **Pitfall Caught & Fixed (`SameSite=Lax` vs `SameSite=None` across Vercel and Render):** Browsers silently drop `SameSite=Lax` cookies on cross-site `fetch(..., { credentials: 'include' })` `POST`/`DELETE` requests when frontend (`*.vercel.app`) and backend (`*.onrender.com`) live on different eTLD+1 sites. Additionally, behind Render's TLS-terminating reverse proxy, Express needs `app.set('trust proxy', 1)` alongside `secure: process.env.NODE_ENV === 'production'` and `sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax'` in [auth.js](file:///d:/trustvault/backend/src/routes/auth.js) and [app.js](file:///d:/trustvault/backend/src/app.js).
- **Outcome:** Committed in `682b2aa` (`fix: configure cross-site SameSite=None production cookies and add G1-G5 gate tests`), with all 16 tests passing across 5 suites in `npm test`.
