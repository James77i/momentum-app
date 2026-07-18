/* ============ MOMENTUM — Habit & Goal Tracker (app.js) ============
   This page is gated server-side now (the server won't serve app.html
   at all without a valid session) — requireAuth() here is just a
   defense-in-depth check. Habit/goal data lives in the database on
   the server and is loaded/saved over /api/data, scoped to whoever
   the session cookie says is logged in.
   ==================================================================== */

const currentUser = requireAuth();

if (currentUser) {

  const MAX_LOOP = 1000;

  const HABIT_ICONS = ['🔥','💧','🏃','📖','🧘','💪','🛌','🎯','✍️','🥗','🚭','💰','🎨','🧠','🌅'];
  const COLORS = [
    { name: 'deep-violet', val: '#40039d' },
    { name: 'teal', val: '#4ecdc4' },
    { name: 'violet', val: '#c5a6f5' },
    { name: 'green', val: '#4ade80' },
    { name: 'pink', val: '#f472b6' },
    { name: 'blue', val: '#60a5fa' },
    { name: 'yellow', val: '#ffd166' },
    { name: 'red', val: '#f87171' },
  ];
  const FREQS = [
    { label: 'Daily', val: 7 },
    { label: '5x / week', val: 5 },
    { label: '3x / week', val: 3 },
    { label: '1x / week', val: 1 },
  ];

  // Real data arrives async from the server; renderAll() doesn't run
  // until it's loaded (see the DOMContentLoaded handler at the bottom).
  let state = { habits: [], goals: [] };
  let editingHabitIcon = HABIT_ICONS[0];
  let editingHabitColor = COLORS[0].val;
  let editingHabitFreq = 7;
  let editingGoalColor = COLORS[1].val;

  /* ---------- persistence (server-backed) ---------- */
  async function loadState() {
    try {
      const res = await fetch('/api/data', { credentials: 'same-origin' });
      if (res.status === 401) { window.location.href = 'login.html?next=app.html'; return { habits: [], goals: [] }; }
      const data = await res.json();
      if (data.ok) return data.data;
    } catch (e) { /* fall through to defaults */ }
    showToast('⚠ Could not load your data — check your connection and reload');
    return { habits: [], goals: [] };
  }

  // Fire-and-forget from most call sites, same as the old localStorage
  // version — but this one can fail over the network, so it reports that.
  async function saveState() {
    try {
      const res = await fetch('/api/data', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ habits: state.habits, goals: state.goals }),
      });
      if (!res.ok) throw new Error('save failed');
    } catch (e) {
      showToast('⚠ Could not save — check your connection');
    }
  }

  /* ---------- date helpers ---------- */
  function dateStr(d) {
    d = d || new Date();
    const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  function addDays(d, n) { const r = new Date(d); r.setDate(r.getDate() + n); return r; }
  function getWeekKey(d) {
    const date = new Date(d);
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() + 3 - ((date.getDay() + 6) % 7));
    const week1 = new Date(date.getFullYear(), 0, 4);
    const weekNo = 1 + Math.round(((date - week1) / 86400000 - 3 + ((week1.getDay() + 6) % 7)) / 7);
    return `${date.getFullYear()}-W${weekNo}`;
  }
  function fmtDateNice(d) {
    return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  }
  function fmtDateShort(iso) {
    if (!iso) return '';
    const d = new Date(iso + 'T00:00:00');
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function daysUntil(iso) {
    if (!iso) return null;
    const target = new Date(iso + 'T00:00:00');
    const today = new Date(dateStr() + 'T00:00:00');
    return Math.round((target - today) / 86400000);
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  /* ---------- habit logic ---------- */
  function isDaily(habit) { return habit.targetPerWeek >= 7; }

  function weekCompletionCount(habit, weekKey) {
    let c = 0;
    for (const ds in habit.completions) {
      if (habit.completions[ds] && getWeekKey(new Date(ds + 'T00:00:00')) === weekKey) c++;
    }
    return c;
  }

  function getDailyStreak(habit) {
    let streak = 0;
    let d = new Date();
    if (!habit.completions[dateStr(d)]) d = addDays(d, -1);
    let guard = 0;
    while (habit.completions[dateStr(d)] && guard < MAX_LOOP) {
      streak++; d = addDays(d, -1); guard++;
    }
    return streak;
  }

  function getWeeklyStreak(habit) {
    let d = new Date();
    let count = 0;
    let wk = getWeekKey(d);
    if (weekCompletionCount(habit, wk) >= habit.targetPerWeek) count++;
    d = addDays(d, -7);
    let guard = 0;
    while (guard < MAX_LOOP) {
      wk = getWeekKey(d);
      if (weekCompletionCount(habit, wk) >= habit.targetPerWeek) { count++; d = addDays(d, -7); guard++; }
      else break;
    }
    return count;
  }

  function getStreak(habit) { return isDaily(habit) ? getDailyStreak(habit) : getWeeklyStreak(habit); }

  function getLongestDailyStreak(habit) {
    const dates = Object.keys(habit.completions).filter(k => habit.completions[k]).sort();
    if (!dates.length) return 0;
    let longest = 1, run = 1;
    for (let i = 1; i < dates.length; i++) {
      const prev = new Date(dates[i - 1] + 'T00:00:00');
      const cur = new Date(dates[i] + 'T00:00:00');
      if ((cur - prev) / 86400000 === 1) { run++; longest = Math.max(longest, run); }
      else run = 1;
    }
    return longest;
  }

  function totalCompletions(habit) {
    return Object.values(habit.completions).filter(Boolean).length;
  }

  function toggleHabitDate(habitId, ds) {
    const habit = state.habits.find(h => h.id === habitId);
    if (!habit) return;
    if (habit.completions[ds]) delete habit.completions[ds];
    else habit.completions[ds] = true;
    saveState();
    renderAll();
  }

  /* ---------- goal logic ---------- */
  function goalProgress(goal) {
    if (goal.milestones && goal.milestones.length) {
      const done = goal.milestones.filter(m => m.done).length;
      return Math.round((done / goal.milestones.length) * 100);
    }
    return goal.progress || 0;
  }

  /* ---------- CRUD: habits ---------- */
  function openHabitModal(habitId) {
    editingHabitIcon = HABIT_ICONS[0];
    editingHabitColor = COLORS[0].val;
    editingHabitFreq = 7;
    document.getElementById('habitEditId').value = habitId || '';
    document.getElementById('habitDeleteBtn').style.display = habitId ? 'inline-flex' : 'none';

    if (habitId) {
      const h = state.habits.find(x => x.id === habitId);
      document.getElementById('habitModalTitle').textContent = 'Edit habit';
      document.getElementById('habitName').value = h.name;
      document.getElementById('habitCategory').value = h.category;
      editingHabitIcon = h.icon;
      editingHabitColor = h.color;
      editingHabitFreq = h.targetPerWeek;
    } else {
      document.getElementById('habitModalTitle').textContent = 'New habit';
      document.getElementById('habitName').value = '';
      document.getElementById('habitCategory').value = 'Health';
    }
    renderIconPick(); renderColorPick('habitColorPick', editingHabitColor, c => { editingHabitColor = c; renderColorPick('habitColorPick', editingHabitColor); });
    renderFreqPick();
    openModal('habitModalOverlay');
    document.getElementById('habitName').focus();
  }

  function renderIconPick() {
    const wrap = document.getElementById('habitIconPick');
    wrap.innerHTML = HABIT_ICONS.map(ic =>
      `<div class="icon-opt ${ic === editingHabitIcon ? 'sel' : ''}" onclick="pickHabitIcon('${ic}')">${ic}</div>`
    ).join('');
  }
  function pickHabitIcon(ic) { editingHabitIcon = ic; renderIconPick(); }

  function renderColorPick(containerId, current) {
    const wrap = document.getElementById(containerId);
    wrap.innerHTML = COLORS.map(c =>
      `<div class="color-opt ${c.val === current ? 'sel' : ''}" style="background:${c.val}" data-color="${c.val}"></div>`
    ).join('');
    Array.from(wrap.children).forEach(el => {
      el.onclick = () => {
        if (containerId === 'habitColorPick') { editingHabitColor = el.dataset.color; renderColorPick('habitColorPick', editingHabitColor); }
        else { editingGoalColor = el.dataset.color; renderColorPick('goalColorPick', editingGoalColor); }
      };
    });
  }

  function renderFreqPick() {
    const wrap = document.getElementById('habitFreqPick');
    wrap.innerHTML = FREQS.map(f =>
      `<div class="freq-opt ${f.val === editingHabitFreq ? 'sel' : ''}" data-val="${f.val}">${f.label}</div>`
    ).join('');
    Array.from(wrap.children).forEach(el => {
      el.onclick = () => { editingHabitFreq = parseInt(el.dataset.val); renderFreqPick(); };
    });
  }

  function saveHabit() {
    const name = document.getElementById('habitName').value.trim();
    if (!name) { showToast('Give your habit a name first'); return; }
    const editId = document.getElementById('habitEditId').value;
    const category = document.getElementById('habitCategory').value;

    if (editId) {
      const h = state.habits.find(x => x.id === editId);
      h.name = name; h.category = category; h.icon = editingHabitIcon;
      h.color = editingHabitColor; h.targetPerWeek = editingHabitFreq;
      showToast('Habit updated');
    } else {
      state.habits.push({
        id: uid(), name, category, icon: editingHabitIcon, color: editingHabitColor,
        targetPerWeek: editingHabitFreq, createdAt: dateStr(), completions: {}
      });
      showToast('Habit created 🔥');
    }
    saveState();
    closeModal('habitModalOverlay');
    renderAll();
  }

  function deleteHabitFromModal() {
    const editId = document.getElementById('habitEditId').value;
    if (!editId) return;
    if (!confirm('Delete this habit and all its history? This can\'t be undone.')) return;
    state.habits = state.habits.filter(h => h.id !== editId);
    saveState();
    closeModal('habitModalOverlay');
    showToast('Habit deleted');
    renderAll();
  }

  /* ---------- CRUD: goals ---------- */
  function openGoalModal(goalId) {
    editingGoalColor = COLORS[1].val;
    document.getElementById('goalEditId').value = goalId || '';
    document.getElementById('goalDeleteBtn').style.display = goalId ? 'inline-flex' : 'none';

    if (goalId) {
      const g = state.goals.find(x => x.id === goalId);
      document.getElementById('goalModalTitle').textContent = 'Edit goal';
      document.getElementById('goalTitle').value = g.title;
      document.getElementById('goalDesc').value = g.description || '';
      document.getElementById('goalCategory').value = g.category;
      document.getElementById('goalDate').value = g.targetDate || '';
      editingGoalColor = g.color;
    } else {
      document.getElementById('goalModalTitle').textContent = 'New goal';
      document.getElementById('goalTitle').value = '';
      document.getElementById('goalDesc').value = '';
      document.getElementById('goalCategory').value = 'Personal';
      document.getElementById('goalDate').value = '';
    }
    renderColorPick('goalColorPick', editingGoalColor);
    openModal('goalModalOverlay');
    document.getElementById('goalTitle').focus();
  }

  function saveGoal() {
    const title = document.getElementById('goalTitle').value.trim();
    if (!title) { showToast('Give your goal a title first'); return; }
    const editId = document.getElementById('goalEditId').value;
    const description = document.getElementById('goalDesc').value.trim();
    const category = document.getElementById('goalCategory').value;
    const targetDate = document.getElementById('goalDate').value;

    if (editId) {
      const g = state.goals.find(x => x.id === editId);
      g.title = title; g.description = description; g.category = category;
      g.targetDate = targetDate; g.color = editingGoalColor;
      showToast('Goal updated');
    } else {
      state.goals.push({
        id: uid(), title, description, category, targetDate, color: editingGoalColor,
        createdAt: dateStr(), progress: 0, milestones: []
      });
      showToast('Goal created 🎯');
    }
    saveState();
    closeModal('goalModalOverlay');
    renderAll();
  }

  function deleteGoalFromModal() {
    const editId = document.getElementById('goalEditId').value;
    if (!editId) return;
    if (!confirm('Delete this goal and its milestones? This can\'t be undone.')) return;
    state.goals = state.goals.filter(g => g.id !== editId);
    saveState();
    closeModal('goalModalOverlay');
    showToast('Goal deleted');
    renderAll();
  }

  function addMilestone(goalId, inputEl) {
    const text = inputEl.value.trim();
    if (!text) return;
    const g = state.goals.find(x => x.id === goalId);
    g.milestones.push({ id: uid(), text, done: false });
    inputEl.value = '';
    saveState();
    renderAll();
  }

  function toggleMilestone(goalId, msId) {
    const g = state.goals.find(x => x.id === goalId);
    const m = g.milestones.find(x => x.id === msId);
    m.done = !m.done;
    saveState();
    renderAll();
  }

  function deleteMilestone(goalId, msId) {
    const g = state.goals.find(x => x.id === goalId);
    g.milestones = g.milestones.filter(x => x.id !== msId);
    saveState();
    renderAll();
  }

  function updateGoalProgressSlider(goalId, val) {
    const g = state.goals.find(x => x.id === goalId);
    g.progress = parseInt(val);
    saveState();
    renderAll();
  }

  /* ---------- modal / tab / toast utils ---------- */
  function openModal(id) { document.getElementById(id).classList.add('open'); }
  function closeModal(id) { document.getElementById(id).classList.remove('open'); }

  function showTab(id, el) {
    document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.getElementById(id).classList.add('active');
    el.classList.add('active');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  let toastTimer;
  function showToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  /* ============ RENDERING ============ */

  function renderAll() {
    renderHeroStats();
    renderDashboard();
    renderCalendar();
    renderHabitsGrid();
    renderGoalsGrid();
    renderInsights();
  }

  function renderHeroStats() {
    const today = dateStr();
    document.getElementById('statHabits').textContent = state.habits.length;
    const best = state.habits.reduce((m, h) => Math.max(m, getLongestDailyStreak(h), getStreak(h)), 0);
    document.getElementById('statBestStreak').textContent = best;
    document.getElementById('statGoals').textContent = state.goals.filter(g => goalProgress(g) < 100).length;
    const doneToday = state.habits.filter(h => h.completions[today]).length;
    const pct = state.habits.length ? Math.round((doneToday / state.habits.length) * 100) : 0;
    document.getElementById('statToday').textContent = pct + '%';
  }

  function renderDashboard() {
    const today = dateStr();
    const list = document.getElementById('todayList');
    const doneCount = state.habits.filter(h => h.completions[today]).length;
    document.getElementById('todayCountBadge').textContent = `${doneCount}/${state.habits.length}`;

    if (!state.habits.length) {
      list.innerHTML = `<div class="empty-state"><span class="e-icon">🌱</span>No habits yet. Head to the Habits tab to add your first one.</div>`;
    } else {
      list.innerHTML = state.habits.map(h => {
        const done = !!h.completions[today];
        const streak = getStreak(h);
        const freqLabel = isDaily(h) ? 'Daily' : `${weekCompletionCount(h, getWeekKey(new Date()))}/${h.targetPerWeek} this week`;
        return `
        <div class="today-row">
          <div class="check-circle ${done ? 'checked' : ''}" onclick="toggleHabitDate('${h.id}','${today}')">${done ? '✓' : ''}</div>
          <div class="today-info">
            <div class="today-name ${done ? 'done' : ''}">${h.icon} ${escapeHtml(h.name)}</div>
            <div class="today-meta">${freqLabel}</div>
          </div>
          <div class="streak-tag" style="color:${h.color}">🔥 ${streak}</div>
        </div>`;
      }).join('');
    }

    const goalList = document.getElementById('dashGoalList');
    document.getElementById('goalCountBadge').textContent = state.goals.length;
    if (!state.goals.length) {
      goalList.innerHTML = `<div class="empty-state"><span class="e-icon">🎯</span>No goals yet. Set one from the Goals tab.</div>`;
    } else {
      goalList.innerHTML = state.goals.map(g => {
        const pct = goalProgress(g);
        return `
        <div class="goal-row">
          <div class="goal-row-top">
            <div class="goal-row-name">${escapeHtml(g.title)}</div>
            <div class="goal-row-pct" style="color:${g.color}">${pct}%</div>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%; background:${g.color}"></div></div>
        </div>`;
      }).join('');
    }
  }

  function renderHabitsGrid() {
    const grid = document.getElementById('habitsGrid');
    if (!state.habits.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><span class="e-icon">🔥</span>No habits yet — click "+ New habit" to start building your streaks.</div>`;
      return;
    }
    const today = dateStr();
    grid.innerHTML = state.habits.map(h => {
      const streak = getStreak(h);
      const longest = getLongestDailyStreak(h);
      const done = !!h.completions[today];
      const days = [];
      for (let i = 13; i >= 0; i--) {
        const ds = dateStr(addDays(new Date(), -i));
        days.push({ ds, on: !!h.completions[ds], isToday: ds === today });
      }
      const freqLabel = isDaily(h) ? 'Every day' : `${h.targetPerWeek}x per week`;
      const weekInfo = isDaily(h) ? '' : `${weekCompletionCount(h, getWeekKey(new Date()))}/${h.targetPerWeek} this week`;
      return `
      <div class="habit-card" style="--card-color:${h.color}; --card-color-soft:${h.color}22; --card-color-border:${h.color}55;">
        <div class="card-top">
          <div class="card-icon">${h.icon}</div>
          <div class="card-actions">
            <button class="icon-btn" title="Edit" onclick="openHabitModal('${h.id}')">✎</button>
          </div>
        </div>
        <div class="card-name">${escapeHtml(h.name)}</div>
        <div class="card-cat">${h.category} · ${freqLabel}</div>
        <div class="card-streak-row">
          <div class="streak-block"><div class="streak-num">🔥 ${streak}</div><div class="streak-sub">CURRENT STREAK</div></div>
          <div class="streak-block"><div class="streak-num" style="color:var(--text); font-size:18px;">${longest}</div><div class="streak-sub">LONGEST STREAK</div></div>
          <div class="streak-block"><div class="streak-num" style="color:var(--text); font-size:18px;">${totalCompletions(h)}</div><div class="streak-sub">TOTAL DONE</div></div>
        </div>
        <div class="mini-heat">
          ${days.map(d => `<div class="mini-cell ${d.on ? 'on' : ''} ${d.isToday ? 'today-cell' : ''}" title="${d.ds}"></div>`).join('')}
        </div>
        <div class="card-footer">
          <div class="week-tag">${weekInfo}</div>
          <button class="toggle-today-btn ${done ? 'done' : ''}" onclick="toggleHabitDate('${h.id}','${today}')">${done ? '✓ Done today' : 'Mark done'}</button>
        </div>
      </div>`;
    }).join('');
  }

  function renderGoalsGrid() {
    const grid = document.getElementById('goalsGrid');
    if (!state.goals.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><span class="e-icon">🎯</span>No goals yet — click "+ New goal" to define what you're working toward.</div>`;
      return;
    }
    grid.innerHTML = state.goals.map(g => {
      const pct = goalProgress(g);
      const hasMilestones = g.milestones && g.milestones.length > 0;
      const du = g.targetDate ? daysUntil(g.targetDate) : null;
      let dueLabel = '';
      if (du !== null) {
        if (du < 0) dueLabel = `<div class="goal-meta overdue">⏰ ${Math.abs(du)}d overdue</div>`;
        else if (du === 0) dueLabel = `<div class="goal-meta" style="color:var(--yellow)">⏰ Due today</div>`;
        else dueLabel = `<div class="goal-meta">⏰ ${du}d left</div>`;
      }
      return `
      <div class="goal-card" style="--card-color:${g.color}; --card-color-soft:${g.color}22; --card-color-border:${g.color}55;">
        <div class="card-top">
          <div class="card-icon">🎯</div>
          <div class="card-actions"><button class="icon-btn" title="Edit" onclick="openGoalModal('${g.id}')">✎</button></div>
        </div>
        <div class="card-name">${escapeHtml(g.title)}</div>
        <div class="card-cat">${g.category}</div>
        ${g.description ? `<div class="goal-desc">${escapeHtml(g.description)}</div>` : ''}
        <div class="goal-meta-row">
          ${g.targetDate ? `<div class="goal-meta">📅 ${fmtDateShort(g.targetDate)}</div>` : ''}
          ${dueLabel}
        </div>
        <div class="goal-progress-wrap">
          <div class="goal-progress-top"><span>Progress</span><span class="pct">${pct}%</span></div>
          <div class="goal-progress-track"><div class="goal-progress-fill" style="width:${pct}%"></div></div>
        </div>
        ${!hasMilestones ? `
        <div class="slider-row">
          <input type="range" min="0" max="100" value="${g.progress || 0}" oninput="updateGoalProgressSlider('${g.id}', this.value)">
        </div>` : ''}
        <div class="milestones">
          ${(g.milestones || []).map(m => `
            <div class="milestone-row">
              <div class="ms-check ${m.done ? 'checked' : ''}" onclick="toggleMilestone('${g.id}','${m.id}')">${m.done ? '✓' : ''}</div>
              <div class="ms-text ${m.done ? 'done' : ''}">${escapeHtml(m.text)}</div>
              <div class="ms-del" onclick="deleteMilestone('${g.id}','${m.id}')" title="Remove">&times;</div>
            </div>`).join('')}
        </div>
        <div class="add-ms-row">
          <input type="text" placeholder="Add a milestone..." onkeydown="if(event.key==='Enter'){addMilestone('${g.id}', this)}">
          <button class="btn btn-ghost btn-sm" onclick="addMilestone('${g.id}', this.previousElementSibling)">Add</button>
        </div>
      </div>`;
    }).join('');
  }

  /* ---------- INSIGHTS / CHARTS ---------- */

  function renderInsights() {
    renderDonut();
    renderBarChart();
    renderHeatmap();
    renderLeaderboard();
    renderGoalsDonut();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function buildDonutSVG(data, opts) {
    opts = opts || {};
    const total = data.reduce((s, d) => s + d.value, 0);
    const r = 70, cx = 100, cy = 100, sw = 26;
    const circumference = 2 * Math.PI * r;
    let offsetAcc = 0;
    let segments = '';
    if (total > 0) {
      data.forEach(d => {
        const frac = d.value / total;
        const dash = frac * circumference;
        segments += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${d.color}" stroke-width="${sw}"
          stroke-dasharray="${dash} ${circumference - dash}" stroke-dashoffset="${-offsetAcc}" stroke-linecap="butt"/>`;
        offsetAcc += dash;
      });
    } else {
      segments = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--surface3)" stroke-width="${sw}"/>`;
    }
    const centerLabel = opts.centerLabel || '';
    const centerSub = opts.centerSub || '';
    return `
    <svg viewBox="0 0 200 200" width="180" height="180">
      <g transform="rotate(-90 100 100)">${segments}</g>
      <text x="100" y="96" text-anchor="middle" font-family="Instrument Serif, serif" font-size="30" fill="var(--text)">${centerLabel}</text>
      <text x="100" y="118" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10" fill="var(--muted)">${centerSub}</text>
    </svg>`;
  }

  function renderDonut() {
    const panel = document.getElementById('donutPanel');
    if (!state.habits.length) {
      panel.innerHTML = `<div class="empty-state"><span class="e-icon">🥧</span>Add habits to see your completion breakdown.</div>`;
      return;
    }
    const data = state.habits.map(h => ({ label: h.name, value: totalCompletions(h), color: h.color }));
    const total = data.reduce((s, d) => s + d.value, 0);
    const svg = buildDonutSVG(data, { centerLabel: total, centerSub: 'TOTAL CHECK-INS' });
    const legend = data
      .sort((a, b) => b.value - a.value)
      .map(d => `
        <div class="legend-row">
          <div class="legend-dot" style="background:${d.color}"></div>
          <div class="legend-label">${escapeHtml(d.label)}</div>
          <div class="legend-val">${total ? Math.round((d.value / total) * 100) : 0}%</div>
        </div>`).join('');
    panel.innerHTML = `<div class="donut-wrap">${svg}<div class="legend">${legend || '<div class="empty-state">No check-ins logged yet.</div>'}</div></div>`;
  }

  function renderGoalsDonut() {
    const panel = document.getElementById('goalsDonutPanel');
    if (!state.goals.length) {
      panel.innerHTML = `<div class="empty-state"><span class="e-icon">🎯</span>Add goals to see overview.</div>`;
      return;
    }
    const completed = state.goals.filter(g => goalProgress(g) >= 100).length;
    const inProgress = state.goals.filter(g => { const p = goalProgress(g); return p > 0 && p < 100; }).length;
    const notStarted = state.goals.filter(g => goalProgress(g) === 0).length;
    const data = [
      { label: 'Completed', value: completed, color: 'var(--green)' },
      { label: 'In progress', value: inProgress, color: 'var(--teal)' },
      { label: 'Not started', value: notStarted, color: 'var(--surface3)' },
    ].filter(d => d.value > 0);
    const svg = buildDonutSVG(data.map(d => ({ ...d, color: d.color.startsWith('var') ? getComputedStyle(document.documentElement).getPropertyValue(d.color.slice(4, -1)).trim() : d.color })),
      { centerLabel: state.goals.length, centerSub: 'TOTAL GOALS' });
    const legend = data.map(d => `
      <div class="legend-row">
        <div class="legend-dot" style="background:${d.color}"></div>
        <div class="legend-label">${d.label}</div>
        <div class="legend-val">${d.value}</div>
      </div>`).join('');
    panel.innerHTML = `<div class="donut-wrap">${svg}<div class="legend">${legend}</div></div>`;
  }

  function renderBarChart() {
    const panel = document.getElementById('barPanel');
    if (!state.habits.length) {
      panel.innerHTML = `<div class="empty-state"><span class="e-icon">📊</span>Add habits to see your weekly trend.</div>`;
      return;
    }
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = addDays(new Date(), -i);
      const ds = dateStr(d);
      const count = state.habits.filter(h => h.completions[ds]).length;
      days.push({ ds, count, label: d.toLocaleDateString(undefined, { weekday: 'short' })[0] });
    }
    const max = Math.max(1, ...days.map(d => d.count));
    panel.innerHTML = `<div class="bar-chart">
      ${days.map(d => `
        <div class="bar-col">
          <div class="bar-fill-wrap"><div class="bar-fill" style="height:${(d.count / max) * 100}%;">
            <div class="bar-val">${d.count}</div>
          </div></div>
          <div class="bar-label">${d.label}</div>
        </div>`).join('')}
    </div>`;
  }

  function renderHeatmap() {
    const panel = document.getElementById('heatmapPanel');
    if (!state.habits.length) {
      panel.innerHTML = `<div class="empty-state"><span class="e-icon">🗓️</span>Add habits to see your activity heatmap.</div>`;
      return;
    }
    const weeks = 18;
    const totalDays = weeks * 7;
    const cells = [];
    const todayDow = (new Date().getDay() + 6) % 7;
    const start = addDays(new Date(), -(totalDays - 1) - (6 - todayDow));
    for (let i = 0; i < totalDays + (6 - todayDow) + 1; i++) {
      const d = addDays(start, i);
      if (d > new Date()) break;
      const ds = dateStr(d);
      const count = state.habits.filter(h => h.completions[ds]).length;
      const ratio = state.habits.length ? count / state.habits.length : 0;
      let opacity = 0;
      if (ratio > 0) opacity = 0.25 + ratio * 0.75;
      cells.push(`<div class="heat-cell" style="background:${ratio > 0 ? `rgba(64,3,157,${opacity.toFixed(2)})` : ''}" title="${ds}: ${count}/${state.habits.length} habits"></div>`);
    }
    panel.innerHTML = `
      <div class="heatmap-wrap"><div class="heatmap-grid">${cells.join('')}</div></div>
      <div class="heat-legend">
        <span>Less</span>
        <div class="heat-cell" style="background:rgba(64,3,157,0.2)"></div>
        <div class="heat-cell" style="background:rgba(64,3,157,0.45)"></div>
        <div class="heat-cell" style="background:rgba(64,3,157,0.7)"></div>
        <div class="heat-cell" style="background:rgba(64,3,157,1)"></div>
        <span>More</span>
      </div>`;
  }

  function renderLeaderboard() {
    const panel = document.getElementById('leaderboardPanel');
    if (!state.habits.length) {
      panel.innerHTML = `<div class="empty-state"><span class="e-icon">🏆</span>Your top streaks will show up here.</div>`;
      return;
    }
    const ranked = state.habits
      .map(h => ({ name: h.name, icon: h.icon, val: getLongestDailyStreak(h), color: h.color }))
      .sort((a, b) => b.val - a.val)
      .slice(0, 8);
    panel.innerHTML = ranked.map((h, i) => `
      <div class="leaderboard-row">
        <div class="lb-rank">${i + 1}</div>
        <div class="lb-name">${h.icon} ${escapeHtml(h.name)}</div>
        <div class="lb-val" style="color:${h.color}">${h.val}d</div>
      </div>`).join('');
  }

  /* ---------- live clock ---------- */
  let lastKnownDate = dateStr();
  function updateLiveClock() {
    const now = new Date();
    const timeEl = document.getElementById('clockTime');
    const dateEl = document.getElementById('clockDate');
    if (timeEl) timeEl.textContent = now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    if (dateEl) dateEl.textContent = fmtDateNice(now);
    const nowDs = dateStr(now);
    if (nowDs !== lastKnownDate) {
      lastKnownDate = nowDs;
      renderAll();
    }
  }

  /* ---------- calendar ---------- */
  let calViewDate = new Date();

  function calShiftMonth(n) {
    calViewDate = new Date(calViewDate.getFullYear(), calViewDate.getMonth() + n, 1);
    renderCalendar();
  }
  function calGoToday() {
    calViewDate = new Date();
    renderCalendar();
  }

  function renderCalendar() {
    const grid = document.getElementById('calGrid');
    const label = document.getElementById('calMonthLabel');
    if (!grid || !label) return;

    const year = calViewDate.getFullYear();
    const month = calViewDate.getMonth();
    label.textContent = calViewDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

    const firstOfMonth = new Date(year, month, 1);
    const startDow = (firstOfMonth.getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const prevMonthDays = new Date(year, month, 0).getDate();
    const today = dateStr();

    const cells = [];
    for (let i = startDow - 1; i >= 0; i--) {
      const d = prevMonthDays - i;
      cells.push({ d, outside: true, dateObj: new Date(year, month - 1, d) });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ d, outside: false, dateObj: new Date(year, month, d) });
    }
    let nextD = 1;
    while (cells.length % 7 !== 0) {
      cells.push({ d: nextD, outside: true, dateObj: new Date(year, month + 1, nextD) });
      nextD++;
    }

    grid.innerHTML = cells.map(c => {
      const ds = dateStr(c.dateObj);
      const isToday = ds === today;
      const isFuture = ds > today;
      const count = state.habits.filter(h => h.completions[ds]).length;
      const ratio = state.habits.length ? count / state.habits.length : 0;
      const goalsDue = state.goals.filter(g => g.targetDate === ds);
      let bg = '';
      if (ratio > 0 && !isFuture) {
        const op = 0.18 + ratio * 0.55;
        bg = `background:rgba(64,3,157,${op.toFixed(2)});`;
      }
      return `<div class="cal-day ${c.outside ? 'outside' : ''} ${isToday ? 'today' : ''}" style="${bg}" onclick="openDayModal('${ds}')">
        <div class="cd-num">${c.d}</div>
        <div class="cd-bottom">
          ${state.habits.length && !isFuture ? `<span class="cd-frac">${count}/${state.habits.length}</span>` : '<span></span>'}
          ${goalsDue.length ? `<span class="cd-goal-flag" title="${goalsDue.length} goal(s) due">🎯</span>` : ''}
        </div>
      </div>`;
    }).join('');
  }

  function openDayModal(ds) {
    const d = new Date(ds + 'T00:00:00');
    document.getElementById('dayModalTitle').textContent = d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    const body = document.getElementById('dayModalBody');
    const isFuture = ds > dateStr();
    let html = '';

    if (!state.habits.length) {
      html += `<div class="empty-state"><span class="e-icon">🌱</span>No habits yet — add one from the Habits tab.</div>`;
    } else {
      html += `<div class="day-habit-list">` + state.habits.map(h => {
        const done = !!h.completions[ds];
        return `<div class="today-row">
          <div class="check-circle ${done ? 'checked' : ''} ${isFuture ? 'disabled' : ''}" onclick="${isFuture ? '' : `toggleHabitDate('${h.id}','${ds}'); openDayModal('${ds}')`}">${done ? '✓' : ''}</div>
          <div class="today-info"><div class="today-name ${done ? 'done' : ''}">${h.icon} ${escapeHtml(h.name)}</div></div>
        </div>`;
      }).join('') + `</div>`;
      if (isFuture) html += `<div class="goal-meta" style="margin-top:8px;">Can't log completions for a future date.</div>`;
    }

    const goalsDue = state.goals.filter(g => g.targetDate === ds);
    if (goalsDue.length) {
      html += `<div class="panel-title" style="margin-top:20px; font-size:14px;">Goals due this day</div>`;
      html += goalsDue.map(g => `
        <div class="goal-row">
          <div class="goal-row-top">
            <div class="goal-row-name">${escapeHtml(g.title)}</div>
            <div class="goal-row-pct" style="color:${g.color}">${goalProgress(g)}%</div>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${goalProgress(g)}%; background:${g.color}"></div></div>
        </div>`).join('');
    }

    body.innerHTML = html;
    openModal('dayModalOverlay');
  }

  /* ---------- export / import ---------- */
  function exportData() {
    const payload = { ...state, exportedAt: new Date().toISOString(), app: 'momentum-tracker', version: 1 };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `momentum-backup-${dateStr()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Backup downloaded');
  }

  function importData(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const parsed = JSON.parse(e.target.result);
        if (!parsed || !Array.isArray(parsed.habits) || !Array.isArray(parsed.goals)) {
          throw new Error('bad shape');
        }
        if (!confirm('Importing will replace all current habits and goals for your account. Continue?')) return;
        state = { habits: parsed.habits, goals: parsed.goals };
        saveState();
        renderAll();
        showToast('Data imported successfully');
      } catch (err) {
        showToast('⚠ That file doesn\'t look like a valid backup');
      }
    };
    reader.readAsText(file);
    document.getElementById('importFile').value = '';
  }

  /* ---------- expose functions used by inline onclick= handlers ---------- */
  window.openHabitModal = openHabitModal;
  window.pickHabitIcon = pickHabitIcon;
  window.saveHabit = saveHabit;
  window.deleteHabitFromModal = deleteHabitFromModal;
  window.openGoalModal = openGoalModal;
  window.saveGoal = saveGoal;
  window.deleteGoalFromModal = deleteGoalFromModal;
  window.addMilestone = addMilestone;
  window.toggleMilestone = toggleMilestone;
  window.deleteMilestone = deleteMilestone;
  window.updateGoalProgressSlider = updateGoalProgressSlider;
  window.toggleHabitDate = toggleHabitDate;
  window.closeModal = closeModal;
  window.showTab = showTab;
  window.calShiftMonth = calShiftMonth;
  window.calGoToday = calGoToday;
  window.openDayModal = openDayModal;
  window.exportData = exportData;
  window.importData = importData;

  /* ---------- init ---------- */
  // Registered synchronously (before any await below runs) so we never
  // miss the DOMContentLoaded event while waiting on the network fetch.
  document.addEventListener('DOMContentLoaded', async () => {
    document.querySelectorAll('.modal-overlay').forEach(ov => {
      ov.addEventListener('click', e => { if (e.target === ov) ov.classList.remove('open'); });
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') document.querySelectorAll('.modal-overlay.open').forEach(o => o.classList.remove('open'));
    });

    const nameEl = document.getElementById('appUserName');
    if (nameEl) nameEl.textContent = currentUser.name.split(' ')[0];

    state = await loadState();
    renderAll();
    updateLiveClock();
    setInterval(updateLiveClock, 1000);
  });
}
