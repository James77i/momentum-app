/* ============================================================
   MOMENTUM — login.js
   Handles the login form on login.html.
   ============================================================ */
const params = new URLSearchParams(window.location.search);
const next = params.get('next') || 'app.html';

document.addEventListener('DOMContentLoaded', () => {
  const signupLink = document.getElementById('signupLink');
  if (signupLink) signupLink.href = 'signup.html?next=' + encodeURIComponent(next);

  if (isLoggedIn()) {
    window.location.href = next;
    return;
  }

  const form = document.getElementById('loginForm');
  if (form) form.addEventListener('submit', handleLogin);
});

async function handleLogin(e) {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  const alertBox = document.getElementById('loginAlert');
  alertBox.classList.remove('show');

  const email = document.getElementById('loginEmail').value;
  const password = document.getElementById('loginPassword').value;

  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Checking…'; }
  const result = await logIn(email, password);
  if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Log in'; }

  if (!result.ok) {
    alertBox.textContent = result.error;
    alertBox.classList.add('show');
    return false;
  }
  window.location.href = next;
  return false;
}
