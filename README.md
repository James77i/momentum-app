# Momentum — deploying entirely on Vercel

This is your app restructured so **both the frontend and backend run on
Vercel** — no second host needed. Here's what changed and why, then the
step-by-step to get it live.

## What changed and why

Vercel's backend isn't a server that stays running — it's serverless
functions that spin up per-request and don't keep any files on disk between
requests. The old server.js relied on two things that don't survive that:

1. **SQLite file on disk** → replaced with a real hosted **Postgres
   database (Neon, free, no card)**. Same tables, same data, just not a
   local file anymore.
2. **Session files on disk** (`session-file-store`) → replaced with a
   **signed JWT cookie**. The browser still can't read or forge it (still
   httpOnly), it's just verified fresh on each request instead of looked up
   in a file.

Everything else — bcrypt password hashing, rate limiting, the lockout
logic, the API routes, the HTML injection for `window.__MOMENTUM_USER__`
— works the same as before.

### New folder layout

```
public/     → css, js, icons, manifest, service-worker. Served directly
              by Vercel's CDN, doesn't touch your backend code at all.
pages/      → your HTML files (index.html, app.html, etc). Rendered by
              the backend so it can inject who's logged in.
api/index.js → the whole backend (Express), running as one function.
lib/        → the Postgres connection and the cookie/session helpers.
scripts/init-db.js → run once to create your tables.
vercel.json → tells Vercel to send everything through api/index.js,
              except real static files in public/ which it serves directly.
```

## Step 1 — Create your free Neon database

1. Go to https://neon.tech and sign up (no card needed for the free tier).
2. Create a new project — any name, any region close to you.
3. On the project dashboard, find the **connection string**. Make sure
   you copy the **pooled** one — the hostname will have `-pooler` in it,
   e.g. `ep-cool-mountain-12345-pooler.eu-central-1.aws.neon.tech`. This
   matters: Vercel functions can open a lot of connections at once, and
   the pooled endpoint is built to handle that.
4. Keep that connection string handy — you'll need it twice.

## Step 2 — Set up the project locally (Git Bash)

```bash
cd /path/to/Momentum-PWA-fixed
npm install
cp .env.example .env
```

Open `.env` and fill in two values:

```
DATABASE_URL=postgresql://your-neon-pooled-connection-string
SESSION_SECRET=
```

Generate the secret:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Paste the output after `SESSION_SECRET=`.

## Step 3 — Create your tables

This runs once and sets up the database:

```bash
npm run init-db
```

You should see `Tables ready.` and `Seeded starter community posts.`

## Step 4 — Push to GitHub

```bash
git init
git add .
git commit -m "Restructure for Vercel deployment"
git branch -M main
git remote add origin https://github.com/James77i/Songs-of-psalm-global-choir.git
```

Wait — check this is the right repo. If Momentum should be its **own**
GitHub repo (separate from Songs of Psalm), create a new empty repo on
GitHub first, then:

```bash
git remote add origin https://github.com/James77i/YOUR-NEW-REPO-NAME.git
git push -u origin main
```

## Step 5 — Deploy on Vercel

1. Go to https://vercel.com and sign up/log in with your GitHub account
   (also card-free for hobby projects).
2. Click **Add New → Project**, and import the GitHub repo you just
   pushed.
3. Vercel will auto-detect it as a Node project. You don't need to change
   the build settings — there's nothing to build, it just deploys as-is.
4. Before clicking Deploy, expand **Environment Variables** and add:
   - `DATABASE_URL` → your Neon pooled connection string
   - `SESSION_SECRET` → the same value you generated in Step 2
5. Click **Deploy**.

That's it — Vercel gives you a live URL (something like
`momentum.vercel.app`) serving both your frontend and backend.

## Testing it

- Visit the URL, sign up for an account, log in, add a habit — refresh
  the page and it should still be there (it's now saved in Postgres, not
  your browser).
- Log out, and `/app.html` should redirect you to the login page instead
  of showing your dashboard.
- Check the Community tab — you should see the two seeded posts.

## If something breaks

- **500 errors on every page**: almost always a missing/wrong
  `DATABASE_URL` or `SESSION_SECRET` in Vercel's environment variables —
  double check them in Project Settings → Environment Variables, and
  redeploy after changing them (env var changes don't apply
  retroactively to old deployments).
- **"relation does not exist" errors**: you deployed before running
  `npm run init-db`, or ran it against a different database than the one
  in your Vercel env vars. Re-run `npm run init-db` with the same
  `DATABASE_URL` Vercel is using.
- **Login works but doesn't "stick"**: check the `SESSION_SECRET` in
  Vercel matches what you used locally, and that you're testing over
  `https://` (Vercel gives you this automatically) — cookies marked
  `secure` won't be sent over plain `http://`.

## What's still worth knowing

- The per-IP rate limiting (`express-rate-limit`) resets whenever a fresh
  serverless instance spins up — it's a best-effort speed bump, not a
  hard guarantee. The actual security backstop is the per-account
  lockout after 5 failed logins, which lives in Postgres and doesn't
  reset.
- No email verification or password reset flow exists yet — same gap as
  before, just flagging it again since it matters more with real users.
