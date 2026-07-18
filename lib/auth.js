/* ============================================================
   lib/auth.js — stateless, signed session cookies.
   ------------------------------------------------------------
   The old server kept sessions as files on disk (session-file-store).
   Serverless functions don't have a persistent disk, and every
   request can land on a different instance, so that approach can't
   work here. This swaps it for a signed JWT stored in the same
   kind of httpOnly cookie — the browser still can't read or forge
   it, but now "the session" is just the cookie itself, verified
   fresh on every request. No server-side session store needed.
   ============================================================ */
const jwt = require('jsonwebtoken');
const cookie = require('cookie');

const COOKIE_NAME = 'momentum.sid';
const SESSION_LIFETIME_SECONDS = 12 * 60 * 60; // 12h, matches the old value

function getSecret() {
  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    throw new Error(
      'SESSION_SECRET is not set. Add it in Vercel Project Settings > Environment Variables. ' +
      'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
    );
  }
  return secret;
}

function createSessionCookie(userId) {
  const token = jwt.sign({ uid: userId }, getSecret(), { expiresIn: SESSION_LIFETIME_SECONDS });
  return cookie.serialize(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_LIFETIME_SECONDS,
    path: '/',
  });
}

function clearSessionCookie() {
  return cookie.serialize(COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 0,
    path: '/',
  });
}

// Returns the signed-in user's id, or null if there's no valid session cookie.
function getUserIdFromRequest(req) {
  const header = req.headers.cookie;
  if (!header) return null;
  const cookies = cookie.parse(header);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;
  try {
    const payload = jwt.verify(token, getSecret());
    return payload.uid;
  } catch {
    return null; // missing, expired, or tampered with
  }
}

module.exports = { createSessionCookie, clearSessionCookie, getUserIdFromRequest, COOKIE_NAME };
