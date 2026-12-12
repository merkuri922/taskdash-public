import { parseQuickAdd } from './lib/parse.js';
import { addDays, fmtTime, fmtWindow } from './lib/dates.js';
import { TAGS } from './lib/rank.js';
import { spriteSvg, speciesOf } from './lib/sprite.js';
import { MAX_LEVEL, stagesReached } from './lib/xp.js';
import { isShopping, shortTitle } from './lib/shopping.js';
import { partnerLabel } from './lib/settings.js';
import { parseLeftover, ageDays } from './lib/leftovers.js';
import { firstLink, notesHtml, noteLinks } from './lib/links.js';
import { MONTHS, monthList } from './lib/routines.js';
import { money } from './lib/accrue.js';

const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');
const $critter = document.getElementById('critter-view');

const TAG_LABELS = {
  low_energy: 'Low energy', business_hours: 'Business hours', evening: 'Evening', alone_time: 'Alone time',
  waiting: 'Waiting', ask_partner: 'Ask partner', claude: 'Claude', shopping: 'Shopping', call: 'Phone call', optional: 'Optional',
};
// Settings (Settings page): loaded once per page load, refreshed by the dashboard and on save.
let SETTINGS = {};
function useSettings(s) {
  if (!s) return;
  SETTINGS = s;
  TAG_LABELS.ask_partner = partnerLabel(s);
}
// Importance levels and the one-line guide (public/help.html "How important is it?").
const IMPORTANCE = [[2, 'Most important'], [1, 'Important'], [0, 'Normal'], [-1, 'Want / fun']];
const IMPORTANCE_HINT = 'Most important: health, money · Important: has consequences · Normal: little or none · Want: fun';

const state = {
  dash: null,
  today: null,
  reorder: null,    // routine id whose reorder mode is on
  // Checklist rows keep their place while the page is open (README "Routines"): { id, order: [task ids] }.
  pin: null,
  ticking: new Map(), // task id -> true (tick) / false (untick) while the request is on its way
  routineSeq: 0,      // only the latest checklist render may draw (rapid ticks overlap)
  closeTimer: null,
  // The search box on Do next: what's typed (kept while ticking off or editing results) and the tasks it searches.
  find: { q: '', all: null, hiddenAt: 0 },
  // Tapping a reminder opens /?open=<task id> (sw.js): the start page with that task's tap menu up.
  pushOpen: new URLSearchParams(location.search).get('open'),
};
if (state.pushOpen) history.replaceState(null, '', location.pathname + location.hash);

function sessionGet(k) { try { return localStorage.getItem('td_' + k); } catch { return null; } }
function sessionSet(k, v) { try { localStorage.setItem('td_' + k, v); } catch { /* private mode */ } }

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

class AuthError extends Error {}
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401) throw new AuthError();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function today() {
  return state.dash?.now?.date || new Date().toLocaleDateString('en-CA');
}

// ---------- formatting ----------
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function niceDate(d) {
  if (!d) return '';
  const t = today();
  if (d === t) return 'today';
  if (d === addDays(t, 1)) return 'tomorrow';
  if (d === addDays(t, -1)) return 'yesterday';
  const dt = new Date(d + 'T12:00:00');
  const opts = d > t && d <= addDays(t, 6) ? { weekday: 'long' } : { month: 'short', day: 'numeric' };
  return dt.toLocaleDateString('en-US', opts);
}
const DAY_ABBR = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function describeDays(d) {
  if (d === '12345') return 'weekdays';
  if (d === '06') return 'weekends';
  if (d === '0123456') return 'every day';
  // runs of 3+ consecutive days read as a range (Sun–Thu)
  const out = [];
  for (let i = 0; i < d.length; ) {
    let j = i;
    while (j + 1 < d.length && +d[j + 1] === +d[j] + 1) j++;
    out.push(j - i >= 2 ? `${DAY_ABBR[d[i]]}–${DAY_ABBR[d[j]]}` : d.slice(i, j + 1).split('').map(x => DAY_ABBR[x]).join(', '));
    i = j + 1;
  }
  return out.join(', ');
}
function describeRepeat(t) {
  if (t.on_days) return describeDays(t.on_days);
  return `every ${t.every_n > 1 ? t.every_n + ' ' : ''}${t.every_unit}${t.every_n > 1 ? 's' : ''}`;
}
function describeParse(p) {
  const bits = [];
  if (p.repeat === 'flex') bits.push(`chore: every ${p.ideal_days}–${p.max_days} days`);
  if (p.repeat === 'fixed') bits.push(`repeats ${describeRepeat(p)}`);
  const routine = p.repeat === 'fixed' && p.window_start;
  if (p.window_start) bits.push(`only ${fmtWindow(p.window_start, p.window_end)}${routine ? ', then it lapses' : ''}`);
  if (p.due_on) bits.push(`${p.repeat === 'fixed' ? 'next' : 'pressing from'} ${niceDate(p.due_on)}`);
  if (p.remind_at && !routine) bits.push(`remind ${p.remind_at.slice(11)}`);
  if (p.deadline) bits.push(`deadline ${niceDate(p.deadline)}`);
  if (p.show_from && p.repeat !== 'fixed') bits.push(`hidden until ${niceDate(p.show_from)}`);
  if (p.importance === 2) bits.push('most important');
  if (p.importance === 1) bits.push('important');
  if (p.importance === -1) bits.push('want');
  if (p.minutes) bits.push(`${p.minutes} min`);
  for (const t of p.tags) bits.push(TAG_LABELS[t] || t);
  return bits.join(' · ');
}

// Two or more shopping items on Do next: one stacked card that opens the shopping list.
function groupCard(g) {
  return `<div class="card stack ${g.pressing ? 'pressing' : ''}" data-id="${g.id}">
    <span class="stack-icon" aria-hidden="true">🛒</span>
    <button class="body" data-act="menu" aria-label="Shopping list, ${g.items.length} items">
      <span class="title">${esc(g.title)} <span class="count">${g.items.length}</span></span>
      <span class="meta">${esc(g.items.map(t => shortTitle(t.title)).join(' · '))}</span>
      ${g.why ? `<span class="meta"><span class="why">${esc(g.why)}</span></span>` : ''}
    </button>
  </div>`;
}

// A routine (README "Routines"): one card for its whole checklist; opens the checklist.
function routineCard(g) {
  return `<div class="card stack" data-id="${g.id}">
    <span class="stack-icon" aria-hidden="true">${esc(g.emoji || '📋')}</span>
    <button class="body" data-act="menu" aria-label="${esc(g.title)} checklist, ${g.left} of ${g.total} left">
      <span class="title">${esc(g.title)} <span class="count">${g.left} left</span></span>
      <span class="meta">${esc(g.items.slice(0, 4).map(t => t.title).join(' · '))}${g.items.length > 4 ? ` · +${g.items.length - 4} more` : ''}</span>
      ${g.why ? `<span class="meta"><span class="why">${esc(g.why)}</span></span>` : ''}
    </button>
  </div>`;
}

// Lunchtime / dinnertime card (leftovers): opens the leftovers page; × hides it until the next meal.
function mealCard(m) {
  return `<div class="card meal" data-meal="${m.kind}">
    <span class="stack-icon" aria-hidden="true">${m.kind === 'lunch' ? '🥡' : '🍽️'}</span>
    <button class="body" data-act="meal-open" aria-label="${esc(m.kind === 'lunch' ? `Leftovers: ${m.title}` : m.title)}">
      <span class="title">${esc(m.title)}</span>
      ${m.meta ? `<span class="meta">${esc(m.meta)}</span>` : ''}
    </button>
    <button class="dismiss" data-act="meal-dismiss" aria-label="Hide until the next ${m.kind}">×</button>
  </div>`;
}

function card(t, { small = false, hideTag = 'waiting' } = {}) {
  if (t.group === 'routine') return routineCard(t);
  if (t.group) return groupCard(t);
  const tags = t.tags.filter(x => x !== 'waiting' && x !== hideTag).map(x => `<span class="tag">${esc(TAG_LABELS[x] || x)}</span>`).join('');
  const bits = [];
  if (t.why) bits.push(`<span class="why">${esc(t.why)}</span>`);
  if (t.owed_note) bits.push(esc(t.owed_note));
  if (t.from) bits.push(esc(niceDate(t.from)));
  if (t.deadline && !/deadline/i.test(t.why || '')) bits.push(`deadline ${esc(niceDate(t.deadline))}`);
  if (t.minutes) bits.push(`${t.minutes}m`);
  const link = firstLink(t.notes);
  return `<div class="card ${t.pressing ? 'pressing' : ''} ${t.importance === -1 ? 'fun' : ''}" data-id="${t.id}">
    ${small ? '' : `<button class="check" data-act="done" aria-label="Done: ${esc(t.title)}"></button>`}
    <button class="body" data-act="menu">
      <span class="title">${esc(t.title)}</span>
      <span class="meta">${tags}${bits.join(' · ')}</span>
    </button>
    ${link ? `<a class="link-btn" href="${esc(link)}" target="_blank" rel="noopener" aria-label="Open link: ${esc(t.title)}" title="${esc(link)}">🔗</a>` : ''}
  </div>`;
}

// ---------- views ----------
function viewLogin(msg = '') {
  $app.innerHTML = `<form class="login" id="login">
    <h1>TaskDash</h1>
    <label class="f">Access token<input type="password" name="token" autocomplete="current-password" required autofocus></label>
    <button class="btn primary">Sign in</button>
    <div class="error">${esc(msg)}</div>
  </form>`;
  document.getElementById('login').onsubmit = async e => {
    e.preventDefault();
    try {
      await api('/api/login', { method: 'POST', body: { token: e.target.token.value } });
      route();
    } catch { viewLogin('That token didn’t work.'); }
  };
}

// How many cards Do next shows before the rest fold under "More" (a routine or shopping card counts as one).
const SHORT_LIST = 5;

