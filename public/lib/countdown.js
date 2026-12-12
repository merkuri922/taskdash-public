// Christmas countdown: the owner updates an "X days until Christmas" sign at bedtime. While the countdown is
// on, My bedtime has a "Change the sign to N days" item, where N is the days left minus one (the sign is
// for tomorrow): Dec 23 says 1 day, Christmas Eve says 0 days and is the last night. Days left are counted
// in calendar days from today, so they round up (Dec 24 = 1 day left). The home screen shows the days left
// with an on/off switch. It turns itself off on Christmas and can be turned on again next year. No push.
import { daysBetween } from './dates.js';

/** Calendar days from `date` (local YYYY-MM-DD) to Dec 25 of the same year; 0 on Christmas, negative after. */
export const daysUntilChristmas = date => daysBetween(date, `${date.slice(0, 4)}-12-25`);

export const countdownText = days => `${days} day${days === 1 ? '' : 's'} until Christmas`;

/** The bedtime item's title on a day with `days` left (>= 1). */
export const signTitle = days => {
  const n = days - 1;
  return `Change the sign to ${n} day${n === 1 ? '' : 's'}`;
};

/** Whether the sign item should be on the bedtime list: countdown on and Christmas not here yet. */
export const signWanted = (on, days) => on && days > 0;
