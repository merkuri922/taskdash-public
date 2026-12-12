// Quick-add parser. Pulls tokens out of free text and leaves the rest as the title.
// public/help.html is the spec: change it first, then make this match (test/help.test.js checks its examples).
//   #tag / @tag             tags (low_energy, business_hours, evening, alone_time, waiting, ask_partner, claude, shopping, call, optional)
//   !! / ! / !fun #fun #want   most important / important / a "want" (low pressure); set importance, not tags
//   "..." (or curly quotes) kept in the title as typed, quotes dropped
//   10m / 1h / 90min        minutes
//   every 7-21 days         flexible chore: show after 7 days, pressing after 21
//   every 2 weeks / every month / every monday / daily weekly monthly yearly   fixed schedule
//   every sun-thu / every mon, wed, fri / every weekday / every weekend   fixed, only on those days
//   9-11pm / 9pm-11pm / from 8:30 to 10pm / between 9 and 11pm   window: only doable then
//                           (with a fixed repeat = a routine that lapses after the window;
//                           otherwise doable hours, never lapses). Tasks are one-off unless a repeat is given.
//   by <date> / due <date>  deadline (real consequence)
//   after <date>            don't show until then
//   <date> [at 3pm]         pressing from that date (+ reminder if a time is given)
// Dates: today, tomorrow/tmr, mon..sun, next mon, in 3 days/weeks, 11/30, nov 30, 30 nov, 2026-11-30
import { addDays, addMonths, weekdayOf } from './dates.js';
import { TAGS } from './rank.js';
import { partnerAliases } from './settings.js';

const WD = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WD_RE = '(?:sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day|nesday|rsday|urday|sday)?';
const MON_RE = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*';
const DATE_RE = `(?:today|tod|tomorrow|tmr|tmrw|(?:next\\s+)?${WD_RE}|in\\s+\\d+\\s+(?:days?|weeks?|months?)|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|${MON_RE}\\s+\\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}(?:st|nd|rd|th)?\\s+${MON_RE})`;
const TIME_RE = '(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?';

const TAG_ALIASES = {
  low: 'low_energy', lowenergy: 'low_energy', le: 'low_energy',
  bh: 'business_hours', businesshours: 'business_hours', business: 'business_hours',
  alone: 'alone_time', alonetime: 'alone_time', partner: 'ask_partner', wait: 'waiting', shop: 'shopping', phone: 'call', opt: 'optional',
};

/** A typed tag word to its tag. `extra` adds aliases (the partner's name, from settings). */
export function normTag(raw, extra = {}) {
  const k = raw.toLowerCase().replace(/[^a-z_]/g, '');
  const flat = k.replace(/_/g, '');
  return TAG_ALIASES[flat] || extra[flat] || TAGS.find(t => t.replace(/_/g, '') === flat) || k;
}

export function parseDate(s, today) {
  s = s.toLowerCase().trim().replace(/\s+/g, ' ');
  if (s === 'today' || s === 'tod') return today;
  if (/^(tomorrow|tmrw?)$/.test(s)) return addDays(today, 1);
  let m;
  if ((m = s.match(/^in (\d+) (day|week|month)s?$/))) {
    const n = +m[1];
    return m[2] === 'month' ? addMonths(today, n) : addDays(today, m[2] === 'week' ? 7 * n : n);
  }
  if ((m = s.match(/^(next )?([a-z]{3})[a-z]*$/)) && WD.includes(m[2])) {
    // "mon" and "next mon" both mean the next Monday after today.
    return addDays(today, (WD.indexOf(m[2]) - weekdayOf(today) + 7) % 7 || 7);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  let mon, day, year;
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/))) [mon, day, year] = [+m[1], +m[2], m[3]];
  else if ((m = s.match(/^([a-z]{3})[a-z]* (\d{1,2})/))) [mon, day] = [MON.indexOf(m[1]) + 1, +m[2]];
  else if ((m = s.match(/^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3})/))) [mon, day] = [MON.indexOf(m[2]) + 1, +m[1]];
  if (!mon) return null;
  const pad = n => String(n).padStart(2, '0');
  if (year) return `${year.length === 2 ? '20' + year : year}-${pad(mon)}-${pad(day)}`;
  let d = `${today.slice(0, 4)}-${pad(mon)}-${pad(day)}`;
  if (d < today) d = `${+today.slice(0, 4) + 1}-${pad(mon)}-${pad(day)}`;
  return d;
}

