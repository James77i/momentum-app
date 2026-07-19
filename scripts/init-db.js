/* ============================================================
   scripts/init-db.js — run this ONCE (and again after pulling
   schema changes) to set up / migrate your database.
   ------------------------------------------------------------
   Usage (from the project root):
     npm install
     cp .env.example .env      # then fill in DATABASE_URL etc.
     npm run init-db

   Optional: set ADMIN_EMAIL + ADMIN_PASSWORD in .env before running
   to bootstrap the very first platform admin account (idempotent —
   safe to leave set on every run; it only acts if that email
   doesn't already exist as an admin).
   ============================================================ */
require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../lib/db');

async function main() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id                    SERIAL PRIMARY KEY,
      name                  TEXT NOT NULL,
      email                 TEXT NOT NULL UNIQUE,
      pass_hash             TEXT NOT NULL,
      failed_count          INTEGER NOT NULL DEFAULT 0,
      lock_until            BIGINT,
      created_at            TEXT NOT NULL,
      role                  TEXT NOT NULL DEFAULT 'user',
      status                TEXT NOT NULL DEFAULT 'active',
      bio                   TEXT NOT NULL DEFAULT '',
      avatar_color          TEXT NOT NULL DEFAULT '#40039d',
      email_verified         BOOLEAN NOT NULL DEFAULT false,
      verify_token          TEXT,
      verify_token_expires  BIGINT,
      reset_token           TEXT,
      reset_token_expires   BIGINT
    );
  `);

  // Migration-safe: adds columns if this is an existing DB from before
  // profiles/roles/verification existed.
  const alters = [
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user'`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_color TEXT NOT NULL DEFAULT '#40039d'`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT false`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS verify_token TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS verify_token_expires BIGINT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_expires BIGINT`,
  ];
  for (const sql of alters) await pool.query(sql);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_data (
      user_id     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      data        TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );
  `);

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

  // Social graph
  await pool.query(`
    CREATE TABLE IF NOT EXISTS follows (
      follower_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      followee_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at    TEXT NOT NULL,
      PRIMARY KEY (follower_id, followee_id)
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS post_likes (
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id     INTEGER NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
      created_at  TEXT NOT NULL,
      PRIMARY KEY (user_id, post_id)
    );
  `);

  // Moderation / trust & safety
  await pool.query(`
    CREATE TABLE IF NOT EXISTS reports (
      id            SERIAL PRIMARY KEY,
      reporter_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
      target_type   TEXT NOT NULL,      -- 'post' | 'user'
      target_id     INTEGER NOT NULL,
      reason        TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'open',  -- 'open' | 'resolved' | 'dismissed'
      created_at    TEXT NOT NULL,
      resolved_at   TEXT,
      resolved_by   INTEGER REFERENCES users(id) ON DELETE SET NULL
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_audit_log (
      id            SERIAL PRIMARY KEY,
      admin_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
      admin_name    TEXT NOT NULL,
      action        TEXT NOT NULL,
      target        TEXT NOT NULL,
      created_at    TEXT NOT NULL
    );
  `);

  console.log('Tables ready.');

  // Bootstrap the first admin from env vars, if provided and not already present.
  const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || '';
  if (adminEmail && adminPassword) {
    const { rows } = await pool.query('SELECT id, role FROM users WHERE email = $1', [adminEmail]);
    if (!rows[0]) {
      const passHash = await bcrypt.hash(adminPassword, 12);
      await pool.query(
        `INSERT INTO users (name, email, pass_hash, created_at, role, email_verified)
         VALUES ($1, $2, $3, $4, 'admin', true)`,
        ['Platform Admin', adminEmail, passHash, new Date().toISOString()]
      );
      console.log(`Bootstrapped admin account: ${adminEmail}`);
    } else if (rows[0].role !== 'admin') {
      await pool.query(`UPDATE users SET role = 'admin', email_verified = true WHERE id = $1`, [rows[0].id]);
      console.log(`Promoted existing account to admin: ${adminEmail}`);
    } else {
      console.log('Admin account already exists — skipped.');
    }
  } else {
    console.log('No ADMIN_EMAIL/ADMIN_PASSWORD set — skipped admin bootstrap. Set them in .env and re-run to create one.');
  }

  await pool.end();
}

main().catch((err) => {
  console.error('init-db failed:', err);
  process.exit(1);
});
