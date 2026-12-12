// Shopping items: with two or more ready to buy, Do next shows one stacked "Shopping" card in place of
// them, ranked where its most urgent item would be. Opening it shows the list and a link to the
// "maybe buy" list set on the Settings page (wants and gift ideas: not to-dos, just "while you're shopping...").

export const isShopping = t => t.tags.includes('shopping');

/** For the card summary: "Buy new shower speaker" -> "shower speaker". Keeps acronyms ("JC Penney"). */
export function shortTitle(title) {
  const s = title.replace(/^\s*(buy\s+)?(new\s+)?/i, '').trim() || title;
  return /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
}
const cap = s => s[0].toUpperCase() + s.slice(1);

/** `available` is sorted best first. Returns it with the shopping items folded into one group. */
export function groupShopping(available) {
  const items = available.filter(isShopping);
  if (items.length < 2) return available;
  const [top] = items;
  const group = {
    id: 'shopping',
    group: 'shopping',
    title: 'Shopping',
    tags: ['shopping'],
    importance: Math.max(...items.map(t => t.importance)),
    score: top.score,
    pressing: items.some(t => t.pressing),
    why: top.why ? `${cap(shortTitle(top.title))}: ${top.why}` : '', // the most urgent item's reason, if it has one
    items,
  };
  const out = [];
  for (const t of available) {
    if (t === top) out.push(group);
    else if (!isShopping(t)) out.push(t);
  }
  return out;
}
