/* ============================================================
   MOMENTUM — api/index.js
   ------------------------------------------------------------
   The whole backend, running as ONE Vercel serverless function.
   vercel.json rewrites every request to this function, which
   handles the JSON API (/api/...) AND server-renders the HTML
   pages (injecting window.__MOMENTUM_USER__).
     - "sessions" are a signed JWT cookie (see lib/auth.js)
     - data lives in Postgres on Neon (see lib/db.js)
     - transactional email goes through Resend (see lib/email.js)
   ============================================================ */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');

const pool = require('../lib/db');
const { createSessionCookie, clearSessionCookie, getUserIdFromRequest } = require('../lib/auth');
const { sendVerificationEmail, sendPasswordResetEmail } = require('../lib/email');

const PAGES_DIR = path.join(__dirname, '..', 'pages');

const BCRYPT_ROUNDS = 12;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 60 * 1000;
const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

const AVATAR_COLORS = ['#40039d', '#c5289b', '#0e8f6b', '#c76b00', '#2563eb', '#b0233f'];

const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', '12345678', '123456789',
  'qwerty123', 'letmein', 'iloveyou', 'admin123', 'welcome1',
]);

// Burns the same CPU time on unknown-email logins as on real ones, so
// response timing can't be used to enumerate which emails have accounts.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), BCRYPT_ROUNDS);

const app = express();
app.set('trust proxy', 1); // Vercel always sits behind its own edge network/proxy
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: false, // the front-end wasn't built with CSP in mind; enable + tune this later
}));
app.use(express.json({ limit: '256kb' }));

/* ---------- helpers ---------- */
function randomToken() {
  return crypto.randomBytes(32).toString('hex');
}

function pickAvatarColor(seed) {
  let h = 0;
  for (const ch of String(seed)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

// Full shape for the signed-in user themselves (their own data).
function publicUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    bio: row.bio || '',
    avatarColor: row.avatar_color,
    emailVerified: !!row.email_verified,
  };
}

// Shape for viewing someone ELSE's profile — no email address exposed.
function publicProfile(row) {
  return {
    id: row.id,
    name: row.name,
    bio: row.bio || '',
    avatarColor: row.avatar_color,
    createdAt: row.created_at,
  };
}

async function getUserById(id) {
  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
  return rows[0] || null;
}

async function logAdminAction(admin, action, target) {
  try {
    await pool.query(
      'INSERT INTO admin_audit_log (admin_id, admin_name, action, target, created_at) VALUES ($1, $2, $3, $4, $5)',
      [admin.id, admin.name, action, target, new Date().toISOString()]
    );
  } catch (err) { console.error('audit log failed:', err); }
}

// Verifies the session cookie and, if valid, re-issues it with a fresh
// 12h expiry (sliding session). Also blocks suspended accounts.
async function requireAuthApi(req, res, next) {
  const uid = getUserIdFromRequest(req);
  if (!uid) return res.status(401).json({ ok: false, error: 'Not signed in.' });
  const user = await getUserById(uid);
  if (!user) return res.status(401).json({ ok: false, error: 'Not signed in.' });
  if (user.status === 'suspended') {
    res.set('Set-Cookie', clearSessionCookie());
    return res.status(403).json({ ok: false, error: 'This account has been suspended. Contact support if you think this is a mistake.' });
  }
  req.userId = uid;
  req.user = user;
  res.set('Set-Cookie', createSessionCookie(uid));
  next();
}

// Same as above, but also requires role === 'admin'.
async function requireAdminApi(req, res, next) {
  const uid = getUserIdFromRequest(req);
  if (!uid) return res.status(401).json({ ok: false, error: 'Not signed in.' });
  const user = await getUserById(uid);
  if (!user || user.status === 'suspended') return res.status(401).json({ ok: false, error: 'Not signed in.' });
  if (user.role !== 'admin') return res.status(403).json({ ok: false, error: 'Admin access only.' });
  req.userId = uid;
  req.user = user;
  res.set('Set-Cookie', createSessionCookie(uid));
  next();
}