async function viewDashboard({ refresh = true } = {}) {
  if (refresh || !state.dash) state.dash = await api('/api/dashboard');
  const d = state.dash;
  useSettings(d.settings);
  // An open routine's card sits on top of Do next (the app doesn't jump into the checklist).
  setBadge(d.pressing);
  // The API returns every available task; Do next shows the first SHORT_LIST cards and the rest wait under a closed
  // "More".
  const pool = [...d.next, ...d.more];
  const top = pool.slice(0, SHORT_LIST), rest = pool.slice(SHORT_LIST);
  const now = new Date();
  const time = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

  $app.innerHTML = `
    <header class="top home">
      <h1>Do next<small>${WD[d.now.weekday]} · ${time}</small></h1>
      <a class="icon-btn" href="#/inbox" aria-label="Inbox${d.inboxCount ? `, ${d.inboxCount} to sort` : ''}" title="Inbox"><span class="ico" aria-hidden="true">📥</span><span class="lbl">Inbox</span>${d.inboxCount ? `<span class="badge">${d.inboxCount}</span>` : ''}</a>
      <a class="icon-btn" href="#/leftovers" aria-label="Leftovers" title="Leftovers">🥡</a>
      ${d.critter ? critterButton(d.critter) : ''}
      <a class="icon-btn" href="/help" aria-label="Quick-add help">?</a>
    </header>
    <form class="quick find" id="find" role="search">
      <input id="find-box" type="search" placeholder="Search tasks…" autocomplete="off" enterkeyhint="search" aria-label="Search tasks" value="${esc(state.find.q)}">
      <button type="button" class="clear" id="find-clear" aria-label="Clear search" hidden>×</button>
      <div class="preview" id="find-hint"></div>
    </form>
    <div id="find-results"></div>
    <div id="home-lists">
    ${d.meal ? mealCard(d.meal) : ''}
    <section class="list">${top.map(t => card(t)).join('') || '<div class="empty">Nothing to do right now. 🎉</div>'}</section>
    ${section('More', rest, { open: false })}
    ${section('Later today', d.later, { open: sessionGet('later_open') === '1', key: 'later' })}
    ${section('Coming up this week', d.upcoming, { small: true })}
    ${section('Waiting on others', d.waiting, { small: true })}
    ${section('Waiting on another task', d.blocked, { small: true })}
    ${section('Not now', d.notNow, { small: true })}
    ${countdownLine(d.countdown)}
    </div>
    <footer class="foot" id="reminders"></footer>
    <p class="foot"><a class="link" href="#/settings">⚙️ Settings</a></p>
  `;
  renderReminders();
  swClear();
  const later = document.querySelector('details[data-key="later"]');
  if (later) later.ontoggle = () => sessionSet('later_open', later.open ? '1' : '0');

  homeSearch();
}

// The box at the top of Do next searches (help page "Search"). Adding happens on the Inbox page or with Siri.
async function homeSearch() {
  const box = document.getElementById('find-box'), hint = document.getElementById('find-hint');
  const clear = document.getElementById('find-clear');
  const $res = document.getElementById('find-results'), $lists = document.getElementById('home-lists');
  const show = async () => {
    const q = box.value.trim();
    state.find.q = box.value;
    clear.hidden = !box.value;
    $lists.hidden = !!q;
    // Under the box while it has focus and nothing is typed yet: what it does, and where adding went.
    hint.innerHTML = q ? '' : document.activeElement === box
      ? 'Searches titles and notes. To add a task, use <a href="#/inbox">📥 Inbox</a>. · <a href="#/all">All tasks</a> · <a href="#/routines">Routines</a>' : '';
    if (!q) { $res.innerHTML = ''; return; }
    if (!state.find.all) state.find.all = await api('/api/tasks?status=all');
    if (box.value.trim() === q) $res.innerHTML = resultsHtml(state.find.all, q);
  };
  box.oninput = show;
  box.onfocus = () => { state.find.all = null; show(); }; // fresh task list for each search
  box.onblur = () => setTimeout(() => { if (document.activeElement !== box) show(); }, 300); // after the tap lands, so nothing shifts under it
  box.onkeydown = e => { if (e.key === 'Escape') { box.value = ''; show(); } };
  document.getElementById('find').onsubmit = e => { e.preventDefault(); box.blur(); }; // Search key: put the keyboard away
  clear.onclick = () => { box.value = ''; show(); box.focus(); };
  if (box.value.trim()) { state.find.all = null; await show(); }
}

// Search: every word typed, in any order, somewhere in the title or notes. Active tasks and inbox first,
// then done and archived ones. Shared by the home-screen box and the #/search page.
function searchTasks(all, q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = all.filter(t => { const text = `${t.title}\n${t.notes || ''}`.toLowerCase(); return words.every(w => text.includes(w)); })
    .sort((a, b) => a.title.localeCompare(b.title));
  return {
    open: hits.filter(t => t.status === 'active' || t.status === 'inbox'),
    closed: hits.filter(t => t.status === 'done' || t.status === 'archived'),
  };
}
function resultsHtml(all, q) {
  const titles = new Map(all.map(t => [t.id, t.title]));
  const why = t => [t.status === 'inbox' ? 'inbox' : listWhy(t), ...(t.blocked_by || []).filter(b => titles.has(b)).map(b => `after “${titles.get(b)}”`)].filter(Boolean).join(' · ');
  const { open, closed } = searchTasks(all, q);
  return `<section class="list results">${open.map(t => card({ ...t, why: why(t) })).join('') || (closed.length ? '' : '<div class="empty">Nothing matches.</div>')}</section>
    ${closed.length ? `<h2>Done and archived</h2><section class="list results">${closed.map(t => card({ ...t, why: t.status === 'archived' ? 'archived' : why(t) }, { small: true })).join('')}</section>` : ''}`;
}

function section(title, items, { open = false, small = false, key = '' } = {}) {
  if (!items.length) return '';
  return `<details ${open ? 'open' : ''} class="${small ? 'small' : ''}"${key ? ` data-key="${key}"` : ''}>
    <summary><h2>${esc(title)} (${items.length})</h2></summary>
    <div class="list">${items.map(t => card(t, { small: false })).join('')}</div>
  </details>`;
}

async function viewList(status) {
  const isInbox = status === 'inbox';
  const tasks = await api(`/api/tasks?status=${status}`);
  if (!isInbox) tasks.sort((a, b) => a.title.localeCompare(b.title));
  const titles = new Map(tasks.map(t => [t.id, t.title]));
  const why = t => [listWhy(t), ...(t.blocked_by || []).filter(b => titles.has(b)).map(b => `after “${titles.get(b)}”`)].filter(Boolean).join(' · ');
  $app.innerHTML = `
    <header class="top">
      <a class="icon-btn" href="#/">‹ Back</a>
      <h1>${isInbox ? 'Inbox' : 'All tasks'}<small>${tasks.length} ${isInbox ? 'to sort' : status}</small></h1>
      ${isInbox ? '<a class="icon-btn" href="/help" aria-label="Quick-add help">?</a>' : '<a class="icon-btn" href="#/routines">Routines</a>'}
      <a class="icon-btn" href="${isInbox ? '#/new/inbox' : '#/new'}">＋ New</a>
    </header>
    ${isInbox ? `<form class="quick" id="capture">
        <input id="cap" placeholder="Capture to inbox…" autocomplete="off" enterkeyhint="done" aria-label="Capture to inbox">
        <div class="preview" id="cap-preview"></div>
      </form>
      <p class="hint" style="margin:0 4px 12px">Tap an item to give it a schedule, or tick it off if it’s already handled.</p>` : `
      <div class="seg" style="margin-bottom:10px">${['active', 'done', 'archived'].map(s => `<button data-status="${s}" aria-pressed="${s === status}">${s[0].toUpperCase() + s.slice(1)}</button>`).join('')}</div>
      <input class="search" id="search" placeholder="Search" aria-label="Search">`}
    <section class="list" id="items">${tasks.map(t => card({ ...t, why: why(t) })).join('') || '<div class="empty">Empty. Nice.</div>'}</section>`;
  // Capture box: same quick-add syntax as the dashboard, but files into the inbox (like Siri capture).
  const cap = document.getElementById('cap');
  if (cap) {
    const pv = document.getElementById('cap-preview');
    cap.value = sessionGet('cap_draft') || '';
    const showPreview = () => {
      sessionSet('cap_draft', cap.value);
      pv.textContent = cap.value.trim() ? describeParse(parseQuickAdd(cap.value, today(), SETTINGS)) : 'Jot it down now, sort it out later.';
    };
    cap.oninput = showPreview;
    showPreview();
    document.getElementById('capture').onsubmit = async e => {
      e.preventDefault();
      const text = cap.value.trim();
      if (!text) return;
      const t = await api('/api/capture', { method: 'POST', body: { text } });
      sessionSet('cap_draft', '');
      toast(`Captured “${t.title}”`);
      viewList('inbox');
    };
  }
  const search = document.getElementById('search');
  if (search) search.oninput = () => {
    const q = search.value.toLowerCase();
    for (const el of document.querySelectorAll('#items .card')) {
      el.hidden = !el.textContent.toLowerCase().includes(q);
    }
  };
  for (const b of document.querySelectorAll('[data-status]')) b.onclick = () => { location.hash = `#/all/${b.dataset.status}`; };
}

// Everything on the shopping list: what's ready to buy, then what isn't yet (snoozed, waiting, ...).
const flatDash = d => [...d.next, ...d.more].flatMap(t => (t.group ? t.items : [t]));
async function viewShopping() {
  state.dash = await api('/api/dashboard');
  const d = state.dash;
  const ready = flatDash(d).filter(isShopping);
  const notYet = [...d.later, ...d.upcoming, ...d.waiting, ...d.blocked, ...d.notNow].filter(isShopping);
  $app.innerHTML = `
    <header class="top">
      <a class="icon-btn" href="#/">‹ Back</a>
      <h1>Shopping<small>${ready.length} to buy</small></h1>
      <a class="icon-btn" href="#/new/shopping">＋ Add</a>
    </header>
    ${ready.length ? '<button class="btn wide" id="shop-later">📅 Look at these on…</button>' : ''}
    <section class="list">${ready.map(t => card(t, { hideTag: 'shopping' })).join('') || '<div class="empty">Nothing to buy right now.</div>'}</section>
    ${section('Not yet', notYet, { small: true })}
    ${SETTINGS.maybe_list_url ? `<a class="maybe" href="${esc(SETTINGS.maybe_list_url)}" target="_blank" rel="noopener">
      <b>Going shopping?</b> See if you also want any of these →<small>Maybe-buy list and gift ideas</small></a>` : ''}`;
  const later = document.getElementById('shop-later');
  if (later) later.onclick = () => openDaySheet({
    title: 'Look at the shopping list on…',
    note: `${ready.length === 1 ? 'This item leaves' : `All ${ready.length} items leave`} Do next until that morning. Anything you add to the list before then shows up as usual.`,
    async pick(day) {
      // Only what's on the list now: something added later is a new need and shows up as usual.
      const res = await Promise.allSettled(ready.map(t => api(`/api/tasks/${t.id}/snooze`, { method: 'POST', body: { until: day } })));
      const failed = res.filter(r => r.status === 'rejected').length;
      toast(failed ? `Couldn’t snooze ${failed} of ${ready.length}: ${res.find(r => r.reason).reason.message}` : `Shopping list back ${niceDate(day)}`);
      route();
    },
  });
}