const wdIndex = w => WD.indexOf(w.toLowerCase().slice(0, 3));

// "sun-thu", "mon, wed and fri", "weekdays" -> '01234'-style digit set, or null.
export function parseDays(s) {
  s = s.toLowerCase().trim();
  if (/^weekdays?$/.test(s)) return '12345';
  if (/^weekends?$/.test(s)) return '06';
  const range = s.match(new RegExp(`^(${WD_RE})\\s*(?:-|–|to|through|thru)\\s*(${WD_RE})$`));
  if (range) {
    const out = [];
    for (let i = wdIndex(range[1]); ; i = (i + 1) % 7) { out.push(i); if (i === wdIndex(range[2])) break; }
    return [...out].sort().join('');
  }
  const parts = s.split(/\s*(?:,|&|\/|\band\b)\s*/).filter(Boolean);
  if (parts.length < 2 || !parts.every(p => new RegExp(`^${WD_RE}$`).test(p))) return null;
  return [...new Set(parts.map(wdIndex))].sort().join('');
}

// Hours of a "9-11pm" style range. A side without am/pm takes the other's, flipped if that would
// put the start after the end ("11-1pm" = 11am-1pm, "11-1am" = 11pm-1am). Null if it isn't a time range.
function parseRange(h1, m1, a1, h2, m2, a2) {
  if (!a1 && !a2 && !m1 && !m2) return null;
  const to24 = (h, a) => (a === 'pm' && h < 12 ? h + 12 : a === 'am' && h === 12 ? 0 : h);
  let s = +h1, e = +h2;
  if (s > 23 || e > 23 || (m1 && +m1 > 59) || (m2 && +m2 > 59)) return null;
  e = to24(e, a2 || a1);
  if (a1) s = to24(s, a1);
  else if (a2) { s = to24(s, a2); if (s > e) s = (s + 12) % 24; }
  const pad = n => String(n).padStart(2, '0');
  return [`${pad(s)}:${m1 || '00'}`, `${pad(e)}:${m2 || '00'}`];
}

function parseTime(h, min, ap) {
  let hour = +h;
  if (ap === 'pm' && hour < 12) hour += 12;
  if (ap === 'am' && hour === 12) hour = 0;
  if (hour > 23) return null;
  return `${String(hour).padStart(2, '0')}:${min || '00'}`;
}