// Attaches req.userId if a valid session exists, but doesn't require one.
// Used on public read endpoints that behave slightly differently when
// the visitor happens to be signed in (e.g. "isFollowing", "likedByMe").
async function optionalAuth(req, res, next) {
  const uid = getUserIdFromRequest(req);
  req.userId = uid || null;
  next();
}

/* ---------- auth API ---------- */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

app.post('/api/auth/signup', authLimiter, async (req, res, next) => {
  try {
    let { name, email, password } = req.body || {};
    name = String(name || '').trim();
    email = String(email || '').trim().toLowerCase();
    password = String(password || '');

    if (!name) return res.status(400).json({ ok: false, error: 'Enter your name.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ ok: false, error: 'Enter a valid email address.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ ok: false, error: 'Password must be at least 8 characters.' });
    }
    if (COMMON_PASSWORDS.has(password.toLowerCase())) {
      return res.status(400).json({ ok: false, error: 'That password is too common — pick something less guessable.' });
    }

    const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existing.rows[0]) {
      return res.status(409).json({ ok: false, error: 'An account with that email already exists — try logging in instead.' });
    }

    const passHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const now = new Date().toISOString();
    const verifyToken = randomToken();
    const verifyExpires = Date.now() + VERIFY_TOKEN_TTL_MS;

    const inserted = await pool.query(
      `INSERT INTO users (name, email, pass_hash, created_at, avatar_color, verify_token, verify_token_expires)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [name, email, passHash, now, pickAvatarColor(email), verifyToken, verifyExpires]
    );
    const user = inserted.rows[0];

    await pool.query(
      'INSERT INTO user_data (user_id, data, updated_at) VALUES ($1, $2, $3)',
      [user.id, JSON.stringify({ habits: [], goals: [] }), now]
    );

    sendVerificationEmail(email, name, verifyToken).catch((e) => console.error('verification email failed:', e));

    res.set('Set-Cookie', createSessionCookie(user.id));
    res.json({ ok: true, user: publicUser(user) });
  } catch (err) { next(err); }
});

app.post('/api/auth/login', authLimiter, async (req, res, next) => {
  try {
    let { email, password } = req.body || {};
    email = String(email || '').trim().toLowerCase();
    password = String(password || '');

    const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    const user = rows[0];

    if (user && user.lock_until && Number(user.lock_until) > Date.now()) {
      const secs = Math.ceil((Number(user.lock_until) - Date.now()) / 1000);
      return res.status(429).json({ ok: false, error: `Too many failed attempts. Try again in ${secs}s.` });
    }

    const valid = user
      ? await bcrypt.compare(password, user.pass_hash)
      : await bcrypt.compare(password, DUMMY_HASH);

    if (!user || !valid) {
      if (user) {
        const failedCount = user.failed_count + 1;
        const lockUntil = failedCount >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_MS : null;
        await pool.query(
          'UPDATE users SET failed_count = $1, lock_until = $2 WHERE id = $3',
          [lockUntil ? 0 : failedCount, lockUntil, user.id]
        );
      }
      return res.status(401).json({ ok: false, error: 'Incorrect email or password.' });
    }

    if (user.status === 'suspended') {
      return res.status(403).json({ ok: false, error: 'This account has been suspended. Contact support if you think this is a mistake.' });
    }

    await pool.query('UPDATE users SET failed_count = 0, lock_until = NULL WHERE id = $1', [user.id]);

    res.set('Set-Cookie', createSessionCookie(user.id));
    res.json({ ok: true, user: publicUser(user) });
  } catch (err) { next(err); }
});

app.post('/api/auth/logout', (req, res) => {
  res.set('Set-Cookie', clearSessionCookie());
  res.json({ ok: true });
});

app.post('/api/auth/verify-email', async (req, res, next) => {
  try {
    const token = String((req.body || {}).token || '');
    if (!token) return res.status(400).json({ ok: false, error: 'Missing verification token.' });

    const { rows } = await pool.query('SELECT * FROM users WHERE verify_token = $1', [token]);
    const user = rows[0];
    if (!user) return res.status(400).json({ ok: false, error: 'That verification link is invalid or already used.' });
    if (!user.verify_token_expires || Number(user.verify_token_expires) < Date.now()) {
      return res.status(400).json({ ok: false, error: 'That verification link has expired. Request a new one from your account.' });
    }

    await pool.query(
      'UPDATE users SET email_verified = true, verify_token = NULL, verify_token_expires = NULL WHERE id = $1',
      [user.id]
    );
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.post('/api/auth/resend-verification', requireAuthApi, async (req, res, next) => {
  try {
    if (req.user.email_verified) return res.json({ ok: true, alreadyVerified: true });
    const token = randomToken();
    const expires = Date.now() + VERIFY_TOKEN_TTL_MS;
    await pool.query('UPDATE users SET verify_token = $1, verify_token_expires = $2 WHERE id = $3', [token, expires, req.user.id]);
    sendVerificationEmail(req.user.email, req.user.name, token).catch((e) => console.error(e));
    res.json({ ok: true });
  } catch (err) { next(err); }
});

const forgotLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });

app.post('/api/auth/forgot-password', forgotLimiter, async (req, res, next) => {
  try {
    const email = String((req.body || {}).email || '').trim().toLowerCase();
    // Always respond ok — never reveal whether an email has an account.
    const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    const user = rows[0];
    if (user) {
      const token = randomToken();
      const expires = Date.now() + RESET_TOKEN_TTL_MS;
      await pool.query('UPDATE users SET reset_token = $1, reset_token_expires = $2 WHERE id = $3', [token, expires, user.id]);
      sendPasswordResetEmail(user.email, user.name, token).catch((e) => console.error(e));
    }
    res.json({ ok: true, message: 'If that email has an account, a reset link is on its way.' });
  } catch (err) { next(err); }
});

app.post('/api/auth/reset-password', forgotLimiter, async (req, res, next) => {
  try {
    const token = String((req.body || {}).token || '');
    const password = String((req.body || {}).password || '');
    if (!token) return res.status(400).json({ ok: false, error: 'Missing reset token.' });
    if (password.length < 8) return res.status(400).json({ ok: false, error: 'Password must be at least 8 characters.' });
    if (COMMON_PASSWORDS.has(password.toLowerCase())) {
      return res.status(400).json({ ok: false, error: 'That password is too common — pick something less guessable.' });
    }

    const { rows } = await pool.query('SELECT * FROM users WHERE reset_token = $1', [token]);
    const user = rows[0];
    if (!user) return res.status(400).json({ ok: false, error: 'That reset link is invalid or already used.' });
    if (!user.reset_token_expires || Number(user.reset_token_expires) < Date.now()) {
      return res.status(400).json({ ok: false, error: 'That reset link has expired. Request a new one.' });
    }

    const passHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await pool.query(
      'UPDATE users SET pass_hash = $1, reset_token = NULL, reset_token_expires = NULL, failed_count = 0, lock_until = NULL WHERE id = $2',
      [passHash, user.id]
    );
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.post('/api/auth/change-password', requireAuthApi, async (req, res, next) => {
  try {
    const currentPassword = String((req.body || {}).currentPassword || '');
    const newPassword = String((req.body || {}).newPassword || '');
    if (newPassword.length < 8) return res.status(400).json({ ok: false, error: 'New password must be at least 8 characters.' });
    if (COMMON_PASSWORDS.has(newPassword.toLowerCase())) {
      return res.status(400).json({ ok: false, error: 'That password is too common — pick something less guessable.' });
    }

    const valid = await bcrypt.compare(currentPassword, req.user.pass_hash);
    if (!valid) return res.status(401).json({ ok: false, error: 'Current password is incorrect.' });

    const passHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    await pool.query('UPDATE users SET pass_hash = $1 WHERE id = $2', [passHash, req.user.id]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

/* ---------- per-user data API (habits/goals) ---------- */
app.get('/api/data', requireAuthApi, async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT data FROM user_data WHERE user_id = $1', [req.userId]);
    res.json({ ok: true, data: rows[0] ? JSON.parse(rows[0].data) : { habits: [], goals: [] } });
  } catch (err) { next(err); }
});

app.put('/api/data', requireAuthApi, async (req, res, next) => {
  try {
    const { habits, goals } = req.body || {};
    if (!Array.isArray(habits) || !Array.isArray(goals)) {
      return res.status(400).json({ ok: false, error: 'Malformed data.' });
    }
    const payload = JSON.stringify({ habits, goals });
    const now = new Date().toISOString();
    await pool.query(`
      INSERT INTO user_data (user_id, data, updated_at) VALUES ($1, $2, $3)
      ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
    `, [req.userId, payload, now]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

/* ---------- profile API ---------- */
app.put('/api/users/me', requireAuthApi, async (req, res, next) => {
  try {
    let { name, bio } = req.body || {};
    name = String(name || '').trim();
    bio = String(bio || '').trim();
    if (!name) return res.status(400).json({ ok: false, error: 'Name can\'t be empty.' });
    if (name.length > 60) return res.status(400).json({ ok: false, error: 'Name is too long (60 characters max).' });
    if (bio.length > 280) return res.status(400).json({ ok: false, error: 'Bio is too long (280 characters max).' });

    const { rows } = await pool.query('UPDATE users SET name = $1, bio = $2 WHERE id = $3 RETURNING *', [name, bio, req.userId]);
    res.json({ ok: true, user: publicUser(rows[0]) });
  } catch (err) { next(err); }
});

app.get('/api/users/:id', optionalAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'Bad user id.' });

    const user = await getUserById(id);
    if (!user) return res.status(404).json({ ok: false, error: 'User not found.' });

    const [{ rows: followerRows }, { rows: followingRows }, { rows: postRows }] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS n FROM follows WHERE followee_id = $1', [id]),
      pool.query('SELECT COUNT(*)::int AS n FROM follows WHERE follower_id = $1', [id]),
      pool.query('SELECT COUNT(*)::int AS n FROM community_posts WHERE user_id = $1', [id]),
    ]);

    let isFollowing = false;
    if (req.userId && req.userId !== id) {
      const { rows } = await pool.query('SELECT 1 FROM follows WHERE follower_id = $1 AND followee_id = $2', [req.userId, id]);
      isFollowing = !!rows[0];
    }

    res.json({
      ok: true,
      profile: {
        ...publicProfile(user),
        followerCount: followerRows[0].n,
        followingCount: followingRows[0].n,
        postCount: postRows[0].n,
        isFollowing,
        isSelf: req.userId === id,
      },
    });
  } catch (err) { next(err); }
});

app.get('/api/users/:id/posts', optionalAuth, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'Bad user id.' });
    const { rows } = await pool.query('SELECT * FROM community_posts WHERE user_id = $1 ORDER BY created_at DESC', [id]);
    const posts = await Promise.all(rows.map((p) => hydratePost(p, req.userId)));
    res.json({ ok: true, posts });
  } catch (err) { next(err); }
});

const followLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 100, standardHeaders: true, legacyHeaders: false });

app.post('/api/users/:id/follow', followLimiter, requireAuthApi, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'Bad user id.' });
    if (id === req.userId) return res.status(400).json({ ok: false, error: 'You can\'t follow yourself.' });
    const target = await getUserById(id);
    if (!target) return res.status(404).json({ ok: false, error: 'User not found.' });

    await pool.query(
      'INSERT INTO follows (follower_id, followee_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [req.userId, id, new Date().toISOString()]
    );
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.delete('/api/users/:id/follow', followLimiter, requireAuthApi, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'Bad user id.' });
    await pool.query('DELETE FROM follows WHERE follower_id = $1 AND followee_id = $2', [req.userId, id]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

/* ---------- community API ---------- */
const communityWriteLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });

async function hydratePost(row, viewerId) {
  const [{ rows: replies }, { rows: likeCountRows }] = await Promise.all([
    pool.query('SELECT * FROM community_replies WHERE post_id = $1 ORDER BY created_at ASC', [row.id]),
    pool.query('SELECT COUNT(*)::int AS n FROM post_likes WHERE post_id = $1', [row.id]),
  ]);
  let likedByMe = false;
  if (viewerId) {
    const { rows } = await pool.query('SELECT 1 FROM post_likes WHERE user_id = $1 AND post_id = $2', [viewerId, row.id]);
    likedByMe = !!rows[0];
  }
  return {
    id: row.id,
    authorId: row.user_id,
    author: row.author_name,
    title: row.title,
    body: row.body,
    createdAt: row.created_at,
    likeCount: likeCountRows[0].n,
    likedByMe,
    canDelete: !!viewerId && viewerId === row.user_id,
    replies: replies.map((r) => ({
      id: r.id,
      authorId: r.user_id,
      author: r.author_name,
      body: r.body,
      createdAt: r.created_at,
    })),
  };
}

app.get('/api/community/posts', optionalAuth, async (req, res, next) => {
  try {
    const { rows: posts } = await pool.query('SELECT * FROM community_posts ORDER BY created_at DESC');
    const out = await Promise.all(posts.map((p) => hydratePost(p, req.userId)));
    res.json({ ok: true, posts: out });
  } catch (err) { next(err); }
});

app.post('/api/community/posts', communityWriteLimiter, requireAuthApi, async (req, res, next) => {
  try {
    let { title, body } = req.body || {};
    title = String(title || '').trim();
    body = String(body || '').trim();
    if (!title) return res.status(400).json({ ok: false, error: 'Give your post a title.' });
    if (title.length > 120) return res.status(400).json({ ok: false, error: 'Title is too long (120 characters max).' });
    if (!body) return res.status(400).json({ ok: false, error: 'Write something in the post.' });
    if (body.length > 4000) return res.status(400).json({ ok: false, error: 'Post is too long (4000 characters max).' });

    const now = new Date().toISOString();
    const { rows } = await pool.query(
      'INSERT INTO community_posts (user_id, author_name, title, body, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [req.user.id, req.user.name, title, body, now]
    );
    res.json({ ok: true, post: await hydratePost(rows[0], req.userId) });
  } catch (err) { next(err); }
});

app.delete('/api/community/posts/:id', requireAuthApi, async (req, res, next) => {
  try {
    const postId = Number(req.params.id);
    if (!Number.isInteger(postId)) return res.status(400).json({ ok: false, error: 'Bad post id.' });
    const { rows } = await pool.query('SELECT * FROM community_posts WHERE id = $1', [postId]);
    const post = rows[0];
    if (!post) return res.status(404).json({ ok: false, error: 'That post no longer exists.' });
    if (post.user_id !== req.userId && req.user.role !== 'admin') {
      return res.status(403).json({ ok: false, error: 'You can only delete your own posts.' });
    }
    await pool.query('DELETE FROM community_posts WHERE id = $1', [postId]);
    if (req.user.role === 'admin' && post.user_id !== req.userId) {
      await logAdminAction(req.user, 'delete_post', `post #${postId} by ${post.author_name}`);
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.post('/api/community/posts/:id/replies', communityWriteLimiter, requireAuthApi, async (req, res, next) => {
  try {
    const postId = Number(req.params.id);
    let { body } = req.body || {};
    body = String(body || '').trim();
    if (!Number.isInteger(postId)) return res.status(400).json({ ok: false, error: 'Bad post id.' });
    if (!body) return res.status(400).json({ ok: false, error: 'Reply is empty.' });
    if (body.length > 1000) return res.status(400).json({ ok: false, error: 'Reply is too long (1000 characters max).' });

    const { rows: postRows } = await pool.query('SELECT id FROM community_posts WHERE id = $1', [postId]);
    if (!postRows[0]) return res.status(404).json({ ok: false, error: 'That post no longer exists.' });

    const now = new Date().toISOString();
    const { rows } = await pool.query(
      'INSERT INTO community_replies (post_id, user_id, author_name, body, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [postId, req.user.id, req.user.name, body, now]
    );
    res.json({ ok: true, reply: { id: rows[0].id, authorId: rows[0].user_id, author: rows[0].author_name, body: rows[0].body, createdAt: rows[0].created_at } });
  } catch (err) { next(err); }
});

app.post('/api/community/posts/:id/like', followLimiter, requireAuthApi, async (req, res, next) => {
  try {
    const postId = Number(req.params.id);
    if (!Number.isInteger(postId)) return res.status(400).json({ ok: false, error: 'Bad post id.' });
    await pool.query(
      'INSERT INTO post_likes (user_id, post_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [req.userId, postId, new Date().toISOString()]
    );
    const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM post_likes WHERE post_id = $1', [postId]);
    res.json({ ok: true, likeCount: rows[0].n });
  } catch (err) { next(err); }
});

app.delete('/api/community/posts/:id/like', followLimiter, requireAuthApi, async (req, res, next) => {
  try {
    const postId = Number(req.params.id);
    if (!Number.isInteger(postId)) return res.status(400).json({ ok: false, error: 'Bad post id.' });
    await pool.query('DELETE FROM post_likes WHERE user_id = $1 AND post_id = $2', [req.userId, postId]);
    const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM post_likes WHERE post_id = $1', [postId]);
    res.json({ ok: true, likeCount: rows[0].n });
  } catch (err) { next(err); }
});

/* ---------- reports / complaints ---------- */
const reportLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });

