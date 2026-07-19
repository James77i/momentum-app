/* ============================================================
   MOMENTUM — admin.js
   Drives admin-dashboard.html: overview stats, user moderation,
   post moderation, complaints queue, admin management, audit log.
   This page is server-side gated (only role:'admin' ever gets
   the HTML at all), so this script assumes it's already talking
   to an authenticated admin.
   ============================================================ */

function aEscapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function aFmtDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

async function aApi(url, options) {
  try {
    const res = await fetch(url, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...options });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403) {
      window.location.href = 'admin-login.html';
      return { ok: false, error: data.error || 'Not authorized.' };
    }
    if (!res.ok) return { ok: false, error: data.error || 'Something went wrong.' };
    return data;
  } catch (e) {
    return { ok: false, error: 'Could not reach the server.' };
  }
}

function showToast(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2600);
}

function showAdminTab(name, el) {
  document.querySelectorAll('.admin-section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.admin-side-tab').forEach(t => t.classList.remove('active'));
  document.getElementById('admin-' + name).classList.add('active');
  if (el) el.classList.add('active');
  if (name === 'users') loadUsers();
  if (name === 'posts') loadPosts();
  if (name === 'reports') loadReports();
  if (name === 'admins') loadAdmins();
  if (name === 'audit') loadAudit();
}

async function adminLogout() {
  await aApi('/api/auth/logout', { method: 'POST' });
  window.location.href = 'admin-login.html';
}

/* ---------- overview ---------- */
async function loadOverview() {
  const [meResult, statsResult] = await Promise.all([aApi('/api/admin/me'), aApi('/api/admin/stats')]);
  if (meResult.ok) document.getElementById('adminWhoami').textContent = `${meResult.user.name} · ${meResult.user.email}`;
  if (!statsResult.ok) return;
  const s = statsResult.stats;
  document.getElementById('statsGrid').innerHTML = `
    <div class="admin-stat-card"><div class="admin-stat-num">${s.userCount}</div><div class="admin-stat-label">Total users</div></div>
    <div class="admin-stat-card"><div class="admin-stat-num">${s.postCount}</div><div class="admin-stat-label">Community posts</div></div>
    <div class="admin-stat-card"><div class="admin-stat-num">${s.openReports}</div><div class="admin-stat-label">Open complaints</div></div>
    <div class="admin-stat-card"><div class="admin-stat-num">${s.adminCount}</div><div class="admin-stat-label">Platform admins</div></div>
  `;
  if (s.openReports > 0) {
    document.getElementById('reportsBadge').textContent = s.openReports;
  }
}

/* ---------- users ---------- */
async function loadUsers() {
  const q = document.getElementById('userSearch').value.trim();
  const result = await aApi('/api/admin/users' + (q ? `?q=${encodeURIComponent(q)}` : ''));
  const tbody = document.querySelector('#usersTable tbody');
  if (!result.ok) { tbody.innerHTML = `<tr><td colspan="5">${aEscapeHtml(result.error)}</td></tr>`; return; }
  if (!result.users.length) { tbody.innerHTML = `<tr><td colspan="5">No users found.</td></tr>`; return; }

  tbody.innerHTML = result.users.map(u => `
    <tr>
      <td><a href="profile.html?id=${u.id}" target="_blank">${aEscapeHtml(u.name)}</a>${u.role === 'admin' ? ' <span class="role-pill">admin</span>' : ''}</td>
      <td>${aEscapeHtml(u.email)}</td>
      <td><span class="status-pill ${u.status}">${u.status}</span></td>
      <td>${u.emailVerified ? 'Verified' : 'Unverified'}</td>
      <td class="admin-row-actions">
        ${u.status === 'suspended'
          ? `<button class="btn btn-ghost btn-sm" onclick="unsuspendUser(${u.id})">Unsuspend</button>`
          : `<button class="btn btn-ghost btn-sm" onclick="suspendUser(${u.id})">Suspend</button>`}
        <button class="btn btn-ghost btn-sm danger" onclick="deleteUser(${u.id}, '${aEscapeHtml(u.name).replace(/'/g, "\\'")}')">Delete</button>
      </td>
    </tr>
  `).join('');
}

async function suspendUser(id) {
  if (!confirm('Suspend this user? They\'ll be signed out and blocked from logging back in.')) return;
  const result = await aApi(`/api/admin/users/${id}/suspend`, { method: 'POST' });
  if (!result.ok) { showToast(result.error); return; }
  showToast('User suspended.');
  loadUsers();
}

async function unsuspendUser(id) {
  const result = await aApi(`/api/admin/users/${id}/unsuspend`, { method: 'POST' });
  if (!result.ok) { showToast(result.error); return; }
  showToast('User reinstated.');
  loadUsers();
}

async function deleteUser(id, name) {
  if (!confirm(`Permanently delete "${name}"? This removes their account, posts, and replies. This can't be undone.`)) return;
  const result = await aApi(`/api/admin/users/${id}`, { method: 'DELETE' });
  if (!result.ok) { showToast(result.error); return; }
  showToast('User deleted.');
  loadUsers();
}

