/* ============================================================
   MOMENTUM — profile.js
   Renders a user's public profile (their own, or anyone else's)
   at profile.html?id=123 — bio, follower/following counts, a
   follow button, and their community posts with like/delete.
   ============================================================ */

function pEscapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function pInitials(name) {
  return (name || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
}

function pFmtRelative(iso) {
  const d = new Date(iso);
  const diffMs = Date.now() - d.getTime();
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

async function pApi(url, options) {
  try {
    const res = await fetch(url, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...options });
    const data = await res.json().catch(() => ({}));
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

let profileId = null;
let profileData = null;

function joinDateLabel(iso) {
  const d = new Date(iso);
  return `Joined ${d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}`;
}

function renderProfileHeader(profile) {
  const viewer = getCurrentUser();
  return `
    <div class="profile-header">
      <div class="profile-avatar" style="background:${profile.avatarColor}">${pInitials(profile.name)}</div>
      <div class="profile-header-info">
        <h1>${pEscapeHtml(profile.name)}</h1>
        <div class="profile-joined">${joinDateLabel(profile.createdAt)}</div>
        ${profile.bio ? `<div class="profile-bio">${pEscapeHtml(profile.bio)}</div>` : `<div class="profile-bio muted">No bio yet.</div>`}
        <div class="profile-stats">
          <div><strong>${profile.postCount}</strong> posts</div>
          <div><strong>${profile.followerCount}</strong> followers</div>
          <div><strong>${profile.followingCount}</strong> following</div>
        </div>
      </div>
      <div class="profile-header-actions">
        ${profile.isSelf
          ? `<a class="btn btn-ghost" href="app.html">Edit in Settings</a>`
          : viewer
            ? `<button class="btn ${profile.isFollowing ? 'btn-ghost' : 'btn-primary'}" id="followBtn" onclick="toggleFollow()">${profile.isFollowing ? 'Following' : '+ Follow'}</button>
               <button class="btn btn-ghost btn-sm" onclick="reportUser()">Report</button>`
            : `<a class="btn btn-primary" href="login.html?next=${encodeURIComponent('profile.html?id=' + profile.id)}">Log in to follow</a>`}
      </div>
    </div>`;
}

function renderPost(p) {
  const viewer = getCurrentUser();
  return `
    <div class="post-card" data-post-id="${p.id}">
      <div class="post-head">
        <div class="post-author-row">
          <div class="post-avatar">${pInitials(p.author)}</div>
          <div>
            <div class="post-title">${pEscapeHtml(p.title)}</div>
            <div class="post-meta">${pFmtRelative(p.createdAt)}</div>
          </div>
        </div>
        ${p.canDelete ? `<button class="btn btn-ghost btn-sm" onclick="deletePost(${p.id})">Delete</button>` : ''}
      </div>
      <div class="post-body">${pEscapeHtml(p.body)}</div>
      <div class="post-actions-row">
        <button class="like-btn ${p.likedByMe ? 'liked' : ''}" onclick="toggleLike(${p.id}, this)">
          <span class="like-icon">${p.likedByMe ? '♥' : '♡'}</span> <span class="like-count">${p.likeCount}</span>
        </button>
        <a class="btn btn-ghost btn-sm" href="community.html">View in Community →</a>
      </div>
    </div>`;
}

function renderPosts(posts) {
  const root = document.getElementById('postsRoot');
  if (!root) return;
  if (!posts.length) {
    root.innerHTML = `<div class="empty-state"><span class="e-icon">💬</span>No posts yet.</div>`;
    return;
  }
  root.innerHTML = posts.map(renderPost).join('');
}

async function toggleFollow() {
  const btn = document.getElementById('followBtn');
  if (!btn) return;
  btn.disabled = true;
  const following = btn.textContent.trim() === 'Following';
  const result = await pApi(`/api/users/${profileId}/follow`, { method: following ? 'DELETE' : 'POST' });
  btn.disabled = false;
  if (!result.ok) { showToast(result.error); return; }
  btn.textContent = following ? '+ Follow' : 'Following';
  btn.className = 'btn ' + (following ? 'btn-primary' : 'btn-ghost');
  const followerEl = document.querySelector('.profile-stats div strong');
  loadProfile(); // refresh counts
}

async function toggleLike(postId, btn) {
  const user = getCurrentUser();
  if (!user) { window.location.href = 'login.html?next=' + encodeURIComponent('profile.html?id=' + profileId); return; }
  const liked = btn.classList.contains('liked');
  const result = await pApi(`/api/community/posts/${postId}/like`, { method: liked ? 'DELETE' : 'POST' });
  if (!result.ok) { showToast(result.error); return; }
  btn.classList.toggle('liked', !liked);
  btn.querySelector('.like-icon').textContent = liked ? '♡' : '♥';
  btn.querySelector('.like-count').textContent = result.likeCount;
}

async function deletePost(postId) {
  if (!confirm('Delete this post? This can\'t be undone.')) return;
  const result = await pApi(`/api/community/posts/${postId}`, { method: 'DELETE' });
  if (!result.ok) { showToast(result.error); return; }
  document.querySelector(`[data-post-id="${postId}"]`)?.remove();
  showToast('Post deleted.');
}

async function reportUser() {
  const reason = prompt('What\'s wrong with this profile? A short reason helps our team review it.');
  if (!reason || !reason.trim()) return;
  const result = await pApi('/api/reports', {
    method: 'POST',
    body: JSON.stringify({ targetType: 'user', targetId: profileId, reason: reason.trim() }),
  });
  showToast(result.ok ? (result.message || 'Report sent.') : result.error);
}

async function loadProfile() {
  const [profileResult, postsResult] = await Promise.all([
    pApi(`/api/users/${profileId}`),
    pApi(`/api/users/${profileId}/posts`),
  ]);

  const root = document.getElementById('profileRoot');
  if (!profileResult.ok) {
    root.innerHTML = `<div class="empty-state"><span class="e-icon">⚠️</span>${pEscapeHtml(profileResult.error)}</div>`;
    return;
  }
  profileData = profileResult.profile;
  document.title = `${profileData.name} — Momentum`;

  root.className = '';
  root.innerHTML = `
    ${renderProfileHeader(profileData)}
    <div class="profile-posts-header"><h2>Posts</h2></div>
    <div id="postsRoot"></div>
  `;
  renderPosts(postsResult.ok ? postsResult.posts : []);
}

document.addEventListener('DOMContentLoaded', () => {
  const params = new URLSearchParams(window.location.search);
  const id = Number(params.get('id'));
  if (!Number.isInteger(id)) {
    document.getElementById('profileRoot').innerHTML = `<div class="empty-state"><span class="e-icon">⚠️</span>No profile specified.</div>`;
    return;
  }
  profileId = id;
  loadProfile();
});