// The Search page (help page "Search"); the box on Do next does the same, in place.
async function viewSearch() {
  const all = await api('/api/tasks?status=all');
  $app.innerHTML = `
    <header class="top">
      <a class="icon-btn" href="#/">‹ Back</a>
      <h1>Search</h1>
      <a class="icon-btn" href="#/all">All tasks</a>
      <a class="icon-btn" href="#/routines">Routines</a>
    </header>
    <input class="search" id="search" type="search" placeholder="Search titles and notes" aria-label="Search" value="${esc(sessionGet('search') || '')}">
    <div id="results"></div>`;
  const box = document.getElementById('search'), $res = document.getElementById('results');
  const show = () => {
    const q = box.value.trim();
    sessionSet('search', box.value);
    $res.innerHTML = q ? resultsHtml(all, q) : '';
  };
  box.oninput = show;
  show();
  box.focus();
}

// ---------- routines (README "Routines"; logic in lib/routines.js) ----------
function itemRow(t, done = false, nowHm = '', busy = false) {
  const meta = [t.from_routine && `<span class="from">still open from ${esc(t.from_routine)}</span>`, !done && t.owed_note && esc(t.owed_note),
    !done && t.check_at && t.check_at > nowHm && `reminds at ${esc(fmtTime(t.check_at))} if not done`].filter(Boolean).join(' · ');
  return `<div class="card${done ? ' ticked' : ''}${busy ? ' busy' : ''}" data-id="${t.id}">
    <button class="check" data-act="${done ? 'untick' : 'done'}" aria-label="${done ? 'Untick' : 'Done'}: ${esc(t.title)}">${done ? '✓' : ''}</button>
    <button class="body" data-act="${done ? 'edit' : 'menu'}">
      <span class="title">${esc(t.title)}</span>
      ${meta ? `<span class="meta">${meta}</span>` : ''}
    </button>
  </div>`;
}

// Rows in the order they had when the checklist was opened: ticking or unticking never moves anything, so
// rapid taps can't land on the wrong item. Ticked items drop to the bottom only on the next visit, or once
// the window has closed. New items (added meanwhile) go after the pinned ones.
function checklistRows(id, g, nowHm) {
  const open = g.state !== 'after';
  if (!open || state.pin?.id !== id) state.pin = null;
  const rows = new Map([...g.items.map(t => [t.id, [t, false]]), ...g.done.map(t => [t.id, [t, true]])]);
  const order = [...(state.pin?.order || []).filter(x => rows.has(x)), ...[...rows.keys()].filter(x => !state.pin?.order.includes(x))];
  if (open) state.pin = { id, order };
  return order.map(x => {
    const [t, done] = rows.get(x);
    const shown = state.ticking.has(x) ? state.ticking.get(x) : done;
    return itemRow(t, shown, nowHm, state.ticking.has(x));
  }).join('');
}

