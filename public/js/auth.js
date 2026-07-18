/* ============================================================
   MOMENTUM — auth.js
   ------------------------------------------------------------
   Talks to a real backend now (see /server). Password hashing
   (bcrypt) and session issuance happen server-side; this file
   just calls the API and reflects the result.

   Identity for the current page comes from window.__MOMENTUM_USER__,
   which the server injects into every HTML response based on the
   httpOnly session cookie — this file never reads or writes that
   cookie directly, and can't be tricked into trusting a forged one,
   because the cookie itself isn't reachable from JS.
   ============================================================ */

function authEscapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------- identity (synchronous — comes from the server-rendered page) ---------- */
function getCurrentUser() {
  return window.__MOMENTUM_USER__ || null;
}
function isLoggedIn() { return !!getCurrentUser(); }

/**
 * Call at the top of any page that requires login.
 * app.html is already protected server-side (the server won't send the
 * page at all without a valid session), so this is a defense-in-depth
 * check for that page's own script, not the actual security boundary.
 */
function requireAuth() {
  const user = getCurrentUser();
  if (!user) {
    const here = window.location.pathname.split('/').pop() || 'app.html';
    window.location.href = 'login.html?next=' + encodeURIComponent(here);
    return null;
  }
  return user;
}

/* ---------- signup / login / logout — real API calls ---------- */
async function apiPost(url, body) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || 'Something went wrong. Try again.' };
    return data;
  } catch (e) {
    return { ok: false, error: 'Could not reach the server. Check your connection and try again.' };
  }
}

async function signUp(name, email, password) {
  return apiPost('/api/auth/signup', { name, email, password });
}

async function logIn(email, password) {
  return apiPost('/api/auth/login', { email, password });
}

async function logOut() {
  await apiPost('/api/auth/logout');
  window.location.href = 'index.html';
}

/**
 * Populates every element with [data-auth-area] with the right
 * logged-in / logged-out controls. Call on every public page.
 */
function refreshAuthNav() {
  const user = getCurrentUser();
  document.querySelectorAll('[data-auth-area]').forEach(area => {
    if (user) {
      area.innerHTML = `
        <span class="nav-user">Hi, ${authEscapeHtml(user.name.split(' ')[0])}</span>
        <a class="btn btn-ghost btn-sm" href="app.html">Dashboard</a>
        <button class="btn btn-ghost btn-sm" onclick="logOut()" type="button">Log out</button>`;
    } else {
      area.innerHTML = `
        <a class="btn btn-ghost btn-sm" href="login.html">Log in</a>
        <a class="lp-nav-cta" href="signup.html">Sign up free</a>`;
    }
  });
}

document.addEventListener('DOMContentLoaded', refreshAuthNav);

// Register service worker for offline / installable app support.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('service-worker.js').catch(() => {});
  });
}
