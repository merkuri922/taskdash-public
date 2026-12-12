// Leftovers: the quick-add parser, ages, and the lunch / dinner cards. Runs in the browser and the Worker.
// public/leftovers-help.html is the spec (test/leftovers.test.js checks its examples).
import { addDays, addMonths, daysBetween, weekdayOf } from './dates.js';

export const OLD_DAYS = 8;           // from this age: "probably throw out", and its throw-out task appears
export const LEFTOVER_XP = 2;        // for each leftover added, and each one that's gone
export const LUNCH = [11, 14];       // card hours, local [from, until)
export const DINNER = [17, 19];

const WD = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WD_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WD_RE = '(?:sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day|nesday|rsday|urday|sday)?';
const MON_RE = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*';
const NUM = '(?:\\d+|an?|one|two|three|four|five|six|seven)';
const DATE_RE = `(?:today|tonight|yesterday|yest|last\\s+night|(?:last\\s+)?${WD_RE}|${NUM}\\s+(?:days?|weeks?)\\s+ago|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|${MON_RE}\\s+\\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}(?:st|nd|rd|th)?\\s+${MON_RE})`;
const TAIL = new RegExp(`(?:^|\\s+)(?:(?:from|on)\\s+)?(${DATE_RE})\\s*$`, 'i');
const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
const pad = n => String(n).padStart(2, '0');

/** A date phrase looking back from `today`, or null. Never later than today. */
export function pastDate(s, today) {
  s = s.toLowerCase().trim().replace(/\s+/g, ' ');
  if (s === 'today' || s === 'tonight') return today;
  if (/^(yesterday|yest|last night)$/.test(s)) return addDays(today, -1);
  let m;
  if ((m = s.match(/^(?:last )?([a-z]{3})[a-z]*$/)) && WD.includes(m[1])) {
    return addDays(today, -((weekdayOf(today) - WD.indexOf(m[1]) + 7) % 7)); // today counts
  }
  if ((m = s.match(/^(\S+) (day|week)s? ago$/))) {
    const n = WORDS[m[1]] ?? +m[1];
    return addDays(today, -(m[2] === 'week' ? 7 * n : n));
  }
  let y, mon, day;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/))) [y, mon, day] = [+m[1], +m[2], +m[3]];
  else if ((m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/))) [mon, day, y] = [+m[1], +m[2], m[3] && +(m[3].length === 2 ? '20' + m[3] : m[3])];
  else if ((m = s.match(/^([a-z]{3})[a-z]* (\d{1,2})/))) [mon, day] = [MON.indexOf(m[1]) + 1, +m[2]];
  else if ((m = s.match(/^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3})/))) [mon, day] = [MON.indexOf(m[2]) + 1, +m[1]];
  if (!mon || mon > 12 || !day || day > 31) return null;
  let d = `${y || today.slice(0, 4)}-${pad(mon)}-${pad(day)}`;
  if (!y && d > today) d = addMonths(d, -12); // no year: the most recent one
  return d > today ? null : d;
}

/** "Hot dogs from Friday" -> { name: 'Hot dogs', made_on: <last Friday> }. No date = today. */
export function parseLeftover(text, today) {
  let s = String(text || '').trim().replace(/\s+/g, ' ');
  let made_on = today;
  const m = s.match(TAIL);
  if (m) {
    const d = pastDate(m[1], today);
    if (d) { made_on = d; s = s.slice(0, m.index).trim(); }
  }
  s = s.replace(/[\s,.;:-]+$/, '');
  return { name: s ? s[0].toUpperCase() + s.slice(1) : '', made_on };
}

export const ageDays = (madeOn, today) => Math.max(0, daysBetween(madeOn, today));
export const isOld = (madeOn, today) => ageDays(madeOn, today) >= OLD_DAYS;

/** "added today", "1 day old (Sat)", "5 days old (Tue)". */
export function ageText(madeOn, today) {
  const n = ageDays(madeOn, today);
  if (n === 0) return 'added today';
  return `${n} day${n === 1 ? '' : 's'} old (${WD_SHORT[weekdayOf(madeOn)]})`;
}

/** Title of a leftover's throw-out task; it's kept up to date with the age. */
export const throwOutTitle = (name, madeOn, today) => {
  const n = /^[A-Z][a-z]/.test(name) ? name[0].toLowerCase() + name.slice(1) : name;
  return `Throw out ${n} (${ageDays(madeOn, today)} days old)`;
};

/**
 * The card for Do next right now, or null. `leftovers` are the ones in the fridge (any order),
 * `done` = { lunch, dinner }: the date each card was last dismissed or answered.
 */
export function mealCard(leftovers, now, done = {}) {
  const inWindow = ([a, b]) => now.hour >= a && now.hour < b;
  if (inWindow(LUNCH) && done.lunch !== now.date) {
    const sorted = [...leftovers].sort((a, b) => a.made_on.localeCompare(b.made_on) || a.id - b.id);
    const [oldest] = sorted;
    return {
      kind: 'lunch',
      title: oldest ? oldest.name : 'No leftovers',
      meta: oldest ? [ageText(oldest.made_on, now.date), sorted.length > 1 && `+${sorted.length - 1} more`].filter(Boolean).join(' · ') : '',
      count: sorted.length,
    };
  }
  if (inWindow(DINNER) && done.dinner !== now.date) {
    return { kind: 'dinner', title: 'What did you have for dinner?', meta: 'Add tonight’s leftovers, or clear what you ate', count: leftovers.length };
  }
  return null;
}