// While the checklist is open, redraw it when the routine's window closes so ticked items drop out of place.
function armClose(id, g) {
  clearTimeout(state.closeTimer);
  if (!g || g.state === 'after') return;
  const ms = new Date(g.closes) - Date.now();
  if (!(ms > 0 && ms < 864e5)) return;
  state.closeTimer = setTimeout(() => { if (location.hash.replace(/^#\/?/, '') === `routine/${id}`) route(); }, ms + 1000);
}

// A checklist tick or untick: the row flips in place right away and stays put; taps on it wait for the server.
function routineRow(id) {
  return location.hash.match(/^#?\/?routine\/\d+$/) && document.querySelector(`#items .card[data-id="${id}"]`);
}
function flipRow(el, ticked) {
  el.classList.toggle('ticked', ticked);
  el.classList.add('busy');
  const b = el.querySelector('.check');
  b.dataset.act = ticked ? 'untick' : 'done';
  b.textContent = ticked ? '✓' : '';
}

function reorderRow(t) {
  return `<div class="card reorder-row" data-id="${t.id}">
    <span class="handle" aria-hidden="true" title="Drag to move">☰</span>
    <span class="body"><span class="title">${esc(t.title)}</span><span class="meta">${esc(listWhy(t))}</span></span>
    <span class="updown"><button type="button" data-move="-1" aria-label="Move up: ${esc(t.title)}">↑</button><button type="button" data-move="1" aria-label="Move down: ${esc(t.title)}">↓</button></span>
  </div>`;
}

async function viewRoutine(id) {
  id = Number(id);
  const seq = ++state.routineSeq;
  const [d, r] = await Promise.all([api('/api/dashboard'), api(`/api/routines/${id}`)]);
  if (seq !== state.routineSeq) return;
  state.dash = d;
  const g = (d.routines || []).find(x => x.routine_id === id);
  const reorder = state.reorder === id;
  const when = fmtWindow(r.window_start, r.window_end);
  const nowHm = `${String(d.now.hour).padStart(2, '0')}:${String(d.now.minute).padStart(2, '0')}`;
  // Not on today: say when it's next on (its earliest item).
  const nextDay = r.items.map(t => (t.repeat === 'fixed' ? t.due_on : t.show_from)).filter(x => x && x > today()).sort()[0];
  const sub = reorder ? 'Reordering' : !g ? `${when} · nothing today` : g.left ? `${when} · ${g.left} of ${g.total} left` : `${when} · all done ✓`;
  const rows = reorder ? r.items.map(reorderRow).join('') : g ? checklistRows(id, g, nowHm) : '';
  if (!g || reorder) state.pin = null;
  armClose(id, g);
  $app.innerHTML = `
    <header class="top">
      <a class="icon-btn" href="#/">‹ Back</a>
      <h1>${esc(r.emoji ? `${r.emoji} ` : '')}${esc(r.name)}<small>${esc(sub)}</small></h1>
      <a class="icon-btn" href="#/routine/${id}/edit" aria-label="Edit routine" title="Edit routine">✎</a>
    </header>
    ${reorder ? '<p class="hint" style="margin:0 4px 12px">Drag ☰ (or use the arrows) to change the order. Every item is here, also ones that aren’t on today.</p>' : ''}
    <section class="list" id="items">${rows || `<div class="empty">${reorder || !r.items.length ? 'No items yet.' : `Nothing in this routine today.${nextDay ? ` Next on ${esc(niceDate(nextDay))}.` : ''}`}</div>`}</section>
    ${r.notes?.trim() && !reorder ? `<div class="routine-notes">${notesHtml(r.notes.trim())}</div>` : ''}
    <div class="actions" style="margin-top:16px">
      ${reorder ? '<button class="btn primary" data-r="done">Done</button>' : (r.items.length > 1 ? '<button class="btn" data-r="reorder">Reorder</button>' : '')}
      <a class="btn" href="#/new/routine/${id}">＋ Add item</a>
    </div>`;
  for (const b of document.querySelectorAll('[data-r]')) b.onclick = () => { state.reorder = b.dataset.r === 'reorder' ? id : null; state.pin = null; viewRoutine(id); };
  if (reorder) enableReorder(document.getElementById('items'), id);
}

// Reorder mode: drag rows by their handle (pointer events, so it works with touch), or tap the arrows.
function enableReorder(list, id) {
  const save = async () => {
    const ids = [...list.querySelectorAll('.card')].map(c => Number(c.dataset.id));
    try { await api(`/api/routines/${id}/order`, { method: 'PUT', body: { ids } }); } catch (e) { toast(`Couldn’t save the order: ${e.message}`); }
  };
  let drag = null;
  list.addEventListener('pointerdown', e => {
    const h = e.target.closest('.handle');
    if (!h) return;
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    drag = h.closest('.card');
    drag.classList.add('dragging');
  });
  list.addEventListener('pointermove', e => {
    if (!drag) return;
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('.card');
    if (!over || over === drag || over.parentNode !== list) return;
    const box = over.getBoundingClientRect();
    list.insertBefore(drag, e.clientY < box.top + box.height / 2 ? over : over.nextSibling);
  });
  const drop = () => {
    if (!drag) return;
    drag.classList.remove('dragging');
    drag = null;
    save();
  };
  list.addEventListener('pointerup', drop);
  list.addEventListener('pointercancel', drop);
  list.addEventListener('click', e => {
    const b = e.target.closest('[data-move]');
    if (!b) return;
    const row = b.closest('.card');
    const other = b.dataset.move === '-1' ? row.previousElementSibling : row.nextElementSibling;
    if (!other) return;
    b.dataset.move === '-1' ? list.insertBefore(row, other) : list.insertBefore(other, row);
    b.focus();
    save();
  });
}

async function viewRoutines() {
  const list = await api('/api/routines');
  $app.innerHTML = `
    <header class="top">
      <a class="icon-btn" href="#/all">‹ Back</a>
      <h1>Routines<small>Checklists for a time of day</small></h1>
      <a class="icon-btn" href="#/routine/new">＋ New</a>
    </header>
    <section class="list">${list.map(r => `<a class="card" href="#/routine/${r.id}">
        <span class="stack-icon" aria-hidden="true">${esc(r.emoji || '📋')}</span>
        <span class="body"><span class="title">${esc(r.name)}</span>
        <span class="meta">${esc(fmtWindow(r.window_start, r.window_end))} · ${r.item_count} item${r.item_count === 1 ? '' : 's'}${r.rolls_into ? ` · then ${esc(list.find(x => x.id === r.rolls_into)?.name || '')}` : ''}</span></span>
      </a>`).join('') || '<div class="empty">No routines yet.</div>'}</section>`;
}

async function viewRoutineEdit(id) {
  const [all, r] = await Promise.all([api('/api/routines'),
    id ? api(`/api/routines/${id}`) : { name: '', emoji: '', window_start: '', window_end: '', rolls_into: null, notes: '' }]);
  const others = all.filter(x => x.id !== Number(id));
  $app.innerHTML = `
    <header class="top">
      <a class="icon-btn" href="javascript:history.back()">‹ Back</a>
      <h1>${id ? 'Edit routine' : 'New routine'}</h1>
    </header>
    <form class="edit" id="redit">
      <div class="row">
        <label class="f" style="flex:3">Name<input name="name" value="${esc(r.name)}" required></label>
        <label class="f" style="flex:1">Icon<input name="emoji" value="${esc(r.emoji)}" placeholder="🌙" maxlength="8"></label>
      </div>
      <div class="row">
        <label class="f">From<input type="time" name="window_start" value="${esc(r.window_start)}" required></label>
        <label class="f">Until<input type="time" name="window_end" value="${esc(r.window_end)}" required></label>
      </div>
      <p class="hint">Shows as one checklist during these hours (same day). It never notifies; items with their own reminder time do. Which days it’s on comes from its items’ schedules.</p>
      <label class="f">Then<select name="rolls_into">
        <option value="">Nothing (it just ends)</option>
        ${others.map(x => `<option value="${x.id}" ${r.rolls_into === x.id ? 'selected' : ''}>Unfinished items can move to ${esc(x.name)}</option>`).join('')}
      </select></label>
      <p class="hint">Each item decides whether it moves on (“If not done by the end” on its edit screen).</p>
      <label class="f">Notes<textarea name="notes" rows="4" placeholder="Shown under the checklist">${esc(r.notes)}</textarea></label>
      <div class="actions">
        <button class="btn primary">Save</button>
        ${id ? '<button type="button" class="btn danger" id="rdelete">Delete</button>' : ''}
      </div>
    </form>`;
  document.getElementById('redit').onsubmit = async e => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    body.rolls_into = body.rolls_into ? Number(body.rolls_into) : null;
    try {
      const saved = id ? await api(`/api/routines/${id}`, { method: 'PATCH', body }) : await api('/api/routines', { method: 'POST', body });
      toast('Saved');
      location.replace(`#/routine/${saved.id}`);
    } catch (err) { toast(err.message); }
  };
  document.getElementById('rdelete')?.addEventListener('click', async () => {
    if (!confirm(`Delete the routine “${r.name}”? Its items stay as ordinary tasks.`)) return;
    await api(`/api/routines/${id}`, { method: 'DELETE' });
    toast('Deleted');
    location.replace('#/routines');
  });
}

async function untick(id) {
  const row = routineRow(id);
  if (row) { flipRow(row, false); state.ticking.set(Number(id), false); }
  try {
    await api(`/api/tasks/${id}/untick`, { method: 'POST' });
  } catch (e) { toast(e.message); }
  state.ticking.delete(Number(id));
  route();
}

function listWhy(t) {
  const hours = t.window_start ? ' ' + fmtWindow(t.window_start, t.window_end) : '';
  if (t.repeat === 'flex') return `every ${t.ideal_days}–${t.max_days} days${hours}${t.last_done ? ` · last ${niceDate(t.last_done)}` : ''}`;
  if (t.repeat === 'fixed') return `${describeRepeat(t)}${hours} · next ${niceDate(t.due_on)}`;
  if (t.status === 'done') return `done ${niceDate(t.last_done)}`;
  return [t.due_on && `pressing from ${niceDate(t.due_on)}`, hours && `only${hours}`].filter(Boolean).join(' · ');
}

async function viewEdit(id, tags = [], status = 'active', preset = {}) {
  const [t, active, inbox, routines] = await Promise.all([
    id ? api(`/api/tasks/${id}`) : { title: '', notes: '', tags, importance: 0, repeat: 'none', status, blocked_by: [], ...preset },
    api('/api/tasks?status=active'), api('/api/tasks?status=inbox'), api('/api/routines'),
  ]);
  let repeat = t.repeat;
  let routineId = t.routine_id || null;
  const loaded = { due_on: t.due_on, show_from: t.show_from };
  const months = new Set(monthList(t.months));
  // Tasks this one can wait for: anything still open except itself. Blockers that are already done aren't kept.
  const others = [...active, ...inbox].filter(x => x.id !== t.id).sort((a, b) => a.title.localeCompare(b.title));
  const titleOf = new Map(others.map(x => [x.id, x.title]));
  let blockedBy = (t.blocked_by || []).filter(b => titleOf.has(b));
  $app.innerHTML = `
    <header class="top">
      <a class="icon-btn" href="javascript:history.back()">‹ Back</a>
      <h1>${id ? (t.status === 'inbox' ? 'Sort inbox item' : 'Edit task') : (t.status === 'inbox' ? 'New inbox item' : 'New task')}</h1>
    </header>
    <form class="edit" id="edit">
      <label class="f">Title<input name="title" value="${esc(t.title)}" required></label>
      <div>
        <div class="seg" id="repeat">
          ${[['none', 'One-off'], ['fixed', 'Fixed schedule'], ['flex', 'Flexible chore']].map(([k, l]) => `<button type="button" data-r="${k}" aria-pressed="${k === repeat}">${l}</button>`).join('')}
        </div>
      </div>
      <div id="timing"></div>
      <div>
        <label class="f">Importance<select name="importance">
          ${IMPORTANCE.map(([v, l]) => `<option value="${v}" ${t.importance === v ? 'selected' : ''}>${l}</option>`).join('')}
        </select></label>
        <p class="hint" style="margin-top:4px">${IMPORTANCE_HINT}</p>
      </div>
      <div id="timing-shown" class="adv-list"></div>
      <div id="shown" class="adv-list"></div>
      <label class="f">Notes<textarea name="notes" rows="3">${esc(t.notes)}</textarea></label>
      <details id="more" class="more">
        <summary>More options <span id="more-names"></span></summary>
        <div class="adv-list">
          <div id="timing-more" class="adv-list"></div>
          <div id="more-body" class="adv-list"></div>
        </div>
      </details>
      <div class="actions">
        ${!id && t.status === 'inbox' ? '<button class="btn primary" data-save="inbox">Add to inbox</button><button class="btn" data-save="active">Add to list</button>'
          : t.status === 'inbox' ? '<button class="btn primary" data-save="active">Save &amp; move to list</button><button class="btn" data-save="inbox">Keep in inbox</button>'
          : `<button class="btn primary" data-save="${t.status === 'archived' || t.status === 'done' ? 'active' : t.status}">${t.status === 'done' || t.status === 'archived' ? 'Save &amp; reactivate' : 'Save'}</button>`}
        ${id && t.status !== 'archived' ? '<button type="button" class="btn" id="archive">Archive</button>' : ''}
        ${id ? '<button type="button" class="btn danger" id="delete">Delete</button>' : ''}
      </div>
    </form>`;

  // Less-used fields (help page "Task details"): each sits under "More options" unless it has a value,
  // in which case it shows above Notes, so nothing set on a task is hidden.
  const advHtml = ([, name, , html]) => `<div class="adv" data-name="${name}">${html}</div>`;
  const adv = [
    ['tags', 'tags', t.tags.length, `<div>
        <div class="f" style="margin-bottom:6px">Tags</div>
        <div class="chips" style="flex-wrap:wrap">${TAGS.map(k => `<button type="button" class="chip" data-tag="${k}" aria-pressed="${t.tags.includes(k)}">${TAG_LABELS[k]}</button>`).join('')}</div>
      </div>`],
    ['minutes', 'minutes', t.minutes, `<label class="f">Minutes<input name="minutes" type="number" inputmode="numeric" min="1" value="${t.minutes ?? ''}"></label>`],
    ['wait', 'wait for', blockedBy.length, `<div>
        <div class="f" style="margin-bottom:6px">Wait for</div>
        <div class="chips" id="blockers" style="flex-wrap:wrap"></div>
        <select id="add-blocker" aria-label="Add a task to wait for"></select>
        <p class="hint">Stays out of “Do next” until these are done.</p>
      </div>`],
    ['routine', 'routine', routineId, `<div>
        <label class="f">Routine<select name="routine_id" id="routine-sel">
          <option value="">None</option>
          ${routines.map(r => `<option value="${r.id}" ${routineId === r.id ? 'selected' : ''}>${esc(`${r.emoji ? r.emoji + ' ' : ''}${r.name}`)}</option>`).join('')}
        </select></label>
        <div id="routine-opts"></div>
      </div>`],
    ['season', 'season', months.size, `<div>
        <div class="f" style="margin-bottom:6px">Season</div>
        <div class="chips" id="months" style="flex-wrap:wrap">${MONTHS.map((m, i) => `<button type="button" class="chip" data-month="${i + 1}" aria-pressed="${months.has(i + 1)}">${m}</button>`).join('')}</div>
        <p class="hint">Only in these months; hidden the rest of the year. None picked = all year.</p>
      </div>`],
  ];
  document.getElementById('shown').innerHTML = adv.filter(a => a[2]).map(advHtml).join('');
  document.getElementById('more-body').innerHTML = adv.filter(a => !a[2]).map(advHtml).join('');
  const $more = document.getElementById('more');
  const moreNames = () => {
    const names = [...$more.querySelectorAll('.adv')].map(a => a.dataset.name);
    document.getElementById('more-names').textContent = names.length ? `· ${names.join(', ')}` : '';
    $more.hidden = !names.length;
  };

  const timing = document.getElementById('timing');
  const v = k => esc(t[k] ?? '');
  const hoursFields = () => (routineId ? '' : `
        <div class="row">
          <label class="f">Doable from<input type="time" name="window_start" value="${v('window_start')}"></label>
          <label class="f">Until<input type="time" name="window_end" value="${v('window_end')}"></label>
        </div>
        <p class="hint">${repeat === 'fixed'
          ? 'A window hides it until then and lets it quietly lapse afterwards, done or not. It reminds you when it opens.'
          : 'Only shows during these hours: before them it waits in “Later today”, after them it comes back the next day. Blank = any time.'}</p>`);
  const reminderField = () => (routineId ? '' : `<label class="f">Reminder<input type="datetime-local" name="remind_at" value="${v('remind_at')}"></label>`);
  const dateField = (name, label) => `<label class="f">${label}<input type="date" name="${name}" value="${v(name)}"></label>`;
  const renderTiming = () => {
    timing.innerHTML = {
      none: `
        ${dateField('due_on', 'Pressing from')}
        <p class="hint">No dates = it just floats in your list. “Pressing” pushes it up from that day.</p>`,
      fixed: `
        <div class="row">
          <label class="f">Every<input type="number" name="every_n" min="1" inputmode="numeric" value="${t.every_n ?? 1}"></label>
          <label class="f">&nbsp;<select name="every_unit">${['day', 'week', 'month', 'year'].map(u => `<option ${t.every_unit === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
        </div>
        <div>
          <div class="f" style="margin-bottom:6px">Only on</div>
          <div class="chips" id="days" style="flex-wrap:wrap">${DAY_ABBR.map((l, i) => `<button type="button" class="chip" data-day="${i}" aria-pressed="${(t.on_days || '').includes(String(i))}">${l}</button>`).join('')}</div>
        </div>
        <p class="hint">Pick days to repeat only on those (overrides “Every”). None = use “Every”.</p>
        <label class="f">Next on<input type="date" name="due_on" value="${v('due_on') || today()}" required></label>`,
      flex: `
        <div class="row">
          <label class="f">Show after (days)<input type="number" name="ideal_days" min="1" inputmode="numeric" value="${t.ideal_days ?? 7}" required></label>
          <label class="f">Pressing after (days)<input type="number" name="max_days" min="1" inputmode="numeric" value="${t.max_days ?? ''}" placeholder="2× show"></label>
        </div>
        <label class="f">Last done<input type="date" name="last_done" value="${v('last_done')}"></label>
        <p class="hint">Counted from when you last did it. Blank “last done” = shows up now.</p>`,
    }[repeat];
    const deadline = ['deadline', 'deadline', t.deadline, `${dateField('deadline', 'Deadline')}
        <p class="hint">Something real happens if it's missed. Outranks almost everything as it gets close.</p>`];
    const reminder = ['reminder', 'reminder', t.remind_at, reminderField()];
    const hours = ['hours', repeat === 'fixed' ? 'window' : 'doable hours', t.window_start, hoursFields()];
    const parts = {
      none: [deadline, ['hide', 'hide until', t.show_from, dateField('show_from', 'Hide until')], reminder, hours],
      fixed: [['early', 'show early', t.show_from && t.show_from !== t.due_on, `${dateField('show_from', 'Show from')}
        <p class="hint">Lets it appear a few days early (it keeps that lead each time). Blank = shows on the day.</p>`], deadline, reminder, hours],
      flex: [hours],
    }[repeat].filter(a => a[3]);
    document.getElementById('timing-shown').innerHTML = parts.filter(a => a[2]).map(advHtml).join('');
    document.getElementById('timing-more').innerHTML = parts.filter(a => !a[2]).map(advHtml).join('');
    moreNames();
  };
  const syncTiming = () => {
    for (const b of timing.querySelectorAll('[data-day]')) b.onclick = () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true');
    const ws = document.querySelector('#edit [name=window_start]'), rem = document.querySelector('#edit [name=remind_at]');
    if (ws && rem && repeat === 'fixed') {
      const upd = () => { rem.disabled = !!ws.value; rem.title = ws.value ? 'Window tasks remind when the window opens' : ''; };
      ws.oninput = upd;
      upd();
    }
  };
  renderTiming();
  syncTiming();

  // Routine item settings: what happens if it's still open at the end, and an optional check time.
  const $ropts = document.getElementById('routine-opts'), $rsel = document.getElementById('routine-sel');
  const renderRoutine = () => {
    const r = routines.find(x => x.id === routineId);
    if (!r) { $ropts.innerHTML = ''; return; }
    const next = routines.find(x => x.id === r.rolls_into);
    const carry = t.carry || 'lapse';
    $ropts.innerHTML = `<div class="row" style="margin-top:10px">
        <label class="f">If not done by ${esc(fmtTime(r.window_end))}<select name="carry">
          <option value="lapse" ${carry === 'lapse' ? 'selected' : ''}>Skip it (no biggie)</option>
          ${next ? `<option value="roll" ${carry === 'roll' ? 'selected' : ''}>Move to ${esc(next.name)}</option>` : ''}
          <option value="keep" ${carry === 'keep' ? 'selected' : ''}>Keep until done</option>
        </select></label>
        <label class="f">Remind if not done by<input type="time" name="check_at" value="${v('check_at')}"></label>
      </div>
      <div class="row" style="margin-top:10px">
        <label class="f">Before ${esc(fmtTime(r.window_start))}<select name="show_early">
          <option value="0" ${t.show_early ? '' : 'selected'}>Wait for the checklist</option>
          <option value="1" ${t.show_early ? 'selected' : ''}>Also on its own, until done</option>
        </select></label>
      </div>
      <p class="hint">Shows in the ${esc(r.name)} checklist (${esc(fmtWindow(r.window_start, r.window_end))}) instead of on its own; its schedule above picks the days. “Also on its own” keeps it on Do next until the checklist opens (e.g. brush teeth any time of day).${next ? ` “Move to ${esc(next.name)}” skips it if it’s still not done there.` : ''} “Keep” items left at the end show on Do next until done. Chores and one-offs always keep.</p>`;
  };
  $rsel.onchange = () => {
    Object.assign(t, collect());
    routineId = $rsel.value ? Number($rsel.value) : null;
    renderTiming();
    syncTiming();
    renderRoutine();
  };
  renderRoutine();
  for (const b of document.querySelectorAll('[data-month]')) b.onclick = () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true');

  const $blockers = document.getElementById('blockers'), $addBlocker = document.getElementById('add-blocker');
  const renderBlockers = () => {
    $blockers.innerHTML = blockedBy.map(b => `<button type="button" class="chip" aria-pressed="true" data-unblock="${b}" aria-label="Stop waiting for ${esc(titleOf.get(b))}">${esc(titleOf.get(b))} ✕</button>`).join('');
    $addBlocker.innerHTML = `<option value="">${blockedBy.length ? 'Also wait for…' : 'Add a task to wait for…'}</option>`
      + others.filter(x => !blockedBy.includes(x.id)).map(x => `<option value="${x.id}">${esc(x.title)}</option>`).join('');
    for (const b of $blockers.querySelectorAll('[data-unblock]')) b.onclick = () => { blockedBy = blockedBy.filter(x => x !== Number(b.dataset.unblock)); renderBlockers(); };
  };
  $addBlocker.onchange = () => { if ($addBlocker.value) blockedBy.push(Number($addBlocker.value)); renderBlockers(); };
  renderBlockers();

  for (const b of document.querySelectorAll('#repeat button')) b.onclick = () => {
    // keep what's typed so far when switching modes
    Object.assign(t, collect(), { repeat: b.dataset.r });
    repeat = b.dataset.r;
    for (const x of document.querySelectorAll('#repeat button')) x.setAttribute('aria-pressed', x === b);
    renderTiming();
    syncTiming();
  };
  for (const b of document.querySelectorAll('[data-tag]')) b.onclick = () => b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true');

  const form = document.getElementById('edit');
  // The notes box grows with its text (up to most of the screen), so long notes show whole while editing.
  const notesBox = form.elements.notes;
  const growNotes = () => { notesBox.style.height = 'auto'; notesBox.style.height = `${notesBox.scrollHeight + 2}px`; };
  notesBox.addEventListener('input', growNotes);
  growNotes();
  function collect() {
    const fd = new FormData(form);
    const out = { repeat, tags: [...document.querySelectorAll('[data-tag][aria-pressed="true"]')].map(b => b.dataset.tag), blocked_by: [...blockedBy] };
    for (const [k, val] of fd) out[k] = val;
    out.importance = Number(out.importance);
    if (repeat === 'fixed') out.on_days = [...document.querySelectorAll('[data-day][aria-pressed="true"]')].map(b => b.dataset.day).join('') || null;
    if (!out.window_start || !out.window_end) out.window_start = out.window_end = null;
    out.routine_id = routineId;
    if (!routineId) { out.carry = out.check_at = null; out.show_early = 0; }
    else { out.check_at = out.check_at || null; out.show_early = out.show_early === '1' ? 1 : 0; }
    out.months = [...document.querySelectorAll('[data-month][aria-pressed="true"]')].map(b => b.dataset.month).join(',') || null;
    // clear fields that don't apply to this repeat mode
    const keep = { none: ['due_on', 'deadline', 'show_from', 'remind_at'], fixed: ['every_n', 'every_unit', 'due_on', 'show_from', 'deadline', 'remind_at', 'on_days'], flex: ['ideal_days', 'max_days', 'last_done'] }[repeat];
    keep.push('window_start', 'window_end');
    for (const k of ['due_on', 'deadline', 'show_from', 'remind_at', 'every_n', 'every_unit', 'ideal_days', 'max_days', 'on_days', 'window_start', 'window_end']) {
      if (!keep.includes(k)) out[k] = null;
    }
    // A fixed repeat's "Show from" usually equals "Next on" and sits closed under More options: when it did,
    // it moves along with Next on, so changing the date doesn't leave a hidden early-show lead behind.
    if (repeat === 'fixed' && loaded.show_from && loaded.show_from === loaded.due_on && out.show_from === loaded.show_from) {
      out.show_from = out.due_on;
    }
    return out;
  }

  form.onsubmit = async e => {
    e.preventDefault();
    const body = { ...collect(), status: e.submitter?.dataset.save || 'active' };
    if (body.status === 'active' && t.status !== 'active') body.done_at = null;
    if (id) await api(`/api/tasks/${id}`, { method: 'PATCH', body });
    else await api('/api/tasks', { method: 'POST', body });
    toast('Saved');
    history.length > 1 ? history.back() : (location.hash = '#/');
  };
  document.getElementById('archive')?.addEventListener('click', async () => {
    await api(`/api/tasks/${id}`, { method: 'PATCH', body: { status: 'archived' } });
    toast('Archived');
    history.back();
  });
  document.getElementById('delete')?.addEventListener('click', async () => {
    if (!confirm(`Delete “${t.title}” for good?`)) return;
    await api(`/api/tasks/${id}`, { method: 'DELETE' });
    toast('Deleted');
    history.back();
  });
}

// ---------- actions ----------
let toastTimer;
function toast(msg, action, sub = '') {
  clearTimeout(toastTimer);
  $toast.innerHTML = `<span>${esc(msg)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
  $toast.hidden = false;
  if (action) $toast.querySelector('button').onclick = () => { $toast.hidden = true; action.run(); };
  toastTimer = setTimeout(() => { $toast.hidden = true; }, action ? 7000 : 2500);
}

async function complete(id, date) {
  const row = routineRow(id);
  if (row) { flipRow(row, true); state.ticking.set(Number(id), true); }
  else document.querySelector(`.card[data-id="${id}"]`)?.classList.add('gone');
  let r;
  try {
    r = await api(`/api/tasks/${id}/complete`, { method: 'POST', body: date ? { date } : {} });
  } catch (e) {
    if (row) { state.ticking.delete(Number(id)); toast(`Couldn’t tick it off: ${e.message}`); route(); return; }
    throw e;
  }
  state.ticking.delete(Number(id));
  swClear(Number(id));
  const w = r.reward;
  const sub = [w?.levelUp && !w.hatched && !w.evolved && `Level ${w.critter.level}!`, w?.why].filter(Boolean).join(' · ');
  toast(`Done: ${r.task.title}${w ? ` · +${w.xp} XP` : ''}`, {
    label: 'Undo',
    run: async () => { await api(`/api/completions/${r.completionId}/undo`, { method: 'POST' }); route(); },
  }, sub);
  setTimeout(route, 250);
  if (w && (w.hatched || w.evolved || w.graduated)) setTimeout(() => openCritter(w), 700);
}

function dashTask(id) {
  const d = state.dash;
  const all = d ? [...d.next, ...d.more, ...d.later, ...d.upcoming, ...d.waiting, ...d.blocked, ...d.notNow].flatMap(t => (t.group ? t.items : [t])) : [];
  return all.find(x => String(x.id) === String(id));
}

// After a reminder tap: the task's tap menu if it's on the dashboard, its routine if it's a routine item,
// otherwise (already done, lapsed) just the start page.
async function openFromPush(id) {
  if (dashTask(id)) return openMenu(id);
  const t = await api(`/api/tasks/${id}`).catch(() => null);
  if (t?.routine_id && t.status === 'active') location.hash = `#/routine/${t.routine_id}`;
}

// A task link (#/task/<id>, e.g. from a notes app) opens what tapping the task opens: the start page with its tap
// menu up, even for a task that isn't on Do next right now. An open routine item opens its routine; a done or
// archived one, or anything without a menu, opens the editor (#/task/<id>/edit, also the menu's "Edit…").
async function openTaskLink(id) {
  history.replaceState(null, '', location.pathname + '#/');
  await viewDashboard();
  if (dashTask(id)) return openMenu(id);
  const t = await api(`/api/tasks/${id}`).catch(() => null);
  if (!t) return toast('That task doesn’t exist any more');
  if (t.routine_id && t.status === 'active') location.hash = `#/routine/${t.routine_id}`;
  else if (t.status === 'active' || t.status === 'inbox') openMenu(id, t);
  else location.hash = `#/task/${id}/edit`;
}

function openMenu(id, task) {
  if (id === 'shopping') { location.hash = '#/shopping'; return; }
  if (String(id).startsWith('routine-')) { location.hash = `#/routine/${String(id).slice(8)}`; return; }
  const t = task || dashTask(id);
  if (!t || !location.hash.match(/^#?\/?(shopping|routine\/\d+)?$/)) { location.hash = `#/task/${id}/edit`; return; }
  const yest = addDays(today(), -1);
  const snoozes = snoozeOptions(new Date());
  $sheet.innerHTML = `<h3>${esc(t.title)}</h3>
    ${sheetNotes(t.notes)}
    <button class="sheet-btn primary" data-m="done">✓ Done</button>
    ${t.repeat === 'flex' ? '<button class="sheet-btn" data-m="yesterday">Did it yesterday</button>' : ''}
    ${t.owed ? givePartBox(t) : ''}
    <div class="sheet-snooze" role="group" aria-labelledby="snooze-lbl">
      <div class="lbl" id="snooze-lbl">Snooze</div>
      <div class="opts">${snoozes.map((s, i) => `<button data-s="${i}">${esc(s.label)}${s.at ? `<small>${esc(s.at)}</small>` : ''}</button>`).join('')}<button data-pick>Pick a day…</button></div>
      ${dayPicker()}
    </div>
    <button class="sheet-btn" data-m="edit">Edit…</button>
    <button class="sheet-btn" data-m="close">Cancel</button>`;
  $sheet.showModal();
  fitNotes();
  $sheet.onclick = async e => {
    if (e.target === $sheet) return $sheet.close();
    if (e.target.closest('.sheet-notes a, .sheet-links a')) return; // links open in a new tab; the menu stays
    if (e.target.closest('[data-more-notes]')) return showAllNotes();
    if (e.target.closest('[data-give]')) return revealGivePart(t);
    if (e.target.closest('[data-pick]')) return revealDayPicker(async day => {
      try {
        await api(`/api/tasks/${id}/snooze`, { method: 'POST', body: { until: day } });
        toast(`Back ${niceDate(day)}`);
      } catch (err) { toast(`Couldn’t snooze it: ${err.message}`); }
      route();
    });
    const btn = e.target.closest('[data-m], [data-s]');
    if (!btn) return;
    $sheet.close();
    const m = btn.dataset.m;
    if (m === 'done') complete(id);
    if (m === 'yesterday') complete(id, yest);
    if (btn.dataset.s) {
      const s = snoozes[btn.dataset.s];
      await api(`/api/tasks/${id}/snooze`, { method: 'POST', body: { until: s.until } });
      toast(s.toast);
      route();
    }
    if (m === 'edit') location.hash = `#/task/${id}/edit`;
  };
}

// Notes in the tap menu: the first several lines, then "Show all notes" when there's more (the whole menu
// scrolls then, never a small box inside it). Every link also gets a button under the notes, so a link
// near the end of long notes can't be missed; in the text a bare URL shows as its site name.
function sheetNotes(notes) {
  const n = notes?.trim();
  if (!n) return '';
  const links = noteLinks(n);
  return `<div class="sheet-notes clamped">${notesHtml(n, { short: true })}</div>
    <button class="more-notes" data-more-notes hidden>Show all notes ▾</button>
    ${links.length ? `<div class="sheet-links">${links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener" title="${esc(l.url)}">🔗 ${esc(l.label)}</a>`).join('')}</div>` : ''}`;
}
function fitNotes() {
  const box = $sheet.querySelector('.sheet-notes');
  if (!box) return;
  if (box.scrollHeight > box.clientHeight + 2) $sheet.querySelector('[data-more-notes]').hidden = false;
  else box.classList.remove('clamped');
}
function showAllNotes() {
  $sheet.querySelector('.sheet-notes').classList.remove('clamped');
  $sheet.querySelector('[data-more-notes]').hidden = true;
}

// "Gave part…" on an amount that adds up (lib/accrue.js), e.g. $5 of the $10 allowance owed. Giving all of
// it is the same as ✓ Done; a part payment is undone from the toast by putting the old values back.
function givePartBox(t) {
  return `<button class="sheet-btn" data-give>Gave part…</button>
  <div class="pick-day give-part" hidden>
    <label class="f">Amount given (of ${esc(money(t.owed))})<input type="number" id="give-amt" min="0.01" step="0.01" inputmode="decimal"></label>
    <button class="btn primary" id="give-go">Save</button>
  </div>`;
}
function revealGivePart(t) {
  const box = $sheet.querySelector('.give-part'), input = $sheet.querySelector('#give-amt');
  box.hidden = false;
  $sheet.querySelector('[data-give]').hidden = true;
  input.focus();
  $sheet.querySelector('#give-go').onclick = async () => {
    const amount = Number(input.value);
    if (!(amount > 0)) { input.focus(); return; }
    $sheet.close();
    let r;
    try { r = await api(`/api/tasks/${t.id}/give`, { method: 'POST', body: { amount } }); }
    catch (err) { toast(`Couldn’t save it: ${err.message}`); route(); return; }
    if (r.full) {
      swClear(t.id);
      toast(`Gave ${money(r.given)}, all paid ✓`, { label: 'Undo', run: async () => { await api(`/api/completions/${r.completionId}/undo`, { method: 'POST' }); route(); } });
    } else {
      toast(`Gave ${money(r.given)} · ${money(r.owed)} still owed`, { label: 'Undo', run: async () => { await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: r.prev }); route(); } });
    }
    route();
  };
}

// "Pick a day…": a date field that appears under the snooze choices; the task is back that morning.
function dayPicker() {
  return `<div class="pick-day" hidden>
    <label class="f">Back on the morning of<input type="date" id="pick-day" min="${addDays(today(), 1)}" value="${addDays(today(), 2)}"></label>
    <button class="btn primary" id="pick-go">Snooze</button>
  </div>`;
}
function revealDayPicker(onPick) {
  const box = $sheet.querySelector('.pick-day'), input = $sheet.querySelector('#pick-day');
  box.hidden = false;
  input.focus();
  $sheet.querySelector('#pick-go').onclick = e => {
    e.stopPropagation();
    if (!input.value || input.value <= today()) { toast('Pick a day after today'); input.focus(); return; }
    $sheet.close();
    onPick(input.value);
  };
}
// A sheet of day choices (Tomorrow, Saturday, Next week, Pick a day…) for snoozing several tasks at once.
function openDaySheet({ title, note, pick }) {
  const sat = addDays(today(), ((6 - new Date().getDay() + 7) % 7) || 7);
  const opts = [['Tomorrow', addDays(today(), 1)], [`Saturday`, sat], ['Next week', addDays(today(), 7)]]
    .filter(([, d], i, a) => a.findIndex(x => x[1] === d) === i);
  const md = d => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  $sheet.innerHTML = `<h3>${esc(title)}</h3>
    <div class="sheet-snooze">
      <div class="opts">${opts.map(([l, d]) => `<button data-day="${d}">${esc(l)}<small>${esc(md(d))}</small></button>`).join('')}<button data-pick>Pick a day…</button></div>
      ${dayPicker()}
    </div>
    ${note ? `<p class="sheet-note">${esc(note)}</p>` : ''}
    <button class="sheet-btn" data-m="close">Cancel</button>`;
  $sheet.showModal();
  $sheet.onclick = e => {
    if (e.target === $sheet || e.target.closest('[data-m="close"]')) return $sheet.close();
    if (e.target.closest('[data-pick]')) return revealDayPicker(pick);
    const b = e.target.closest('[data-day]');
    if (b) { $sheet.close(); pick(b.dataset.day); }
  };
}

// Snooze choices for the tap menu, from the device's clock. Timed ones are local 'YYYY-MM-DDTHH:MM'.
function snoozeOptions(now) {
  const pad = n => String(n).padStart(2, '0');
  const stamp = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const clock = d => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(':00 ', ' ');
  const timed = (label, d) => ({ label, at: clock(d), until: stamp(d), toast: `Back at ${clock(d)}` });
  const opts = [1, 3].map(h => timed(`${h} hour${h > 1 ? 's' : ''}`, new Date(now.getTime() + h * 3600000)));
  // After work: Mon–Thu workdays end at 5 PM (the weekly rhythm in rank.js). Offered until 4:30 so it isn't a near-no-op.
  const day = now.getDay(), mins = now.getHours() * 60 + now.getMinutes();
  if (day >= 1 && day <= 4 && mins < 16 * 60 + 30) {
    const five = new Date(now); five.setHours(17, 0, 0, 0);
    opts.push(timed('After work', five));
  }
  opts.push({ label: 'Tomorrow', until: addDays(today(), 1), toast: 'See you tomorrow' });
  opts.push({ label: 'Next week', until: addDays(today(), 7), toast: 'Snoozed a week' });
  return opts;
}

$app.addEventListener('click', e => {
  if (e.target.closest('[data-critter]')) return openCritter();
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  if (btn.dataset.act === 'meal-open') { location.hash = '#/leftovers'; return; }
  if (btn.dataset.act === 'meal-dismiss') {
    const el = btn.closest('.card');
    el.classList.add('gone');
    api('/api/meal/dismiss', { method: 'POST', body: { kind: el.dataset.meal } })
      .then(() => setTimeout(() => el.remove(), 250), e => { el.classList.remove('gone'); toast(`Couldn’t hide it: ${e.message}`); });
    return;
  }
  const id = btn.closest('.card')?.dataset.id;
  const act = btn.dataset.act; // read once: a checklist tick flips the row's data-act in place
  if (act === 'done') complete(id);
  if (act === 'menu') {
    // A search result on Do next opens the same tap menu, even when it isn't on Do next right now.
    const hit = btn.closest('#find-results') && state.find.all?.find(t => String(t.id) === String(id));
    if (!hit || dashTask(id)) openMenu(id);
    else if (hit.routine_id && hit.status === 'active') location.hash = `#/routine/${hit.routine_id}`;
    else if (hit.status === 'active' || hit.status === 'inbox') openMenu(id, hit);
    else location.hash = `#/task/${id}/edit`;
  }
  if (act === 'untick') untick(id);
  if (act === 'edit') location.hash = `#/task/${id}/edit`;
});

// ---------- leftovers (public/leftovers-help.html; server: src/leftovers.js) ----------
function describeLeftover(p) {
  if (!p.name) return 'Type what it is, and the day it was made if it isn’t today.';
  const n = ageDays(p.made_on, today());
  const when = n === 0 ? 'from today' : n === 1 ? 'from yesterday' : `from ${WD[new Date(p.made_on + 'T12:00:00').getDay()]} (${n} days ago)`;
  return `${p.name} · ${when}`;
}

function rewardToast(msg, w, undo) {
  toast(`${msg}${w ? ` · +${w.xp} XP` : ''}`, undo && { label: 'Undo', run: undo },
    w?.levelUp && !w.hatched && !w.evolved ? `Level ${w.critter.level}!` : '');
  if (w && (w.hatched || w.evolved || w.graduated)) setTimeout(() => openCritter(w), 700);
}

async function viewLeftovers() {
  const list = await api('/api/leftovers');
  $app.innerHTML = `
    <header class="top">
      <a class="icon-btn" href="#/">‹ Back</a>
      <h1>Leftovers<small>${list.length ? `${list.length} in the fridge` : 'fridge is clear'}</small></h1>
      <a class="icon-btn" href="/leftovers-help" aria-label="Leftovers help">?</a>
    </header>
    <form class="quick" id="lo-add">
      <input id="lo-qa" placeholder="Add leftovers…" autocomplete="off" enterkeyhint="done" aria-label="Add leftovers">
      <div class="preview" id="lo-preview"></div>
    </form>
    <section class="list">${list.map(l => `<div class="card leftover ${l.old ? 'pressing' : ''}" data-lo="${l.id}">
        <button class="body" data-lo-act="edit" aria-label="Fix ${esc(l.name)}">
          <span class="title">${esc(l.name)}</span>
          <span class="meta">${l.old ? '<span class="why">probably throw out</span> · ' : ''}${esc(l.age)}</span>
        </button>
        <button class="btn gone-btn" data-lo-act="gone" aria-label="${esc(l.name)} is gone">Gone</button>
      </div>`).join('') || '<div class="empty">No leftovers.</div>'}</section>`;

  const qa = document.getElementById('lo-qa'), pv = document.getElementById('lo-preview');
  qa.value = sessionGet('lo_draft') || '';
  const showPreview = () => { sessionSet('lo_draft', qa.value); pv.textContent = describeLeftover(parseLeftover(qa.value, today())); };
  qa.oninput = showPreview;
  showPreview();
  document.getElementById('lo-add').onsubmit = async e => {
    e.preventDefault();
    if (!qa.value.trim()) return;
    try {
      const r = await api('/api/leftovers', { method: 'POST', body: { text: qa.value } });
      qa.value = '';
      sessionSet('lo_draft', '');
      rewardToast(`Added “${r.leftover.name}”`, r.reward, async () => { await api(`/api/leftovers/${r.leftover.id}`, { method: 'DELETE' }); route(); });
      viewLeftovers();
    } catch (err) { toast(err.message); }
  };

  for (const el of document.querySelectorAll('[data-lo]')) {
    const l = list.find(x => String(x.id) === el.dataset.lo);
    el.querySelector('[data-lo-act="gone"]').onclick = async () => {
      el.classList.add('gone');
      try {
        const r = await api(`/api/leftovers/${l.id}/gone`, { method: 'POST' });
        rewardToast(`Gone: ${l.name}`, r.reward, async () => { await api(`/api/leftovers/${l.id}/restore`, { method: 'POST' }); route(); });
      } catch (err) { toast(err.message); }
      setTimeout(route, 250);
    };
    el.querySelector('[data-lo-act="edit"]').onclick = () => editLeftover(l);
  }
}

function editLeftover(l) {
  $sheet.innerHTML = `<form class="edit" id="lo-edit">
    <h3>Fix leftover</h3>
    <label class="f">Name<input name="name" value="${esc(l.name)}" required></label>
    <label class="f">Made on<input type="date" name="made_on" value="${esc(l.made_on)}" max="${today()}" required></label>
    <div class="actions">
      <button class="btn primary">Save</button>
      <button type="button" class="btn" data-cancel>Cancel</button>
    </div>
  </form>`;
  $sheet.onclick = e => { if (e.target === $sheet || e.target.closest('[data-cancel]')) $sheet.close(); };
  $sheet.showModal();
  document.getElementById('lo-edit').onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api(`/api/leftovers/${l.id}`, { method: 'PATCH', body: { name: fd.get('name'), made_on: fd.get('made_on') } });
      $sheet.close();
      toast('Saved');
      route();
    } catch (err) { toast(err.message); }
  };
}

// ---------- critter ----------
// The little critter the owner raises by doing tasks (rewards: lib/xp.js, server: src/critters.js).
const pct = c => (c.grown ? 100 : Math.round((100 * c.into) / c.need));
const critterTitle = c => (c.level === 0 ? 'A mysterious egg' : c.name);
const speciesName = c => (c.level === 0 ? '' : `${c.variant === 'rare' ? '✨ Rare ' : ''}${speciesOf(c.species).name}`);
const daysSince = d => (d ? Math.max(0, Math.round((Date.parse(today() + 'T12:00:00Z') - Date.parse(d + 'T12:00:00Z')) / 864e5)) : 0);
const daysText = n => (n === 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`);

// Header button: just the critter with a thin progress line under it.
function critterButton(c) {
  return `<button class="icon-btn critter" data-critter aria-label="${esc(critterTitle(c))}, ${pct(c)}% to the next level">
    <span class="critter-art bob">${spriteSvg(c.species, c.variant, c.level, 26)}</span>
    <span class="xpbar"><span style="width:${pct(c)}%"></span></span>
  </button>`;
}

/** Big view. `event` is a completion's reward when there's something to celebrate. */
async function openCritter(event) {
  const c = await api('/api/critter');
  const g = event?.graduated;
  const head = g ? `<div class="celebrate">🎉 ${esc(g.name)} is all grown up!</div>
      <p class="critter-note">After ${g.days} days with you, ${esc(g.name)} is heading out into the world. A new egg has arrived.</p>
      <div class="critter-big">${spriteSvg(g.species, g.variant, 'adult', 112)}</div>`
    : event?.hatched ? '<div class="celebrate">Your egg hatched!</div>'
    : event?.evolved ? `<div class="celebrate">${esc(c.name)} is growing up!</div>` : '';
  const recent = c.recent.length ? `<h4>Recent rewards</h4><ul class="xp-list">${c.recent.map(r => `<li><b>+${r.xp}</b> ${esc(r.task_title)}${r.why ? ` <span>${esc(r.why)}</span>` : ''}</li>`).join('')}</ul>` : '';
  // Growing up: every form it has had so far, oldest first. Only stages already reached come from the
  // server, so the ones still ahead stay a surprise (no placeholders either).
  const stages = c.level && c.stages?.length > 1 ? `<h4>Growing up</h4><div class="stages">${c.stages.map((s, i) => {
    const now = i === c.stages.length - 1;
    return `<div class="stage${now ? ' now' : ''}">${spriteSvg(c.species, c.variant, s.stage, 44)}
      <b>${s.level ? `Level ${s.level}` : 'Egg'}</b><small>${now ? 'now' : s.on ? esc(niceDate(s.on)) : ''}</small></div>`;
  }).join('')}</div>` : '';
  const alumni = c.alumni.length ? `<h4>Out in the world</h4><div class="alumni">${c.alumni.map(a => `<div class="alum">
      ${spriteSvg(a.species, a.variant, 'adult', 48)}
      <div><b>${esc(a.name)}</b> <span>${a.variant === 'rare' ? '✨ ' : ''}${esc(speciesOf(a.species).name)}</span>
      <small>Raised ${a.days} days · ${a.tasks} tasks${a.best ? ` · biggest: ${esc(a.best.title)} (+${a.best.xp})` : ''}</small>
      <span class="alum-stages">${stagesReached(MAX_LEVEL).map(s => spriteSvg(a.species, a.variant, s.stage, 22)).join('')}</span></div>
    </div>`).join('')}</div>` : '';
  const when = c.level ? `hatched ${daysText(daysSince(c.hatched_on))}` : `arrived ${daysText(c.days)}`;
  $critter.innerHTML = `${head}
    <div class="critter-big bob">${spriteSvg(c.species, c.variant, c.level, 176)}</div>
    <h3 class="critter-title">${esc(critterTitle(c))}${c.level ? ' <button class="link" data-rename aria-label="Rename">✎</button>' : ''}</h3>
    <p class="critter-note">${[speciesName(c), c.level ? `Level ${c.level} of ${MAX_LEVEL}` : 'It hatches at level 1', when].filter(Boolean).join(' · ')}</p>
    <div class="xpbar big"><span style="width:${pct(c)}%"></span></div>
    <p class="critter-note">${c.into} / ${c.need} XP · ${c.need - c.into} to ${c.level ? `level ${c.level + 1}` : 'hatching'}</p>
    ${stages}${recent}${alumni}
    <button class="btn" data-close style="width:100%;margin-top:14px">Close</button>`;
  if (!$critter.open) $critter.showModal();
  $critter.onclick = async e => {
    if (e.target === $critter || e.target.closest('[data-close]')) return $critter.close();
    if (e.target.closest('[data-rename]')) {
      const name = prompt('Name', c.name);
      if (name && name.trim()) { await api('/api/critter', { method: 'PATCH', body: { name } }); openCritter(); route(); }
    }
  };
}

// ---------- reminders (Web Push) ----------
// Ask the service worker to close expired window reminders (and a ticked-off task's reminder).
function swClear(taskId) {
  try { navigator.serviceWorker?.controller?.postMessage({ type: 'clear', taskId }); } catch { /* no SW */ }
}
// App-icon badge: pressing tasks (iPhone needs notifications allowed; Windows needs the installed app).
function setBadge(n) {
  try { (n > 0 ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.())?.catch(() => {}); } catch { /* unsupported */ }
}
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = /iPhone|iPad/.test(navigator.userAgent);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const deviceLabel = () => (isIOS ? 'iPhone' : /Windows/.test(navigator.userAgent) ? 'Windows' : /Android/.test(navigator.userAgent) ? 'Android' : 'Browser')
  + (/Edg\//.test(navigator.userAgent) ? ' Edge' : /Chrome\//.test(navigator.userAgent) && !isIOS ? ' Chrome' : '');

async function pushReg() {
  const reg = await navigator.serviceWorker.getRegistration();
  return reg?.active ? reg : navigator.serviceWorker.ready;
}

// Make sure the server has this device's subscription (and that it uses the server's current key).
async function syncSubscription({ create = false } = {}) {
  const { key } = await api('/api/push/key');
  const reg = await pushReg();
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options.applicationServerKey && b64u(sub.options.applicationServerKey) !== key) {
    await sub.unsubscribe();
    sub = null;
    create = true;
  }
  if (!sub && !create) return null;
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(key) });
  await api('/api/push/subscribe', { method: 'POST', body: { ...sub.toJSON(), label: deviceLabel() } });
  return sub;
}

// Christmas countdown (public/lib/countdown.js): days left and the on/off switch for the bedtime sign item,
// above the reminders line. While it's off, "Turn on" is only offered in the 55 days before Christmas.
function countdownLine(c) {
  if (!c || c.days <= 0) return '';
  if (c.on) return `<p class="foot countdown">🎄 ${c.days} day${c.days === 1 ? '' : 's'} until Christmas · <button class="link" data-countdown="off">Turn off</button></p>`;
  if (c.days > 55) return '';
  return `<p class="foot countdown">🎄 Christmas countdown is off · <button class="link" data-countdown="on">Turn on</button></p>`;
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-countdown]');
  if (!b) return;
  try {
    await api('/api/countdown', { method: 'POST', body: { on: b.dataset.countdown === 'on' } });
    toast(b.dataset.countdown === 'on' ? 'Christmas countdown on' : 'Christmas countdown off');
    route();
  } catch (err) {
    toast(`Couldn’t change the countdown: ${err.message}`);
  }
});

let pushSynced = false;
async function renderReminders() {
  const el = document.getElementById('reminders');
  if (!el) return;
  if (!pushSupported()) {
    el.innerHTML = isIOS && !standalone
      ? 'To get reminders, open TaskDash from its home-screen icon.'
      : 'This browser can’t show reminders.';
    return;
  }
  if (Notification.permission === 'denied') {
    el.innerHTML = 'Notifications are blocked for TaskDash. Allow them in your device’s settings to get reminders.';
    return;
  }
  let sub = null;
  try {
    if (Notification.permission === 'granted' && !pushSynced) { sub = await syncSubscription(); pushSynced = true; }
    else sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  } catch { /* server not set up or offline: show the button anyway */ }
  el.innerHTML = sub && Notification.permission === 'granted'
    ? `Reminders are on for this device · <button class="link" data-push="test">Send a test</button> · <button class="link" data-push="off">Turn off</button>`
    : `<button class="btn" data-push="on">Turn on reminders</button>`;
}

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-push]');
  if (!b) return;
  try {
    if (b.dataset.push === 'on') {
      // Ask right away, inside the tap: iPhone only allows the prompt from a direct user action.
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { toast('Notifications weren’t allowed'); return renderReminders(); }
      await syncSubscription({ create: true });
      pushSynced = true;
      toast('Reminders on');
    }
    if (b.dataset.push === 'off') {
      const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
      if (sub) {
        await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
        await sub.unsubscribe();
      }
      toast('Reminders off for this device');
    }
    if (b.dataset.push === 'test') {
      const results = await api('/api/push/test', { method: 'POST' });
      const ok = results.filter(r => r.status >= 200 && r.status < 300).length;
      toast(ok ? `Test sent to ${ok} device${ok > 1 ? 's' : ''}` : `Test failed: ${results.map(r => `${r.device} ${r.status} ${r.detail}`).join('; ') || 'no devices'}`);
    }
  } catch (err) {
    toast(`Couldn’t change reminders: ${err.message}`);
  }
  renderReminders();
});

// ---------- settings ----------
// Per-person values that stay out of the code (public/lib/settings.js, README "Settings").
async function viewSettings() {
  const s = await api('/api/settings');
  useSettings(s);
  const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  $app.innerHTML = `
    <header class="top">
      <a class="icon-btn" href="javascript:history.back()">‹ Back</a>
      <h1>Settings</h1>
    </header>
    <form class="edit" id="settings">
      <label class="f">Your name<input name="owner_name" value="${esc(s.owner_name)}" maxlength="40" autocomplete="off"></label>
      <p class="hint">Claude uses it when it talks about your list.</p>
      <label class="f">Partner’s name<input name="partner_name" value="${esc(s.partner_name)}" maxlength="40" autocomplete="off" placeholder="partner"></label>
      <p class="hint">Names the <b>${esc(partnerLabel(s))}</b> tag. Type <code>#partner</code>${s.partner_name ? ` or <code>#${esc(s.partner_name.toLowerCase().replace(/[^a-z]/g, ''))}</code>` : ''} to add it.</p>
      <label class="f">Maybe-buy list<input name="maybe_list_url" type="url" value="${esc(s.maybe_list_url)}" placeholder="https://…" autocomplete="off"></label>
      <p class="hint">A link to wants and gift ideas, shown at the bottom of Shopping. Blank = no link.</p>
      <label class="f">Time zone<input name="time_zone" value="${esc(s.time_zone)}" list="zones" placeholder="${esc(s.default_time_zone || here)}" autocomplete="off"></label>
      <datalist id="zones">${zones.map(z => `<option value="${esc(z)}">`).join('')}</datalist>
      <p class="hint">For dates, reminders and the weekly rhythm. Blank = ${esc(s.default_time_zone || 'the server’s')}.${here && here !== (s.time_zone || s.default_time_zone) ? ` This device is in ${esc(here)}.` : ''}</p>
      <div class="actions"><button class="btn primary">Save</button></div>
    </form>`;
  document.getElementById('settings').onsubmit = async e => {
    e.preventDefault();
    try {
      useSettings(await api('/api/settings', { method: 'PATCH', body: Object.fromEntries(new FormData(e.target)) }));
      state.dash = null;
      toast('Saved');
      history.length > 1 ? history.back() : (location.hash = '#/');
    } catch (err) { toast(err.message); }
  };
}

// ---------- routing ----------
async function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const pushed = !h && state.pushOpen;
  state.pushOpen = null;
  if (!h.startsWith('routine/')) state.reorder = null;
  if (h !== `routine/${state.pin?.id}`) state.pin = null;
  try {
    if (!state.settingsLoaded && h) { useSettings(await api('/api/settings')); state.settingsLoaded = true; }
    if (!h) { await viewDashboard(); if (pushed) await openFromPush(pushed); }
    else if (h === 'routines') await viewRoutines();
    else if (h === 'routine/new') await viewRoutineEdit(null);
    else if (/^routine\/\d+\/edit$/.test(h)) await viewRoutineEdit(h.split('/')[1]);
    else if (/^routine\/\d+$/.test(h)) await viewRoutine(h.split('/')[1]);
    else if (/^new\/routine\/\d+$/.test(h)) await viewEdit(null, [], 'active', { routine_id: Number(h.split('/')[2]), repeat: 'fixed', every_n: 1, every_unit: 'day' });
    else if (h === 'inbox') await viewList('inbox');
    else if (h === 'shopping') await viewShopping();
    else if (h === 'search') await viewSearch();
    else if (h === 'leftovers') await viewLeftovers();
    else if (h === 'settings') await viewSettings();
    else if (h.startsWith('all')) await viewList(h.split('/')[1] || 'active');
    else if (h === 'new') await viewEdit(null);
    else if (h === 'new/shopping') await viewEdit(null, ['shopping']);
    else if (h === 'new/inbox') await viewEdit(null, [], 'inbox');
    else if (/^task\/\d+\/edit$/.test(h)) await viewEdit(h.split('/')[1]);
    else if (/^task\/\d+$/.test(h)) await openTaskLink(h.split('/')[1]);
    else location.hash = '#/';
  } catch (e) {
    if (e instanceof AuthError) viewLogin();
    else $app.innerHTML = `<p class="error">Couldn’t load: ${esc(e.message)}</p><button class="btn" onclick="location.reload()">Retry</button>`;
  }
}

window.addEventListener('hashchange', route);
// Re-groom whenever the app comes back to the foreground (home-screen app resumes, tab refocuses).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') { state.find.hiddenAt = Date.now(); return; }
  // Back after a while: Do next again, not an old search (a quick trip to another app keeps it).
  if (state.find.hiddenAt && Date.now() - state.find.hiddenAt > 5 * 60e3) state.find.q = '';
  const h = location.hash.replace(/^#\/?/, '');
  if (!h) route(); else if (/^routine\/\d+$/.test(h) && state.reorder == null) route();
});
route();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
