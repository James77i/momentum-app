/* ============================================================
   MOMENTUM — admin-login.js
   ============================================================ */
document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('adminLoginForm');
  if (form) form.addEventListener('submit', handleAdminLogin);
});

async function handleAdminLogin(e) {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  const alertBox = document.getElementById('adminLoginAlert');
  alertBox.classList.remove('show');

  const email = document.getElementById('adminEmail').value;
  const password = document.getElementById('adminPassword').value;

  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Checking…'; }
  let result;
  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ email, password }),
    });
    result = await res.json().catch(() => ({}));
    if (!res.ok) result = { ok: false, error: result.error || 'Something went wrong.' };
  } catch (err) {
    result = { ok: false, error: 'Could not reach the server.' };
  }
  if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Sign in'; }

  if (!result.ok) {
    alertBox.textContent = result.error;
    alertBox.classList.add('show');
    return;
  }
  window.location.href = 'admin-dashboard.html';
}
