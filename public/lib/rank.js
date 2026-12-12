// Rule-based "what should I do next" ranking. Pure function: tasks + local time in,
// dashboard sections out. Each item carries a short `why` so the order is explainable.
// The weekly rhythm rules below are one person's; change them to fit yours.
import { addDays, daysBetween, fmtTime, fmtWindow } from './dates.js';
import { hasWindow, hoursState, isWindowTask, windowOf, windowState } from './schedule.js';
import { groupShopping } from './shopping.js';
import { buildGroups, dueDay, inSeason, placeItem } from './routines.js';

export const TAGS = ['low_energy', 'business_hours', 'evening', 'alone_time', 'waiting', 'ask_partner', 'claude', 'shopping', 'call', 'optional'];

const has = (t, tag) => t.tags.includes(tag);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const hhmm = now => `${now.date}T${String(now.hour).padStart(2, '0')}:${String(now.minute ?? 0).padStart(2, '0')}`;

export function inBusinessHours(now) {
  return now.weekday >= 1 && now.weekday <= 5 && now.hour >= 9 && now.hour < 17;
}

// Importance (public/help.html "How important is it?"): a flat lift, and how fast a task climbs once it's ready
// or late. Want/fun (-1) has its own time-of-week rules below.
const LIFT = { 2: 50, 1: 20 };
const CLIMB = { 2: 2, 1: 1.5 };
export const IMPORTANCE_LABEL = { 2: 'most important', 1: 'important' };

export function scoreTask(t, now) {
  const today = now.date;
  const why = [];
  let score = 0;
  let pressing = false;
  const climb = CLIMB[t.importance] || 1;

  if (has(t, 'optional')) {
    // A gentle nudge: never pressing from its dates and no climb for being overdue; ranks like an undated task.
    score += 20; // no reason text: the Optional tag already says it
  } else if (isWindowTask(t)) {
    // Only reaches scoring while its window is open: now or never.
    score += 100;
    pressing = true;
    why.push(`until ${fmtTime(t.window_end)}`);
  } else if (t.repeat === 'flex') {
    if (!t.last_done) {
      score += 30;
      why.push('never logged');
    } else {
      // Ready from ideal_days; climbs with how far along it is toward max_days, so 7–14 gets pushy sooner than 7–21.
      const since = daysBetween(t.last_done, today);
      const span = t.max_days - t.ideal_days;
      const along = span > 0 ? Math.min(Math.max((since - t.ideal_days) / span, 0), 1) : since >= t.ideal_days ? 1 : 0;
      score += 30 + 40 * along * climb;
      if (since >= t.max_days) {
        score += 40 + 5 * Math.min(since - t.max_days, 6) * climb;
        pressing = true;
      }
      why.push(`${plural(since, 'day')} since last (every ${t.ideal_days}–${t.max_days})`);
    }
  } else if (t.repeat === 'fixed') {
    score += 45;
    const over = t.due_on ? daysBetween(t.due_on, today) : 0;
    why.push(over > 0 ? `scheduled ${plural(over, 'day')} ago` : over === 0 ? 'scheduled today' : 'coming up');
    if (over >= 0) pressing = true;
    if (over > 0) score += 5 * Math.min(over, 6) * climb; // overdue repeats climb like one-offs
  } else {
    const age = t.created_at ? Math.max(0, daysBetween(t.created_at.slice(0, 10), today)) : 0;
    score += 15 + 10 * Math.min(age / 14, 1.5);
    if (t.due_on && t.due_on <= today) {
      const past = daysBetween(t.due_on, today);
      score += 40 + 5 * Math.min(past, 6) * climb;
      pressing = true;
      why.push(past ? `pressing for ${plural(past, 'day')}` : 'pressing today');
    }
  }

  if (t.deadline) {
    const d = daysBetween(today, t.deadline);
    if (d < 0) { score += 150; why.unshift(`DEADLINE PASSED ${plural(-d, 'day')} ago`); }
    else if (d === 0) { score += 130; why.unshift('deadline today'); }
    else if (d <= 2) { score += 90; why.unshift(`deadline in ${plural(d, 'day')}`); }
    else if (d <= 7) { score += 35; why.push(`deadline in ${d} days`); }
    else if (d <= 14) { score += 10; }
    if (d <= 2) pressing = true;
  }

  const friday = now.weekday === 5;
  const sunday = now.weekday === 0;
  const evening = now.hour >= 17;

  // Pressing from dates/deadlines only: business-hours tasks still wait in "Not now" for importance alone.
  const datePressing = pressing;
  if (t.importance > 0) {
    score += LIFT[t.importance] || 0;
    // Most important counts as pressing once it's ready: its date has come (or it has none). #optional never presses.
    const ready = !t.due_on || t.due_on <= today || t.repeat === 'flex';
    if (t.importance > 1 && ready && !has(t, 'optional')) pressing = true;
    why.splice(/deadline/i.test(why[0] || '') ? 1 : 0, 0, IMPORTANCE_LABEL[t.importance] || '');
  }
  if (t.importance < 0) {
    if (friday) { score += 10; why.push('Friday: fun day'); }
    else if (now.hour >= 20) { score += 0; }
    else score -= 15;
  }
  if (has(t, 'business_hours')) {
    if (now.weekday >= 1 && now.weekday <= 4 && now.hour === 12) { score += 25; why.push('lunch break: offices open'); }
    else if (friday && inBusinessHours(now)) { score += 15; why.push('offices open today'); }
  }
  if (has(t, 'evening')) score += evening ? 10 : -15;
  if (has(t, 'low_energy') && now.hour >= 20) score += 10;
  if (sunday && t.repeat === 'flex') score += 10;
  if (friday && t.repeat === 'flex' && !pressing) score -= 5;
  if (hasWindow(t) && !isWindowTask(t)) why.push(`until ${fmtTime(t.window_end)}`); // only scored inside its hours

  return { score: Math.round(score), pressing, datePressing, why: why.join(' · ') };
}

