// Amounts that add up (a weekly allowance): a fixed repeat with `accrue` set (e.g. 5 = $5 an occurrence).
// Every occurrence from due_on up to today that hasn't been paid adds `accrue`, so the amount goes up at
// midnight on the day it's due (shown even before its routine opens). `paid_part` is what was given toward
// that since the last full payment ("Gave part…"). Ticking it off = gave everything owed: the schedule moves
// past today and paid_part resets. last_done is the last day anything was given, so the math can be checked.
// Nothing is stored for the amount itself: it's worked out from the dates whenever the task is shown.
// Runs in the browser and the Worker.
import { nextOccurrence } from './schedule.js';
import { MONTHS } from './routines.js';

const cents = n => Math.round(n * 100) / 100;
export const money = n => `$${Number.isInteger(cents(n)) ? cents(n) : cents(n).toFixed(2)}`;
const shortDate = d => `${MONTHS[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;

/** How many occurrences are owed on `today` (0 when it's paid up or doesn't add up). */
export function periodsOwed(t, today) {
  if (!(t.accrue > 0) || t.repeat !== 'fixed' || !t.due_on) return 0;
  let n = 0;
  for (let d = t.due_on; d <= today && n < 1000; d = nextOccurrence(t, d)) n++;
  return n;
}

/** The amount still owed on `today`. */
export const owedOn = (t, today) => {
  const n = periodsOwed(t, today);
  return n ? Math.max(0, cents(n * t.accrue - (t.paid_part || 0))) : 0;
};

/** The task as it's shown: amount in the title, a note with how it adds up. Unchanged when nothing is owed. */
export function withOwed(t, today) {
  const n = periodsOwed(t, today);
  if (!n) return t;
  const amount = owedOn(t, today);
  const unit = (t.every_n || 1) === 1 && t.every_unit ? t.every_unit : 'time';
  const note = [n > 1 && `${n} ${unit}s owed`, t.paid_part > 0 && `${money(t.paid_part)} already given`,
    t.last_done && `last given ${shortDate(t.last_done)}`].filter(Boolean).join(' · ');
  return { ...t, title: `${t.title}: ${money(amount)}`, owed: amount, owed_note: note };
}
