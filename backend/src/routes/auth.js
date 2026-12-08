import { Router } from 'express';
import bcrypt from 'bcrypt';
import { pool, withTransaction } from '../db/pool.js';
import {
  getAuthCookieOptions,
  getClearCookieOptions,
  getCookieName,
  requireAuth,
  signAuthToken,
} from '../middleware/auth.js';
import { recordAuditLog } from '../utils/audit.js';

const router = Router();

const BCRYPT_ROUNDS = 12;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function validateCredentials(email, password, { isRegistration = false } = {}) {
  const normalizedEmail = normalizeEmail(email);
  if (!EMAIL_REGEX.test(normalizedEmail)) {
    return { error: 'A valid email address is required' };
  }

  if (typeof password !== 'string' || password.length === 0) {
    return { error: 'Password is required' };
  }

  if (isRegistration && password.length < 8) {
    return { error: 'Password must be at least 8 characters long' };
  }

  if (password.length > 128) {
    return { error: 'Password must not exceed 128 characters' };
  }

  return { normalizedEmail, password };
}

router.post('/register', async (req, res, next) => {
  try {
    const validation = validateCredentials(req.body?.email, req.body?.password, {
      isRegistration: true,
    });
    if (validation.error) {
      return res.status(400).json({ error: validation.error });
    }

    const { normalizedEmail, password } = validation;
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const user = await withTransaction(async (client) => {
      const insertResult = await client.query(
        `INSERT INTO users (email, password_hash)
         VALUES ($1, $2)
         RETURNING id, email, role, created_at`,
        [normalizedEmail, passwordHash]
      );
      const createdUser = insertResult.rows[0];

      await recordAuditLog({
        client,
        actorId: createdUser.id,
        action: 'REGISTER',
        metadata: {
          ip: req.ip || null,
          userAgent: req.get('user-agent') || null,
        },
      });

      return createdUser;
    });

    const token = signAuthToken(user);
    res.cookie(getCookieName(), token, getAuthCookieOptions());

    return res.status(201).json({ user });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }
    return next(error);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const validation = validateCredentials(req.body?.email, req.body?.password);
    if (validation.error) {
      return res.status(400).json({ error: validation.error });
    }

    const { normalizedEmail, password } = validation;

    const userResult = await pool.query(
      `SELECT id, email, password_hash, role, created_at
       FROM users
       WHERE email = $1`,
      [normalizedEmail]
    );

    if (userResult.rowCount === 0) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const userRow = userResult.rows[0];
    const passwordMatches = await bcrypt.compare(password, userRow.password_hash);
    if (!passwordMatches) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    await recordAuditLog({
      actorId: userRow.id,
      action: 'LOGIN',
      metadata: {
        ip: req.ip || null,
        userAgent: req.get('user-agent') || null,
      },
    });

    const user = {
      id: userRow.id,
      email: userRow.email,
      role: userRow.role,
      created_at: userRow.created_at,
    };

    const token = signAuthToken(user);
    res.cookie(getCookieName(), token, getAuthCookieOptions());

    return res.status(200).json({ user });
  } catch (error) {
    return next(error);
  }
});

router.post('/logout', (req, res) => {
  res.clearCookie(getCookieName(), getClearCookieOptions());
  return res.status(200).json({ message: 'Logged out successfully' });
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT id, email, role, created_at
       FROM users
       WHERE id = $1`,
      [req.user.id]
    );

    if (result.rowCount === 0) {
      res.clearCookie(getCookieName(), getClearCookieOptions());
      return res.status(401).json({ error: 'Account no longer exists' });
    }

    return res.status(200).json({ user: result.rows[0] });
  } catch (error) {
    return next(error);
  }
});

export default router;
