// Local-date helpers. All task dates are stored as local 'YYYY-MM-DD' strings
// (and remind_at as local 'YYYY-MM-DDTHH:MM') in the configured time zone.

export function localNow(tz, at = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
    }).formatToParts(at).map(p => [p.type, p.value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return {
    date,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday),
  };
}

const MS_DAY = 86400000;
const toUTC = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const fromUTC = ms => new Date(ms).toISOString().slice(0, 10);

export const addDays = (d, n) => fromUTC(toUTC(d) + n * MS_DAY);
export const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / MS_DAY); // b - a
export const weekdayOf = d => new Date(toUTC(d)).getUTCDay();

export function addMonths(d, n) {
  const y = +d.slice(0, 4), m = +d.slice(5, 7) - 1 + n, day = +d.slice(8, 10);
  const target = new Date(Date.UTC(y, m, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return fromUTC(target.getTime());
}

export function addInterval(d, n, unit) {
  switch (unit) {
    case 'day': return addDays(d, n);
    case 'week': return addDays(d, 7 * n);
    case 'month': return addMonths(d, n);
    case 'year': return addMonths(d, 12 * n);
    default: throw new Error(`bad unit ${unit}`);
  }
}

// '21:30' -> '9:30 PM', '23:00' -> '11 PM'
export function fmtTime(hm) {
  const h = +hm.slice(0, 2), m = hm.slice(3, 5);
  return `${h % 12 || 12}${m === '00' ? '' : ':' + m} ${h < 12 ? 'AM' : 'PM'}`;
}
export const fmtWindow = (a, b) => {
  const [x, y] = [fmtTime(a), fmtTime(b)];
  return x.slice(-2) === y.slice(-2) ? `${x.slice(0, -3)}–${y}` : `${x}–${y}`;
};
