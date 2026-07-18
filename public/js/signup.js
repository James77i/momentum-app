/* ============================================================
   MOMENTUM — signup.js
   Handles the signup form on signup.html.
   ============================================================ */
const signupParams = new URLSearchParams(window.location.search);
const signupNext = signupParams.get('next') || 'app.html';

document.addEventListener('DOMContentLoaded', () => {
  const loginLink = document.getElementById('loginLink');
  if (loginLink) loginLink.href = 'login.html?next=' + encodeURIComponent(signupNext);

  if (isLoggedIn()) {
    window.location.href = signupNext;
    return;
  }

  const form = document.getElementById('signupForm');
  if (form) form.addEventListener('submit', handleSignup);
});

async function handleSignup(e) {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  const alertBox = document.getElementById('signupAlert');
  alertBox.classList.remove('show');

  const name = document.getElementById('signupName').value;
  const email = document.getElementById('signupEmail').value;
  const password = document.getElementById('signupPassword').value;

  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Creating account…'; }
  const result = await signUp(name, email, password);
  if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Create account'; }

  if (!result.ok) {
    alertBox.textContent = result.error;
    alertBox.classList.add('show');
    return false;
  }
  window.location.href = signupNext;
  return false;
}
