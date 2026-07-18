/* ============================================================
   MOMENTUM — nav.js
   Shared mobile-menu toggle + active-link highlighting for all
   public/marketing pages (index, about, blog, community, contact,
   login, signup).
   ============================================================ */

document.addEventListener('DOMContentLoaded', () => {
  // Highlight the current page in nav links (desktop + mobile)
  const path = (window.location.pathname.split('/').pop() || 'index.html').toLowerCase();
  document.querySelectorAll('.lp-nav-links a, .lp-nav-mobile a').forEach(a => {
    const href = (a.getAttribute('href') || '').toLowerCase();
    if (href === path || (path === '' && href === 'index.html')) {
      a.classList.add('active');
    }
  });

  // Mobile burger toggle
  const burger = document.getElementById('navBurger');
  const mobileMenu = document.getElementById('navMobile');
  if (burger && mobileMenu) {
    burger.addEventListener('click', () => {
      mobileMenu.classList.toggle('open');
      burger.textContent = mobileMenu.classList.contains('open') ? '✕' : '☰';
    });
  }
});