app.post('/api/reports', reportLimiter, requireAuthApi, async (req, res, next) => {
  try {
    let { targetType, targetId, reason } = req.body || {};
    targetType = String(targetType || '');
    targetId = Number(targetId);
    reason = String(reason || '').trim();
    if (!['post', 'user'].includes(targetType)) return res.status(400).json({ ok: false, error: 'Invalid report type.' });
    if (!Number.isInteger(targetId)) return res.status(400).json({ ok: false, error: 'Invalid target.' });
    if (!reason) return res.status(400).json({ ok: false, error: 'Tell us what\'s wrong.' });
    if (reason.length > 500) return res.status(400).json({ ok: false, error: 'Reason is too long (500 characters max).' });

    await pool.query(
      'INSERT INTO reports (reporter_id, target_type, target_id, reason, created_at) VALUES ($1, $2, $3, $4, $5)',
      [req.userId, targetType, targetId, reason, new Date().toISOString()]
    );
    res.json({ ok: true, message: 'Thanks — our team will take a look.' });
  } catch (err) { next(err); }
});

/* ---------- admin API ---------- */
app.post('/api/admin/login', authLimiter, async (req, res, next) => {
  try {
    let { email, password } = req.body || {};
    email = String(email || '').trim().toLowerCase();
    password = String(password || '');

    const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    const user = rows[0];

    if (user && user.lock_until && Number(user.lock_until) > Date.now()) {
      const secs = Math.ceil((Number(user.lock_until) - Date.now()) / 1000);
      return res.status(429).json({ ok: false, error: `Too many failed attempts. Try again in ${secs}s.` });
    }

    const valid = user ? await bcrypt.compare(password, user.pass_hash) : await bcrypt.compare(password, DUMMY_HASH);
    if (!user || !valid || user.role !== 'admin') {
      if (user && !valid) {
        const failedCount = user.failed_count + 1;
        const lockUntil = failedCount >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_MS : null;
        await pool.query('UPDATE users SET failed_count = $1, lock_until = $2 WHERE id = $3', [lockUntil ? 0 : failedCount, lockUntil, user.id]);
      }
      return res.status(401).json({ ok: false, error: 'Incorrect email/password, or this account has no admin access.' });
    }
    if (user.status === 'suspended') return res.status(403).json({ ok: false, error: 'This account has been suspended.' });

    await pool.query('UPDATE users SET failed_count = 0, lock_until = NULL WHERE id = $1', [user.id]);
    res.set('Set-Cookie', createSessionCookie(user.id));
    res.json({ ok: true, user: publicUser(user) });
  } catch (err) { next(err); }
});

