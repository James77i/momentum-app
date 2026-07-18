/* ============================================================
   MOMENTUM — api/index.js
   ------------------------------------------------------------
   This is the whole backend, running as ONE Vercel serverless
   function. vercel.json rewrites every request that isn't a real
   static file (in /public) to this function, so it handles both
   the JSON API (/api/...) AND server-rendering the HTML pages
   (injecting window.__MOMENTUM_USER__), exactly like the old
   server.js did — just stateless, so it fits Vercel's model:
     - no local disk to store SQLite or session files on
     - "sessions" are a signed JWT cookie (see lib/auth.js)
     - data lives in Postgres on Neon (see lib/db.js)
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

const PAGES_DIR = path.join(__dirname, '..', 'pages');

const BCRYPT_ROUNDS = 12;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 60 * 1000;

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
function publicUser(row) {
  return { id: row.id, name: row.name, email: row.email };
}

async function getUserById(id) {
  const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
  return rows[0] || null;
}

// Verifies the session cookie and, if valid, re-issues it with a fresh
// 12h expiry (sliding session, same behavior as the old server).
async function requireAuthApi(req, res, next) {
  const uid = getUserIdFromRequest(req);
  if (!uid) return res.status(401).json({ ok: false, error: 'Not signed in.' });
  req.userId = uid;
  res.set('Set-Cookie', createSessionCookie(uid));
  next();
}

/* ---------- auth API ---------- */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30, // per IP, on top of the per-account lock below. Note: on serverless
             // this resets whenever a fresh instance spins up — a best-effort
             // limit, not an ironclad one. The per-account lockout below is the
             // real backstop.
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
    const inserted = await pool.query(
      'INSERT INTO users (name, email, pass_hash, created_at) VALUES ($1, $2, $3, $4) RETURNING id',
      [name, email, passHash, now]
    );
    const userId = inserted.rows[0].id;

    await pool.query(
      'INSERT INTO user_data (user_id, data, updated_at) VALUES ($1, $2, $3)',
      [userId, JSON.stringify({ habits: [], goals: [] }), now]
    );

    res.set('Set-Cookie', createSessionCookie(userId));
    res.json({ ok: true, user: { id: userId, name, email } });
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

    await pool.query('UPDATE users SET failed_count = 0, lock_until = NULL WHERE id = $1', [user.id]);

    res.set('Set-Cookie', createSessionCookie(user.id));
    res.json({ ok: true, user: publicUser(user) });
  } catch (err) { next(err); }
});

app.post('/api/auth/logout', (req, res) => {
  res.set('Set-Cookie', clearSessionCookie());
  res.json({ ok: true });
});

/* ---------- per-user data API ---------- */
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

/* ---------- community API ---------- */
// Read is public — anyone can browse the board. Writing (posts/replies)
// requires a signed-in session, enforced server-side by requireAuthApi.
const communityWriteLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 30, // generous, just here to blunt spam bots
  standardHeaders: true,
  legacyHeaders: false,
});

function publicPost(row, replies) {
  return {
    id: row.id,
    author: row.author_name,
    title: row.title,
    body: row.body,
    createdAt: row.created_at,
    replies: replies.map((r) => ({
      id: r.id,
      author: r.author_name,
      body: r.body,
      createdAt: r.created_at,
    })),
  };
}

app.get('/api/community/posts', async (req, res, next) => {
  try {
    const { rows: posts } = await pool.query('SELECT * FROM community_posts ORDER BY created_at DESC');
    const out = [];
    for (const p of posts) {
      const { rows: replies } = await pool.query(
        'SELECT * FROM community_replies WHERE post_id = $1 ORDER BY created_at ASC',
        [p.id]
      );
      out.push(publicPost(p, replies));
    }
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

    const user = await getUserById(req.userId);
    const now = new Date().toISOString();
    const { rows } = await pool.query(
      'INSERT INTO community_posts (user_id, author_name, title, body, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [user.id, user.name, title, body, now]
    );
    res.json({ ok: true, post: publicPost(rows[0], []) });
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

    const user = await getUserById(req.userId);
    const now = new Date().toISOString();
    const { rows } = await pool.query(
      'INSERT INTO community_replies (post_id, user_id, author_name, body, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [postId, user.id, user.name, body, now]
    );
    res.json({ ok: true, reply: { id: rows[0].id, author: rows[0].author_name, body: rows[0].body, createdAt: rows[0].created_at } });
  } catch (err) { next(err); }
});

/* ---------- HTML pages ---------- */
// Every page gets window.__MOMENTUM_USER__ injected server-side (null if
// logged out) so the front-end nav/greeting can be synchronous — no flash
// of the wrong state, and nothing the client JS can forge.
async function sendPage(req, res, filename, { protect = false } = {}) {
  const filePath = path.join(PAGES_DIR, filename);
  if (!fs.existsSync(filePath)) return res.status(404).send('Not found');

  const uid = getUserIdFromRequest(req);

  if (protect && !uid) {
    return res.redirect('/login.html?next=' + encodeURIComponent(filename));
  }

  const user = uid ? await getUserById(uid) : null;
  const userJson = JSON.stringify(user ? publicUser(user) : null);

  let html = fs.readFileSync(filePath, 'utf8');
  html = html.replace('</head>', `  <script>window.__MOMENTUM_USER__ = ${userJson};</script>\n</head>`);

  if (uid && user) res.set('Set-Cookie', createSessionCookie(uid)); // sliding expiry
  if (protect) res.set('Cache-Control', 'no-store'); // never let a proxy/browser cache someone's dashboard
  res.type('html').send(html);
}

const PUBLIC_PAGES = ['about.html', 'blog.html', 'blog-post.html', 'community.html', 'contact.html', 'login.html', 'signup.html'];
PUBLIC_PAGES.forEach((name) => app.get('/' + name, (req, res, next) => sendPage(req, res, name).catch(next)));
app.get('/', (req, res, next) => sendPage(req, res, 'index.html').catch(next));
app.get('/index.html', (req, res, next) => sendPage(req, res, 'index.html').catch(next));
app.get('/app.html', (req, res, next) => sendPage(req, res, 'app.html', { protect: true }).catch(next));

app.use((req, res) => res.status(404).send('Not found'));

// Central error handler — keeps a bad query/bug from leaking a stack trace
// to the client, and shows up in `vercel logs` / the Vercel dashboard.
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ ok: false, error: 'Something went wrong on our end. Try again shortly.' });
});

// Vercel calls this function directly with (req, res) — no app.listen needed.
// The guard below just lets you also run `node api/index.js` locally if you
// ever want to, without Vercel-specific tooling.
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`Momentum running on http://localhost:${PORT}`));
}

module.exports = app;
