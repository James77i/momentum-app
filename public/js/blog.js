/* ============================================================
   MOMENTUM — blog.js
   Static blog content. The blog is fully public — no account
   needed to read it. To add a post, add an object to BLOG_POSTS.
   ============================================================ */

const BLOG_POSTS = [
  {
    slug: 'why-streaks-work',
    tag: 'Behavior',
    title: 'Why streaks work better than willpower',
    date: '2026-05-14',
    excerpt: 'Willpower is a depleting resource. A visible streak turns a daily decision into a simple pattern-match: don\'t break the chain.',
    body: [
      "Most people assume building a habit is about willpower — grit your teeth and push through. In practice, willpower is a shallow well. It runs out by mid-afternoon, and it runs out faster on hard days, which are exactly the days you need your habits most.",
      "A streak works differently. Once you've done something five, ten, thirty days in a row, the decision stops being 'should I do this today' and becomes 'am I the kind of person who does this.' That's a much easier question to answer, and it doesn't drain the same mental resource willpower does.",
      "The visible counter matters more than it seems like it should. Seeing '14' next to a habit creates a small, real cost to skipping — not guilt, just friction. That friction is often enough to get you through the 10% of days where motivation alone wouldn't have.",
      "None of this means streaks are magic. Life happens, and a broken streak isn't a moral failure. The Momentum calendar is built so you can log a missed day retroactively rather than pretend it didn't happen — the goal is an honest record, not a perfect one."
    ]
  },
  {
    slug: 'milestones-vs-progress-bars',
    tag: 'Product',
    title: 'Milestones or a progress bar — which goal type should you use?',
    date: '2026-04-02',
    excerpt: 'Goals with clear, countable steps deserve milestones. Vaguer, more subjective goals are often better served by a simple progress estimate.',
    body: [
      "Momentum gives you two ways to track progress on a goal: break it into milestones, or drag a single progress slider. They're not interchangeable, and picking the wrong one for a given goal makes it harder to stay motivated.",
      "Milestones are for goals with real, discrete steps — 'run a half marathon' breaks cleanly into a training plan, a few tune-up races, and race day itself. Checking off a milestone gives you a concrete, unambiguous win.",
      "A progress slider fits goals that are more of a gradient than a checklist — 'get better at public speaking' doesn't have a fixed set of steps, but you usually have a rough sense of how far along you are. Forcing that into fake milestones just adds administrative overhead.",
      "A good rule of thumb: if you could hand the goal to someone else and they'd know exactly what 'done' with each step looks like, use milestones. If 'done' is something only you can judge, use the slider."
    ]
  },
  {
    slug: 'reading-your-heatmap',
    tag: 'Insights',
    title: 'What your 18-week heatmap is actually telling you',
    date: '2026-02-20',
    excerpt: 'The heatmap in Insights isn\'t just a pretty grid — the shape of the gaps tells you more than the density of the dots.',
    body: [
      "It's tempting to look at the Insights heatmap and just count how full it looks. But the more useful signal is the shape of the gaps, not the overall density.",
      "A habit with occasional single-day gaps scattered evenly across 18 weeks is healthy — that's normal life interrupting a routine that otherwise holds. A habit with one long unbroken block followed by a long empty stretch tells a different story: something changed, and it's worth asking what.",
      "Compare the heatmap against your calendar for context. A dead patch that lines up with a trip, a busy work sprint, or an illness isn't a habit failing — it's a habit responding normally to real life. A dead patch with no obvious cause is the one worth paying attention to.",
      "If you're rebuilding after a gap, don't try to manufacture a perfect-looking grid retroactively. The value of the heatmap is that it's honest. Let the next 18 weeks tell the next part of the story."
    ]
  },
  {
    slug: 'exporting-your-data',
    tag: 'Privacy',
    title: 'Your data is yours — how backups work in Momentum',
    date: '2026-01-08',
    excerpt: 'Every habit and goal you track lives in your browser. Here\'s what that actually means, and why exporting a backup is worth doing.',
    body: [
      "Momentum's tracker doesn't run on a company's server that could disappear, change its pricing, or get acquired. Your habits and goals for your account live in your browser's local storage, tied to your account on this device.",
      "That has a real trade-off: it's private by default, but it's also fragile. Clear your browser data, switch devices, or lose access to this browser and the data doesn't automatically follow you — there's no cloud copy sitting behind it.",
      "That's why the Habits tab has an Export button. It downloads everything — every habit, every completion, every goal and milestone — as a plain JSON file you control. Keep a copy somewhere durable, and you can restore it any time from the Import button.",
      "A rough rule: export whenever you'd be upset to lose the last few weeks of data. For most people that's monthly. If you're mid-way through a big goal push, do it more often."
    ]
  }
];

function getBlogPost(slug) {
  return BLOG_POSTS.find(p => p.slug === slug);
}

function fmtBlogDate(iso) {
  const d = new Date(iso + 'T00:00:00');
  return d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}

function blogEscapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderBlogList() {
  const grid = document.getElementById('blogGrid');
  if (!grid) return;
  const sorted = BLOG_POSTS.slice().sort((a, b) => new Date(b.date) - new Date(a.date));
  grid.innerHTML = sorted.map(p => `
    <a class="blog-card" href="blog-post.html?slug=${encodeURIComponent(p.slug)}">
      <span class="blog-card-tag">${blogEscapeHtml(p.tag)}</span>
      <h3>${blogEscapeHtml(p.title)}</h3>
      <p>${blogEscapeHtml(p.excerpt)}</p>
      <span class="blog-meta">${fmtBlogDate(p.date)}</span>
    </a>`).join('');
}

function renderBlogPost() {
  const params = new URLSearchParams(window.location.search);
  const slug = params.get('slug');
  const post = getBlogPost(slug);
  const container = document.getElementById('blogPostContent');
  if (!container) return;

  if (!post) {
    container.innerHTML = `
      <div class="empty-state">
        <span class="e-icon">🔍</span>
        Couldn't find that post.
        <div style="margin-top:16px;"><a class="btn btn-primary" href="blog.html">Back to blog</a></div>
      </div>`;
    document.title = 'Post not found — Momentum Blog';
    return;
  }

  document.title = post.title + ' — Momentum Blog';
  container.innerHTML = `
    <div class="blog-post-header">
      <a class="back-link" href="blog.html">← Back to blog</a>
      <span class="blog-card-tag">${blogEscapeHtml(post.tag)}</span>
      <h1 style="margin-top:14px;">${blogEscapeHtml(post.title)}</h1>
      <div class="blog-meta">${fmtBlogDate(post.date)}</div>
    </div>
    <div class="blog-post-body">
      ${post.body.map(para => `<p>${blogEscapeHtml(para)}</p>`).join('')}
    </div>`;
}

document.addEventListener('DOMContentLoaded', () => {
  renderBlogList();
  renderBlogPost();
});