export function rank(tasks, now, { top = 5, routines = [] } = {}) {
  const today = now.date;
  const out = { now, next: [], more: [], later: [], waiting: [], blocked: [], notNow: [], upcoming: [], routines: [], inboxCount: 0 };
  const available = [];
  // Routine items (routines.js) gather into one checklist per routine instead of showing one by one.
  const byId = new Map(routines.map(r => [r.id, r]));
  const placed = [], ticked = [];
  // Dependencies: a task waits while any task in its blocked_by is still open (active or inbox).
  // Done, archived or deleted blockers don't count.
  const open = new Map(tasks.filter(t => t.status === 'active' || t.status === 'inbox').map(t => [t.id, t.title]));

  for (const t of tasks) {
    if (t.status === 'inbox') { out.inboxCount++; continue; }
    if (t.status !== 'active') continue;
    if (!inSeason(t, today)) continue; // seasonal: out of sight outside its months
    const blockers = (t.blocked_by || []).filter(id => open.has(id));
    if (blockers.length) {
      out.blocked.push({ ...t, why: `after “${blockers.map(id => open.get(id)).join('”, “')}”` });
      continue;
    }
    // snooze_until is a date (back that morning) or a local 'YYYY-MM-DDTHH:MM' ("snooze 1 hour").
    // Plain string order works for both: '2026-11-10' < '2026-11-10T15:00' < '2026-11-11'.
    const snoozed = t.snooze_until && t.snooze_until > hhmm(now);
    const later = t.show_from && t.show_from > today;
    let early = null; // a show_early routine item before its routine opens
    if (!snoozed && byId.has(t.routine_id)) {
      const due = dueDay(t, today);
      if (due > today) {
        if (t.last_done === today) ticked.push(t); // done today: shows ticked in its checklist
        continue; // not due: lives in its routine, not under "Coming up"
      }
      const p = placeItem(t, byId, hhmm(now));
      if (p.state === 'open' || p.state === 'before') { placed.push({ t, routine: p.routine }); continue; }
      if (p.state === 'gone') continue; // lapsed; the cron moves it to the next occurrence
      if (p.state === 'early') early = p.routine; // shown on its own until its routine opens
      // 'normal': a kept item missed earlier, on Do next like any task until it's done
    }
    if (snoozed || later) {
      const snoozeDay = snoozed ? t.snooze_until.slice(0, 10) : null;
      if (snoozed && !later && snoozeDay === today) {
        // Back later today: findable under "Later today" until then.
        out.later.push({ ...t, opens: t.snooze_until, why: `snoozed until ${fmtTime(t.snooze_until.slice(11))}` });
        continue;
      }
      const from = snoozed && (!later || snoozeDay > t.show_from) ? snoozeDay : t.show_from;
      if (from <= addDays(today, 7)) out.upcoming.push({ ...t, from, why: snoozed ? 'snoozed' : '' });
      continue;
    }
    const hours = hasWindow(t) ? fmtWindow(t.window_start, t.window_end) : '';
    if (isWindowTask(t) && t.due_on) {
      const st = windowState(t, hhmm(now));
      if (st === 'closed') continue; // lapsed; the cron moves it to the next occurrence
      if (st === 'before') {
        // Findable (to tick off early or edit) but out of the way until its window opens.
        if (t.due_on <= today) out.later.push({ ...t, opens: windowOf(t, t.due_on).start, why: hours });
        continue;
      }
    } else if (hasWindow(t)) {
      // Doable hours: before them it's under "Later today"; after them it waits for tomorrow.
      const h = hoursState(t, hhmm(now));
      if (h.state === 'before') { out.later.push({ ...t, opens: h.start, why: hours }); continue; }
      if (h.state === 'after') { out.upcoming.push({ ...t, from: h.start.slice(0, 10), why: `from ${fmtTime(t.window_start)}` }); continue; }
    }
    if (has(t, 'waiting')) { out.waiting.push({ ...t, why: 'waiting on someone' }); continue; }
    const s = scoreTask(t, now);
    if (early) {
      // Its routine is the real "by when", so it doesn't count toward the badge in the meantime.
      s.pressing = false;
      s.why = `or in ${early.name} from ${fmtTime(early.window_start)}`;
    }
    // Outside business hours it waits in "Not now". On weeknights a date or deadline still puts it on Do next;
    // on weekends it waits even when pressing.
    const weekend = now.weekday === 0 || now.weekday === 6;
    if (has(t, 'business_hours') && !inBusinessHours(now) && (weekend || !s.datePressing)) {
      out.notNow.push({ ...t, ...s, why: weekend && s.datePressing ? 'needs business hours (back Monday)' : 'needs business hours' });
      continue;
    }
    available.push({ ...t, ...s });
  }

  out.routines = buildGroups(routines, placed, ticked, hhmm(now));
  for (const g of out.routines) {
    if (!g.left) continue; // all ticked: nothing to show until tomorrow
    const r = g.routine;
    if (g.state === 'open') available.push({ ...g, score: 100, pressing: false, why: `until ${fmtTime(r.window_end)}` });
    if (g.state === 'before') out.later.push({ ...g, why: fmtWindow(r.window_start, r.window_end) });
  }

  // An open routine always leads Do next.
  const isRoutine = x => x.group === 'routine';
  available.sort((a, b) => isRoutine(b) - isRoutine(a) || b.score - a.score || (b.importance || 0) - (a.importance || 0) || a.title.localeCompare(b.title));
  // App-icon badge: pressing tasks only. Open window routines are "now or never", not overdue, so they don't count.
  out.pressing = available.filter(t => t.pressing && !isWindowTask(t)).length;
  const grouped = groupShopping(available);
  out.next = grouped.slice(0, top);
  out.more = grouped.slice(top);
  out.upcoming.sort((a, b) => a.from.localeCompare(b.from));
  out.blocked.sort((a, b) => a.title.localeCompare(b.title));
  out.later.sort((a, b) => a.opens.localeCompare(b.opens) || a.title.localeCompare(b.title));
  return out;
}
