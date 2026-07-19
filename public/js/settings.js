/* ============================================================
   MOMENTUM — settings.js
   Handles the Settings tab on app.html: editing the public
   profile (name/bio), changing password, and the "verify your
   email" banner + resend action.
   ============================================================ */

function settingsEscapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function settingsApi(url, options) {
  try {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || 'Something went wrong. Try again.' };
    return data;
  } catch (e) {
    return { ok: false, error: 'Could not reach the server. Check your connection and try again.' };
  }
}

function renderVerifyBanner(user) {
  const el = document.getElementById('verifyBanner');
  if (!el) return;
  if (user.emailVerified) {
    el.innerHTML = `<div class="verify-banner verified">✓ Email verified</div>`;
    return;
  }
  el.innerHTML = `
    <div class="verify-banner unverified">
      <span>Your email isn't verified yet — check your inbox, or</span>
      <button class="btn btn-ghost btn-sm" onclick="resendVerification()" id="resendBtn">resend the link</button>
    </div>`;
}

async function resendVerification() {
  const btn = document.getElementById('resendBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
  const result = await settingsApi('/api/auth/resend-verification', { method: 'POST' });
  if (btn) { btn.disabled = false; btn.textContent = 'resend the link'; }
  if (result.ok) {
    const el = document.getElementById('verifyBanner');
    if (el) el.innerHTML = `<div class="verify-banner verified">✓ Verification email sent — check your inbox.</div>`;
  }
}

async function saveProfileSettings() {
  const name = document.getElementById('settingsName').value.trim();
  const bio = document.getElementById('settingsBio').value.trim();
  const btn = document.getElementById('saveProfileBtn');
  const alertBox = document.getElementById('profileAlert');
  alertBox.textContent = '';
  alertBox.className = 'settings-alert';

  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  const result = await settingsApi('/api/users/me', { method: 'PUT', body: JSON.stringify({ name, bio }) });
  if (btn) { btn.disabled = false; btn.textContent = 'Save profile'; }

  if (!result.ok) {
    alertBox.textContent = result.error;
    alertBox.classList.add('show', 'error');
    return;
  }
  window.__MOMENTUM_USER__ = result.user;
  alertBox.textContent = 'Saved.';
  alertBox.classList.add('show', 'success');
  refreshAuthNav();
}

async function changePassword() {
  const currentPassword = document.getElementById('currentPassword').value;
  const newPassword = document.getElementById('newPassword').value;
  const btn = document.getElementById('changePasswordBtn');
  const alertBox = document.getElementById('passwordAlert');
  alertBox.textContent = '';
  alertBox.className = 'settings-alert';

  if (btn) { btn.disabled = true; btn.textContent = 'Updating…'; }
  const result = await settingsApi('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) });
  if (btn) { btn.disabled = false; btn.textContent = 'Update password'; }

  if (!result.ok) {
    alertBox.textContent = result.error;
    alertBox.classList.add('show', 'error');
    return;
  }
  document.getElementById('currentPassword').value = '';
  document.getElementById('newPassword').value = '';
  alertBox.textContent = 'Password updated.';
  alertBox.classList.add('show', 'success');
}

document.addEventListener('DOMContentLoaded', () => {
  const user = getCurrentUser();
  if (!user) return;
  document.getElementById('settingsName').value = user.name;
  document.getElementById('settingsBio').value = user.bio || '';
  renderVerifyBanner(user);
  const profileLink = document.getElementById('myProfileTab');
  if (profileLink) profileLink.href = 'profile.html?id=' + user.id;
});