/** `settings` (optional) adds the partner's name as a tag word. */
export function parseQuickAdd(text, today, settings) {
  const extra = partnerAliases(settings);
  const out = { tags: [] };
  // Quoted parts go into the title as typed: swap each for a private-use placeholder no rule matches.
  const quoted = [];
  // Only a quote that opens a word and closes one counts, so inch marks (2" pipe) and "" stay as typed.
  let s = ` ${text} `.replace(/(?<=\s)["“]([^"“”]+)["”](?=\s)/g, (_, q) => {
    quoted.push(q);
    return String.fromCharCode(0xE000 + quoted.length - 1);
  });
  const take = (re, fn) => { s = s.replace(re, (...a) => { fn(...a); return ' '; }); };

  take(/\s(?:!|[#@])(?:fun|want)(?=\s)/gi, () => { out.importance = -1; }); // importance, not a tag
  take(/\s[#@]([\w-]+)/g, (_, t) => out.tags.push(normTag(t, extra)));
  // With both typed, the higher one wins.
  take(/\s!!(?=\s)/g, () => { out.importance = 2; });
  take(/\s!(?=\s)/g, () => { out.importance = Math.max(out.importance ?? 1, 1); });
  // Windows before the minutes token. Day sets before the single-weekday "every".
  const T = '(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?';
  s = s.replace(new RegExp(`\\s(?:(?:from|between)\\s+)?${T}\\s*(?:-|–|to|and|until)\\s*${T}(?=\\s)`, 'gi'), (all, ...a) => {
    const w = parseRange(a[0], a[1], a[2]?.toLowerCase(), a[3], a[4], a[5]?.toLowerCase());
    if (!w) return all;
    [out.window_start, out.window_end] = w;
    return ' ';
  });
  const DAYS = `weekdays?|weekends?|${WD_RE}\\s*(?:-|–|to|through|thru)\\s*${WD_RE}|${WD_RE}(?:\\s*(?:,|&|/|\\band\\b)\\s*${WD_RE})+`;
  take(new RegExp(`\\severy\\s+(${DAYS})(?=\\s)`, 'gi'), (_, d) => {
    const days = parseDays(d);
    if (days) Object.assign(out, { repeat: 'fixed', every_n: 1, every_unit: 'week', on_days: days });
  });

  take(/\s(\d+)\s*(m|min|mins|h|hr|hrs)(?=\s)/gi, (_, n, u) => { out.minutes = /^h/i.test(u) ? +n * 60 : +n; });

  take(/\s(daily|weekly|monthly|yearly)(?=\s)/gi, (_, w) => {
    const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[w.toLowerCase()];
    Object.assign(out, { repeat: 'fixed', every_n: 1, every_unit: unit, due_on: today });
  });
  take(/\severy\s+(\d+)\s*-\s*(\d+)\s+days?(?=\s)/gi, (_, a, b) => {
    Object.assign(out, { repeat: 'flex', ideal_days: +a, max_days: +b });
  });
  take(new RegExp(`\\severy\\s+(?:(\\d+)\\s+)?(day|week|month|year|${WD_RE})s?(?=\\s)`, 'gi'), (_, n, u) => {
    u = u.toLowerCase();
    if (['day', 'week', 'month', 'year'].includes(u)) {
      Object.assign(out, { repeat: 'fixed', every_n: +(n || 1), every_unit: u, due_on: today });
    } else {
      const wd = parseDate(u, addDays(today, -1)); // next occurrence including today
      Object.assign(out, { repeat: 'fixed', every_n: +(n || 1), every_unit: 'week', due_on: wd });
    }
  });

  take(new RegExp(`\\s(?:by|due)\\s+(${DATE_RE})(?=\\s)`, 'gi'), (_, d) => { out.deadline = parseDate(d, today); });
  take(new RegExp(`\\s(?:after|start)\\s+(${DATE_RE})(?=\\s)`, 'gi'), (_, d) => { out.show_from = parseDate(d, today); });

  let time = null;
  take(new RegExp(`\\sat\\s+${TIME_RE}(?=\\s)`, 'gi'), (_, h, m, ap) => { time = parseTime(h, m, ap && ap.toLowerCase()); });
  take(new RegExp(`\\s(${DATE_RE})(?=\\s)`, 'i'), (_, d) => { out.due_on = parseDate(d, today); });
  if (time) {
    const day = out.due_on || today;
    out.remind_at = `${day}T${time}`;
    if (!out.due_on) out.due_on = day;
  }
  // A window on a fixed repeat is a routine that lapses; on a one-off or a chore it's doable hours.
  if (out.on_days && !out.due_on) {
    let d = today;
    while (!out.on_days.includes(String(weekdayOf(d)))) d = addDays(d, 1);
    out.due_on = d;
  }
  if (out.repeat === 'fixed' && !out.due_on) out.due_on = today;
  if (out.window_start && out.repeat === 'fixed') out.remind_at = `${out.due_on}T${out.window_start}`;
  if (out.repeat === 'fixed' && !out.show_from) out.show_from = out.due_on;

  out.title = s.replace(/[\uE000-\uE0FF]/g, c => quoted[c.charCodeAt(0) - 0xE000]).replace(/\s+/g, ' ').trim();
  return out;
}