/* ---------- posts ---------- */
async function loadPosts() {
  const result = await aApi('/api/community/posts');
  const wrap = document.getElementById('postsTableWrap');
  if (!result.ok) { wrap.innerHTML = `<div class="empty-state">${aEscapeHtml(result.error)}</div>`; return; }
  if (!result.posts.length) { wrap.innerHTML = `<div class="empty-state">No posts yet.</div>`; return; }

  wrap.innerHTML = `<table class="admin-table"><tbody>${result.posts.map(p => `
    <tr>
      <td>
        <div class="admin-post-title">${aEscapeHtml(p.title)}</div>
        <div class="admin-post-body">${aEscapeHtml(p.body.slice(0, 140))}${p.body.length > 140 ? '…' : ''}</div>
      </td>
      <td><a href="profile.html?id=${p.authorId}" target="_blank">${aEscapeHtml(p.author)}</a></td>
      <td>${aFmtDate(p.createdAt)}</td>
      <td class="admin-row-actions"><button class="btn btn-ghost btn-sm danger" onclick="deletePostAdmin(${p.id})">Remove</button></td>
    </tr>
  `).join('')}</tbody></table>`;
}

async function deletePostAdmin(id) {
  if (!confirm('Remove this post? This can\'t be undone.')) return;
  const result = await aApi(`/api/admin/posts/${id}`, { method: 'DELETE' });
  if (!result.ok) { showToast(result.error); return; }
  showToast('Post removed.');
  loadPosts();
}

/* ---------- reports / complaints ---------- */
async function loadReports() {
  const status = document.getElementById('reportStatusFilter').value;
  const result = await aApi(`/api/admin/reports?status=${status}`);
  const wrap = document.getElementById('reportsList');
  if (!result.ok) { wrap.innerHTML = `<div class="empty-state">${aEscapeHtml(result.error)}</div>`; return; }
  if (!result.reports.length) { wrap.innerHTML = `<div class="empty-state">No ${status} complaints.</div>`; return; }

  wrap.innerHTML = result.reports.map(r => `
    <div class="report-card">
      <div class="report-head">
        <span class="report-type">${r.targetType === 'post' ? '📝 Post' : '👤 User'} #${r.targetId}</span>
        <span class="report-meta">reported by ${aEscapeHtml(r.reporterName)} · ${aFmtDate(r.createdAt)}</span>
      </div>
      <div class="report-reason">${aEscapeHtml(r.reason)}</div>
      <div class="report-actions">
        ${r.targetType === 'user'
          ? `<a class="btn btn-ghost btn-sm" href="profile.html?id=${r.targetId}" target="_blank">View profile</a>`
          : ''}
        ${r.status === 'open' ? `
          <button class="btn btn-ghost btn-sm" onclick="resolveReport(${r.id}, 'dismissed')">Dismiss</button>
          <button class="btn btn-primary btn-sm" onclick="resolveReport(${r.id}, 'resolved')">Mark resolved</button>
        ` : `<span class="status-pill ${r.status}">${r.status}</span>`}
      </div>
    </div>
  `).join('');
}

async function resolveReport(id, status) {
  const result = await aApi(`/api/admin/reports/${id}/resolve`, { method: 'POST', body: JSON.stringify({ status }) });
  if (!result.ok) { showToast(result.error); return; }
  showToast(status === 'resolved' ? 'Marked resolved.' : 'Dismissed.');
  loadReports();
  loadOverview();
}

/* ---------- admins ---------- */
async function loadAdmins() {
  const result = await aApi('/api/admin/users?role=admin');
  const tbody = document.querySelector('#adminsTable tbody');
  if (!result.ok) { tbody.innerHTML = `<tr><td colspan="3">${aEscapeHtml(result.error)}</td></tr>`; return; }

  const meResult = await aApi('/api/admin/me');
  const myId = meResult.ok ? meResult.user.id : null;

  tbody.innerHTML = result.users.map(u => `
    <tr>
      <td>${aEscapeHtml(u.name)}${u.id === myId ? ' <span class="role-pill">you</span>' : ''}</td>
      <td>${aEscapeHtml(u.email)}</td>
      <td class="admin-row-actions">
        ${u.id === myId ? '' : `<button class="btn btn-ghost btn-sm danger" onclick="demoteAdmin(${u.id})">Remove admin access</button>`}
      </td>
    </tr>
  `).join('');
}

async function promoteByEmail() {
  const email = document.getElementById('promoteEmail').value.trim().toLowerCase();
  if (!email) return;
  const usersResult = await aApi(`/api/admin/users?q=${encodeURIComponent(email)}`);
  const match = usersResult.ok ? usersResult.users.find(u => u.email === email) : null;
  if (!match) { showToast('No user found with that email.'); return; }
  const result = await aApi(`/api/admin/users/${match.id}/promote`, { method: 'POST' });
  if (!result.ok) { showToast(result.error); return; }
  showToast(`${match.name} is now an admin.`);
  document.getElementById('promoteEmail').value = '';
  loadAdmins();
}

async function demoteAdmin(id) {
  if (!confirm('Remove admin access for this account?')) return;
  const result = await aApi(`/api/admin/users/${id}/demote`, { method: 'POST' });
  if (!result.ok) { showToast(result.error); return; }
  showToast('Admin access removed.');
  loadAdmins();
}

/* ---------- audit log ---------- */
async function loadAudit() {
  const result = await aApi('/api/admin/audit-log');
  const tbody = document.querySelector('#auditTable tbody');
  if (!result.ok) { tbody.innerHTML = `<tr><td colspan="3">${aEscapeHtml(result.error)}</td></tr>`; return; }
  if (!result.log.length) { tbody.innerHTML = `<tr><td colspan="3">No actions logged yet.</td></tr>`; return; }
  tbody.innerHTML = result.log.map(l => `
    <tr>
      <td>${aEscapeHtml(l.admin_name)}</td>
      <td>${aEscapeHtml(l.action.replace(/_/g, ' '))} — ${aEscapeHtml(l.target)}</td>
      <td>${aFmtDate(l.created_at)}</td>
    </tr>
  `).join('');
}

document.addEventListener('DOMContentLoaded', loadOverview);
document.getElementById('userSearch')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadUsers(); });