app.get('/api/admin/me', requireAdminApi, (req, res) => {
  res.json({ ok: true, user: publicUser(req.user) });
});

app.get('/api/admin/stats', requireAdminApi, async (req, res, next) => {
  try {
    const [users, posts, openReports, admins] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS n FROM users'),
      pool.query('SELECT COUNT(*)::int AS n FROM community_posts'),
      pool.query(`SELECT COUNT(*)::int AS n FROM reports WHERE status = 'open'`),
      pool.query(`SELECT COUNT(*)::int AS n FROM users WHERE role = 'admin'`),
    ]);
    res.json({
      ok: true,
      stats: {
        userCount: users.rows[0].n,
        postCount: posts.rows[0].n,
        openReports: openReports.rows[0].n,
        adminCount: admins.rows[0].n,
      },
    });
  } catch (err) { next(err); }
});

app.get('/api/admin/users', requireAdminApi, async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const roleFilter = String(req.query.role || '').trim();
    let rows;
    if (roleFilter) {
      ({ rows } = await pool.query('SELECT * FROM users WHERE role = $1 ORDER BY created_at DESC LIMIT 200', [roleFilter]));
    } else if (q) {
      ({ rows } = await pool.query(
        `SELECT * FROM users WHERE LOWER(name) LIKE $1 OR LOWER(email) LIKE $1 ORDER BY created_at DESC LIMIT 100`,
        [`%${q}%`]
      ));
    } else {
      ({ rows } = await pool.query('SELECT * FROM users ORDER BY created_at DESC LIMIT 100'));
    }
    res.json({ ok: true, users: rows.map((u) => ({ ...publicUser(u), status: u.status })) });
  } catch (err) { next(err); }
});

