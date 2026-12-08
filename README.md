# TrustVault

**TrustVault** is a zero-trust document-sharing platform built with **Node.js + Express + PostgreSQL** (`/backend`) and **React + Vite + Tailwind CSS** (`/frontend`). Files are stored privately on the server, every authorization check happens server-side on every request, and every security-relevant event is recorded in a tamper-evident SHA-256 hash-chained PostgreSQL audit ledger.

---

## Architecture Overview

```text
trustvault/
├── backend/
│   ├── migrations/
│   │   └── 001_init.sql          # users, documents, document_shares, audit_logs + immutability trigger
│   ├── private_storage/          # UUID-keyed private files (never exposed via express.static)
│   ├── src/
│   │   ├── app.js                # trust proxy, helmet, CORS (credentials: true), route mounting
│   │   ├── server.js             # loads dotenv/config and starts HTTP server
│   │   ├── db/
│   │   │   ├── pool.js           # pg Pool & withTransaction helper
│   │   │   └── migrate.js        # idempotent SQL migration runner (npm run migrate)
│   │   ├── middleware/
│   │   │   └── auth.js           # requireAuth (verifies HttpOnly JWT cookie -> req.user)
│   │   ├── routes/
│   │   │   ├── auth.js           # /api/auth/{register,login,logout,me}
│   │   │   └── documents.js      # /api/documents/* & /api/audit/{,verify}
│   │   └── utils/
│   │       └── audit.js          # LOCK TABLE EXCLUSIVE + SHA-256 chain & verifier
│   └── tests/
│       ├── audit_and_auth.test.js
│       ├── documents.test.js
│       └── security_gates.test.js
└── frontend/
    └── src/
        ├── context/ThemeContext.jsx
        ├── lib/api.js            # fetch wrapper with credentials: 'include'
        └── components/           # AuthView, Navbar, 3 dashboard tabs, ShareModal, DocumentViewerModal
```

### Security Guarantees (G1–G5)

| Gate | Guarantee | How TrustVault Enforces It |
|---|---|---|
| **G1** | **IDOR Blocked** | Every document endpoint requires a valid `HttpOnly` JWT cookie (`requireAuth`) and verifies ownership, `ADMIN` role, or an active `document_shares` row before reading metadata or streaming bytes. Denied attempts log `DENIED_ACCESS` and return `403`. |
| **G2** | **Immediate Revocation** | `DELETE /api/documents/:id/share/:targetUserId` deletes the share record immediately and logs `REVOKE`. Because `/view` and `/download` check PostgreSQL on every request, open tabs or bookmarked URLs fail immediately with `403` + `DENIED_ACCESS`. |
| **G3** | **View Cannot Download** | `GET /api/documents/:id/view` permits `VIEW` or `DOWNLOAD` shares (`Content-Disposition: inline`), whereas `GET /api/documents/:id/download` strictly requires ownership, `ADMIN`, or `permission === 'DOWNLOAD'` (`VIEW` returns `403` + `DENIED_ACCESS`). |
| **G4** | **Owner-Only Management** | Only `owner_id` (or `ADMIN`) can share (`POST /:id/share`), revoke (`DELETE /:id/share/:targetUserId`), view document audit logs (`GET /:id/audit`), or delete (`DELETE /:id`). Shared recipients cannot escalate or delete. |
| **G5** | **Tamper-Evident Audit Log** | `audit_logs` is protected by `trg_audit_logs_immutable` (`BEFORE UPDATE OR DELETE` raises a SQL exception). `recordAuditLog` acquires `LOCK TABLE audit_logs IN EXCLUSIVE MODE` and computes a SHA-256 chain over `prev_hash`, `actor_id`, `action`, `document_id`, canonicalized `metadata`, and `created_at`. `GET /api/audit/verify` recomputes all hashes from ID `1` to `N` and reports `{ valid, totalEntries, brokenAtId }`. |

See [THREATS.md](file:///d:/trustvault/THREATS.md) for the full threat model and [PROMPTS.md](file:///d:/trustvault/PROMPTS.md) for the development log.

---

## Local Setup & Commands

### Prerequisites
- **Node.js** v20+ (tested on Node v24.12.0)
- **PostgreSQL** 13+ database (local or hosted such as Neon)

### 1. Install Dependencies

```bash
# Backend
cd backend
npm install

# Frontend
cd ../frontend
npm install
```

### 2. Configure Environment Variables

Copy the example environment files and fill in your PostgreSQL connection string and JWT secret:

```bash
# Backend (backend/.env)
cp backend/.env.example backend/.env

# Frontend (frontend/.env)
cp frontend/.env.example frontend/.env
```

Key `backend/.env` variables:
- `PORT=5000` (matches `frontend` default `VITE_API_URL=http://localhost:5000`)
- `NODE_ENV=development` (set `production` on Render so cookies use `Secure` + `SameSite=None`)
- `DATABASE_URL=postgresql://...`
- `JWT_SECRET=<at-least-32-char-random-secret>`
- `FRONTEND_URL=http://localhost:5173` (set to your Vercel URL in production)

Key `frontend/.env` variable:
- `VITE_API_URL=http://localhost:5000`

### 3. Run Database Migrations

```bash
cd backend
npm run migrate
```

This executes [001_init.sql](file:///d:/trustvault/backend/migrations/001_init.sql) inside a transaction and records applied migrations in `schema_migrations`.

### 4. Run Backend Tests

```bash
cd backend
npm test
```

Runs all Node test suites (`node --test tests/*.test.js`), covering auth cookies, audit hash chaining, private storage, access control, and security gates **G1–G5**.

### 5. Run Backend & Frontend Locally

Start the backend in one terminal:

```bash
cd backend
npm run dev
```

Start the frontend in a second terminal:

```bash
cd frontend
npm run dev
```

Open `http://localhost:5173` in your browser.

---

## Production Deployment Notes (Vercel + Render)

- **Backend (Render):** Set `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, and `FRONTEND_URL=https://<your-app>.vercel.app`. Express enables `app.set('trust proxy', 1)` and sets `HttpOnly`, `Secure`, `SameSite=None` cookies for cross-site credentialed requests.
- **Frontend (Vercel):** Set `VITE_API_URL=https://<your-backend>.onrender.com` and build with `npm run build` inside `frontend/`.
