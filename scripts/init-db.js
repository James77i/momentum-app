/* ============================================================
   scripts/init-db.js — run this ONCE to set up your database.
   ------------------------------------------------------------
   Creates the tables (if they don't already exist) and seeds two
   starter community posts (only if the board is empty).

   This deliberately does NOT run automatically on every request
   (like the old db.js did) — on serverless, many requests can hit
   different fresh instances at once, and having every one of them
   race to "CREATE TABLE IF NOT EXISTS" / check-then-seed is how
   you get duplicate seed rows or wasted round-trips. Run it once,
   from your own machine, instead.

   Usage (from the project root):
     npm install
     cp .env.example .env      # then fill in DATABASE_URL
     npm run init-db
   ============================================================ */
require('dotenv').config();
const pool = require('../lib/db');

async function main() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id            SERIAL PRIMARY KEY,
      name          TEXT NOT NULL,
      email         TEXT NOT NULL UNIQUE,
      pass_hash     TEXT NOT NULL,
      failed_count  INTEGER NOT NULL DEFAULT 0,
      lock_until    BIGINT,
      created_at    TEXT NOT NULL
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_data (
      user_id     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      data        TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );
  `);

  // Community board: shared across every visitor (not per-browser storage).
  // author_name is a denormalized snapshot taken at post time, so posts still
  // read correctly even if a user later changes their display name, and so
  // seed/system posts don't need a real user row.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS community_posts (
      id            SERIAL PRIMARY KEY,
      user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
      author_name   TEXT NOT NULL,
      title         TEXT NOT NULL,
      body          TEXT NOT NULL,
      created_at    TEXT NOT NULL
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS community_replies (
      id            SERIAL PRIMARY KEY,
      post_id       INTEGER NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
      user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
      author_name   TEXT NOT NULL,
      body          TEXT NOT NULL,
      created_at    TEXT NOT NULL
    );
  `);

  console.log('Tables ready.');

  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM community_posts');
  if (rows[0].n === 0) {
    const now = Date.now();
    const isoAgo = (ms) => new Date(now - ms).toISOString();

    const p1 = await pool.query(
      'INSERT INTO community_posts (user_id, author_name, title, body, created_at) VALUES (NULL, $1, $2, $3, $4) RETURNING id',
      ['Amara O.', 'What kept your streak alive during a rough week?',
        "Had one of those weeks where everything felt like it was working against my routine. Curious what's helped other people push through without breaking the chain entirely.",
        isoAgo(86400000 * 2)]
    );
    await pool.query(
      'INSERT INTO community_replies (post_id, user_id, author_name, body, created_at) VALUES ($1, NULL, $2, $3, $4)',
      [p1.rows[0].id, 'Femi A.', 'I lower the bar instead of skipping — a 2 minute version of the habit still counts.', isoAgo(86400000 * 1.5)]
    );

    await pool.query(
      'INSERT INTO community_posts (user_id, author_name, title, body, created_at) VALUES (NULL, $1, $2, $3, $4)',
      ['Chidi K.', 'Milestones vs. progress sliders on goals — which do you use?',
        "The Goals tab lets you either add milestones or just drag a progress bar. I've been using milestones for anything with clear steps and the slider for vaguer goals like 'get better at public speaking.' Anyone doing it differently?",
        isoAgo(86400000 * 5)]
    );

    console.log('Seeded starter community posts.');
  } else {
    console.log('Community board already has posts — skipped seeding.');
  }

  await pool.end();
}

main().catch((err) => {
  console.error('init-db failed:', err);
  process.exit(1);
});
