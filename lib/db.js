/* ============================================================
   lib/db.js — Postgres connection pool (Neon).
   ------------------------------------------------------------
   Vercel functions are serverless: nothing written to local disk
   survives between requests, so the old SQLite-file approach is
   gone. This talks to a real hosted Postgres database instead —
   Neon's free tier, no card required, works well with serverless
   because of its built-in connection pooler.

   Set DATABASE_URL in Vercel's Project Settings -> Environment
   Variables to Neon's *pooled* connection string (the one with
   "-pooler" in the hostname). Locally, put the same value in a
   .env file for `vercel dev` / scripts/init-db.js to pick up.
   ============================================================ */
const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  throw new Error(
    'DATABASE_URL is not set. Add it in Vercel Project Settings > Environment Variables ' +
    '(and in a local .env file for `vercel dev`). Use your Neon POOLED connection string.'
  );
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }, // Neon requires SSL; this matches Neon's own connection examples
  max: 5, // keep this low — each serverless invocation gets its own small pool
});

module.exports = pool;
