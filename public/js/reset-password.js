/* ============================================================
   MOMENTUM — reset-password.js
   Two modes on one page: no ?token= shows the "enter your
   email" request form; a ?token= shows the "set new password"
   confirm form.
   ============================================================ */
async function rpApiPost(url, body) {
  try {
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || 'Something went wrong. Try again.' };
    return data;
  } catch (e) {
    return { ok: false, error: 'Could not reach the server. Check your connection and try again.' };
  }
}

const rpParams = new URLSearchParams(window.location.search);
const rpToken = rpParams.get('token');

document.addEventListener('DOMContentLoaded', () => {
  if (rpToken) {
    document.getElementById('requestPanel').style.display = 'none';
    document.getElementById('confirmPanel').style.display = 'block';
    document.getElementById('confirmForm').addEventListener('submit', handleConfirm);
  } else {
    document.getElementById('requestForm').addEventListener('submit', handleRequest);
  }
});

async function handleRequest(e) {
  e.preventDefault();
  const btn = e.target.querySelector('button[type="submit"]');
  const alertBox = document.getElementById('requestAlert');
  alertBox.classList.remove('show');
  const email = document.getElementById('requestEmail').value;

  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
  const result = await rpApiPost('/api/auth/forgot-password', { email });
  if (btn) { btn.disabled = false; btn.textContent = 'Send reset link'; }

  alertBox.textContent = result.ok ? (result.message || 'Check your email for a reset link.') : result.error;
  alertBox.classList.add('show', result.ok ? 'success' : 'error');
  if (result.ok) e.target.reset();
}

async function handleConfirm(e) {
  e.preventDefault();
  const btn = e.target.querySelector('button[type="submit"]');
  const alertBox = document.getElementById('confirmAlert');
  alertBox.classList.remove('show');
  const password = document.getElementById('newPassword').value;

  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  const result = await rpApiPost('/api/auth/reset-password', { token: rpToken, password });
  if (btn) { btn.disabled = false; btn.textContent = 'Set new password'; }

  if (!result.ok) {
    alertBox.textContent = result.error;
    alertBox.classList.add('show', 'error');
    return;
  }
  alertBox.textContent = 'Password updated — redirecting to log in…';
  alertBox.classList.add('show', 'success');
  setTimeout(() => { window.location.href = 'login.html'; }, 1500);
}
