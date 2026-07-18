/* ============================================================
   MOMENTUM — contact.js
   Demo-only contact form handler (doesn't actually send anywhere —
   there's no backend in this build). Swap this for a real submit
   to an email API or form service when you add one.
   ============================================================ */
document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('contactForm');
  if (!form) return;
  form.addEventListener('submit', e => {
    e.preventDefault();
    alert("Thanks — this demo form doesn't actually send yet. Please use the email link above for now.");
    form.reset();
  });
});