app.post('/api/admin/users/:id/suspend', requireAdminApi, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'Bad user id.' });
    if (id === req.userId) return res.status(400).json({ ok: false, error: 'You can\'t suspend yourself.' });
    const { rows } = await pool.query(`UPDATE users SET status = 'suspended' WHERE id = $1 RETURNING *`, [id]);
    if (!rows[0]) return res.status(404).json({ ok: false, error: 'User not found.' });
    await logAdminAction(req.user, 'suspend_user', `${rows[0].name} <${rows[0].email}>`);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.post('/api/admin/users/:id/unsuspend', requireAdminApi, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'Bad user id.' });
    const { rows } = await pool.query(`UPDATE users SET status = 'active' WHERE id = $1 RETURNING *`, [id]);
    if (!rows[0]) return res.status(404).json({ ok: false, error: 'User not found.' });
    await logAdminAction(req.user, 'unsuspend_user', `${rows[0].name} <${rows[0].email}>`);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.post('/api/admin/users/:id/promote', requireAdminApi, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'Bad user id.' });
    const { rows } = await pool.query(`UPDATE users SET role = 'admin' WHERE id = $1 RETURNING *`, [id]);
    if (!rows[0]) return res.status(404).json({ ok: false, error: 'User not found.' });
    await logAdminAction(req.user, 'promote_to_admin', `${rows[0].name} <${rows[0].email}>`);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.post('/api/admin/users/:id/demote', requireAdminApi, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'Bad user id.' });
    if (id === req.userId) return res.status(400).json({ ok: false, error: 'You can\'t remove your own admin access.' });
    const { rows } = await pool.query(`UPDATE users SET role = 'user' WHERE id = $1 RETURNING *`, [id]);
    if (!rows[0]) return res.status(404).json({ ok: false, error: 'User not found.' });
    await logAdminAction(req.user, 'demote_admin', `${rows[0].name} <${rows[0].email}>`);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.delete('/api/admin/users/:id', requireAdminApi, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'Bad user id.' });
    if (id === req.userId) return res.status(400).json({ ok: false, error: 'You can\'t delete your own account here.' });
    const { rows } = await pool.query('SELECT name, email FROM users WHERE id = $1', [id]);
    if (!rows[0]) return res.status(404).json({ ok: false, error: 'User not found.' });
    await pool.query('DELETE FROM users WHERE id = $1', [id]);
    await logAdminAction(req.user, 'delete_user', `${rows[0].name} <${rows[0].email}>`);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.delete('/api/admin/posts/:id', requireAdminApi, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'Bad post id.' });
    const { rows } = await pool.query('SELECT title, author_name FROM community_posts WHERE id = $1', [id]);
    if (!rows[0]) return res.status(404).json({ ok: false, error: 'Post not found.' });
    await pool.query('DELETE FROM community_posts WHERE id = $1', [id]);
    await logAdminAction(req.user, 'delete_post', `"${rows[0].title}" by ${rows[0].author_name}`);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.get('/api/admin/reports', requireAdminApi, async (req, res, next) => {
  try {
    const status = String(req.query.status || 'open');
    const { rows } = await pool.query(
      `SELECT r.*, u.name AS reporter_name FROM reports r LEFT JOIN users u ON u.id = r.reporter_id
       WHERE r.status = $1 ORDER BY r.created_at DESC LIMIT 100`,
      [status]
    );
    res.json({
      ok: true,
      reports: rows.map((r) => ({
        id: r.id,
        reporterId: r.reporter_id,
        reporterName: r.reporter_name || 'Deleted user',
        targetType: r.target_type,
        targetId: r.target_id,
        reason: r.reason,
        status: r.status,
        createdAt: r.created_at,
      })),
    });
  } catch (err) { next(err); }
});

