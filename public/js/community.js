/* ============================================================
   MOMENTUM — community.js
   The board is public to read, backed by a real shared database
   (see /server/server.js — /api/community/*). Every visitor sees
   the same posts now, not a per-browser copy. Creating a post or
   replying still requires a signed-in account, enforced server-side.
   ============================================================ */

let communityPosts = [];
let communitySearchTerm = '';

function fmtRelative(iso) {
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

function initials(name) {
  return (name || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase();
}

function communityEscapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function communityApi(url, options) {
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

function matchesSearch(post, term) {
  if (!term) return true;
  const haystack = [
    post.title, post.body, post.author,
    ...(post.replies || []).map(r => `${r.author} ${r.body}`)
  ].join(' ').toLowerCase();
  return haystack.includes(term);
}

function renderToolbar() {
  const user = getCurrentUser();
  const toolbar = document.getElementById('communityToolbar');
  if (!toolbar) return;

  toolbar.innerHTML = `
    <div class="community-search">
      <span class="community-search-icon" aria-hidden="true">🔍</span>
      <input
        type="search"
        id="communitySearchInput"
        placeholder="Search discussions..."
        value="${communityEscapeHtml(communitySearchTerm)}"
        aria-label="Search community discussions"
      >
    </div>
    ${user
      ? `<button class="btn btn-primary" onclick="toggleComposer()">+ New post</button>`
      : `<a class="btn btn-primary" href="signup.html?next=community.html">+ New post</a>`}
  `;

  const input = document.getElementById('communitySearchInput');
  if (input) {
    input.addEventListener('input', (e) => {
      communitySearchTerm = e.target.value.trim().toLowerCase();
      renderPostsList();
    });
  }
}

function renderComposer() {
  const user = getCurrentUser();
  const composer = document.getElementById('newPostPanel');
  if (!composer) return;

  if (user) {
    composer.innerHTML = `
      <h3>Start a discussion</h3>
      <div class="field"><label>Title</label><input type="text" id="newPostTitle" maxlength="120" placeholder="What's on your mind?"></div>
      <div class="field"><label>Details</label><textarea id="newPostBody" maxlength="4000" placeholder="Share context, ask a question, or start a discussion..."></textarea></div>
      <div class="modal-actions">
        <button class="btn btn-ghost" style="flex:0;" onclick="toggleComposer()">Cancel</button>
        <button class="btn btn-primary" id="submitPostBtn" onclick="submitPost()">Post to community</button>
      </div>`;
    composer.style.display = 'none';
  } else {
    composer.innerHTML = `
      <div class="gated-notice">
        <div><strong>Log in to post or reply.</strong> Anyone can read the community board, but you'll need an account to join the discussion.</div>
        <div class="gated-actions">
          <a class="btn btn-ghost btn-sm" href="login.html?next=community.html">Log in</a>
          <a class="btn btn-primary btn-sm" href="signup.html?next=community.html">Sign up free</a>
        </div>
      </div>`;
    composer.style.display = 'block';
  }
}

function renderPostsList() {
  const user = getCurrentUser();
  const list = document.getElementById('postsList');
  if (!list) return;

  const visible = communityPosts.filter(p => matchesSearch(p, communitySearchTerm));

  if (!communityPosts.length) {
    list.innerHTML = `<div class="empty-state"><span class="e-icon">💬</span>No discussions yet — be the first to post.</div>`;
    return;
  }
  if (!visible.length) {
    list.innerHTML = `<div class="empty-state"><span class="e-icon">🔍</span>No discussions match "${communityEscapeHtml(communitySearchTerm)}".</div>`;
    return;
  }

  list.innerHTML = visible.map(p => `
    <div class="post-card" data-post-id="${p.id}">
      <div class="post-head">
        <a class="post-author-row" href="profile.html?id=${p.authorId}">
          <div class="post-avatar">${initials(p.author)}</div>
          <div>
            <div class="post-title">${communityEscapeHtml(p.title)}</div>
            <div class="post-meta">${communityEscapeHtml(p.author)} · ${fmtRelative(p.createdAt)}</div>
          </div>
        </a>
        ${p.canDelete ? `<button class="btn btn-ghost btn-sm" onclick="deleteCommunityPost(${p.id})">Delete</button>` : ''}
      </div>
      <div class="post-body">${communityEscapeHtml(p.body)}</div>
      <div class="post-actions-row">
        <button class="like-btn ${p.likedByMe ? 'liked' : ''}" onclick="toggleCommunityLike(${p.id}, this)">
          <span class="like-icon">${p.likedByMe ? '♥' : '♡'}</span> <span class="like-count">${p.likeCount}</span>
        </button>
        ${user && !p.canDelete ? `<button class="btn btn-ghost btn-sm" onclick="reportCommunityPost(${p.id})">Report</button>` : ''}
      </div>
      ${p.replies && p.replies.length ? `
      <div class="replies">
        ${p.replies.map(r => `
          <div class="reply-row">
            <a href="profile.html?id=${r.authorId}"><div class="post-avatar">${initials(r.author)}</div></a>
            <div class="reply-body">
              <a class="reply-author" href="profile.html?id=${r.authorId}">${communityEscapeHtml(r.author)}</a>
              <div class="reply-text">${communityEscapeHtml(r.body)}</div>
              <div class="reply-meta">${fmtRelative(r.createdAt)}</div>
            </div>
          </div>`).join('')}
      </div>` : ''}
      ${user ? `
      <div class="reply-form">
        <input type="text" placeholder="Write a reply..." maxlength="1000" id="reply-input-${p.id}" onkeydown="if(event.key==='Enter'){submitReply(${p.id})}">
        <button class="btn btn-ghost btn-sm" onclick="submitReply(${p.id})">Reply</button>
      </div>` : `
      <div class="reply-form">
        <a class="btn btn-ghost btn-sm" href="login.html?next=community.html">Log in to reply</a>
      </div>`}
    </div>
  `).join('');
}

function renderCommunity() {
  renderToolbar();
  renderComposer();
  renderPostsList();
}

async function loadCommunity() {
  const list = document.getElementById('postsList');
  if (list) list.innerHTML = `<div class="empty-state"><span class="e-icon">⏳</span>Loading discussions...</div>`;

  const result = await communityApi('/api/community/posts');
  if (!result.ok) {
    if (list) list.innerHTML = `<div class="empty-state"><span class="e-icon">⚠️</span>${communityEscapeHtml(result.error)}</div>`;
    return;
  }
  communityPosts = result.posts;
  renderCommunity();
}

function toggleComposer() {
  const panel = document.getElementById('newPostPanel');
  if (!panel) return;
  const showing = panel.style.display !== 'none';
  panel.style.display = showing ? 'none' : 'block';
  if (!showing) {
    const t = document.getElementById('newPostTitle');
    if (t) t.focus();
  }
}

async function submitPost() {
  const user = getCurrentUser();
  if (!user) { window.location.href = 'login.html?next=community.html'; return; }
  const titleEl = document.getElementById('newPostTitle');
  const bodyEl = document.getElementById('newPostBody');
  const btn = document.getElementById('submitPostBtn');
  const title = titleEl.value.trim();
  const body = bodyEl.value.trim();
  if (!title || !body) return;

  if (btn) { btn.disabled = true; btn.textContent = 'Posting…'; }
  const result = await communityApi('/api/community/posts', {
    method: 'POST',
    body: JSON.stringify({ title, body }),
  });
  if (btn) { btn.disabled = false; btn.textContent = 'Post to community'; }

  if (!result.ok) { alert(result.error); return; }

  communityPosts.unshift(result.post);
  titleEl.value = ''; bodyEl.value = '';
  toggleComposer();
  renderPostsList();
}

async function submitReply(postId) {
  const user = getCurrentUser();
  if (!user) { window.location.href = 'login.html?next=community.html'; return; }
  const input = document.getElementById('reply-input-' + postId);
  const text = input.value.trim();
  if (!text) return;

  input.disabled = true;
  const result = await communityApi(`/api/community/posts/${postId}/replies`, {
    method: 'POST',
    body: JSON.stringify({ body: text }),
  });
  input.disabled = false;

  if (!result.ok) { alert(result.error); return; }

  const post = communityPosts.find(p => p.id === postId);
  if (post) {
    post.replies = post.replies || [];
    post.replies.push(result.reply);
  }
  renderPostsList();
}

async function toggleCommunityLike(postId, btn) {
  const user = getCurrentUser();
  if (!user) { window.location.href = 'login.html?next=community.html'; return; }
  const liked = btn.classList.contains('liked');
  const result = await communityApi(`/api/community/posts/${postId}/like`, { method: liked ? 'DELETE' : 'POST' });
  if (!result.ok) { alert(result.error); return; }
  btn.classList.toggle('liked', !liked);
  btn.querySelector('.like-icon').textContent = liked ? '♡' : '♥';
  btn.querySelector('.like-count').textContent = result.likeCount;
  const post = communityPosts.find(p => p.id === postId);
  if (post) { post.likedByMe = !liked; post.likeCount = result.likeCount; }
}

async function deleteCommunityPost(postId) {
  if (!confirm('Delete this post? This can\'t be undone.')) return;
  const result = await communityApi(`/api/community/posts/${postId}`, { method: 'DELETE' });
  if (!result.ok) { alert(result.error); return; }
  communityPosts = communityPosts.filter(p => p.id !== postId);
  renderPostsList();
}

async function reportCommunityPost(postId) {
  const reason = prompt('What\'s wrong with this post? A short reason helps our team review it.');
  if (!reason || !reason.trim()) return;
  const result = await communityApi('/api/reports', {
    method: 'POST',
    body: JSON.stringify({ targetType: 'post', targetId: postId, reason: reason.trim() }),
  });
  alert(result.ok ? (result.message || 'Report sent.') : result.error);
}

document.addEventListener('DOMContentLoaded', loadCommunity);