app.post('/api/admin/reports/:id/resolve', requireAdminApi, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const action = String((req.body || {}).status || 'resolved');
    if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'Bad report id.' });
    if (!['resolved', 'dismissed'].includes(action)) return res.status(400).json({ ok: false, error: 'Invalid status.' });
    const { rows } = await pool.query(
      'UPDATE reports SET status = $1, resolved_at = $2, resolved_by = $3 WHERE id = $4 RETURNING *',
      [action, new Date().toISOString(), req.userId, id]
    );
    if (!rows[0]) return res.status(404).json({ ok: false, error: 'Report not found.' });
    await logAdminAction(req.user, `report_${action}`, `report #${id}`);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.get('/api/admin/audit-log', requireAdminApi, async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT * FROM admin_audit_log ORDER BY created_at DESC LIMIT 100');
    res.json({ ok: true, log: rows });
  } catch (err) { next(err); }
});

/* ---------- HTML pages ---------- */
// Every page gets window.__MOMENTUM_USER__ injected server-side (null if
// logged out) so the front-end nav/greeting can be synchronous.
async function sendPage(req, res, filename, { protect = false, adminOnly = false } = {}) {
  const filePath = path.join(PAGES_DIR, filename);
  if (!fs.existsSync(filePath)) return res.status(404).send('Not found');

  const uid = getUserIdFromRequest(req);
  const user = uid ? await getUserById(uid) : null;

  if (protect && !user) {
    return res.redirect('/login.html?next=' + encodeURIComponent(filename));
  }
  if (adminOnly && (!user || user.role !== 'admin')) {
    return res.redirect('/admin-login.html');
  }

  const userJson = JSON.stringify(user ? publicUser(user) : null);

  let html = fs.readFileSync(filePath, 'utf8');
  html = html.replace('</head>', `  <script>window.__MOMENTUM_USER__ = ${userJson};</script>\n</head>`);

  if (uid && user) res.set('Set-Cookie', createSessionCookie(uid)); // sliding expiry
  if (protect || adminOnly) res.set('Cache-Control', 'no-store');
  res.type('html').send(html);
}

const PUBLIC_PAGES = [
  'about.html', 'blog.html', 'blog-post.html', 'community.html', 'contact.html',
  'login.html', 'signup.html', 'profile.html', 'reset-password.html', 'verify-email.html',
  'admin-login.html',
];
PUBLIC_PAGES.forEach((name) => app.get('/' + name, (req, res, next) => sendPage(req, res, name).catch(next)));
app.get('/', (req, res, next) => sendPage(req, res, 'index.html').catch(next));
app.get('/index.html', (req, res, next) => sendPage(req, res, 'index.html').catch(next));
app.get('/app.html', (req, res, next) => sendPage(req, res, 'app.html', { protect: true }).catch(next));
app.get('/admin-dashboard.html', (req, res, next) => sendPage(req, res, 'admin-dashboard.html', { adminOnly: true }).catch(next));

app.use((req, res) => res.status(404).send('Not found'));

// Central error handler — keeps a bad query/bug from leaking a stack trace
// to the client, and shows up in `vercel logs` / the Vercel dashboard.
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ ok: false, error: 'Something went wrong on our end. Try again shortly.' });
});

// Vercel calls this function directly with (req, res) — no app.listen needed.
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`Momentum running on http://localhost:${PORT}`));
}

module.exports = app;
