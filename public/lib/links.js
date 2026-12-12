// Links in task notes: the first http(s) URL becomes a 🔗 button on the task's card.
// Notes may hold a bare URL or a Markdown link ([text](url), as Todoist exports them).

const MD_LINK = /\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g;
const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;

/** The first http(s) URL in `notes`, or null. */
export function firstLink(notes) {
  const s = String(notes || '');
  const md = /\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/.exec(s);
  const bare = /https?:\/\/[^\s<>"')\]]+/.exec(s);
  if (md && (!bare || md.index <= bare.index)) return md[1];
  return bare ? bare[0].replace(/[.,;:!?]+$/, '') : null;
}

/** `text` with links removed (Markdown link text kept unless it is itself the URL), whitespace tidied. */
export function withoutLinks(text) {
  return String(text || '')
    .replace(MD_LINK, (_, label) => (/^https?:\/\//.test(label) ? '' : label))
    .replace(URL_RE, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escHtml = s => String(s).replace(/[&<>"']/g, c => ESC[c]);
const ANY_LINK = /\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>"')\]]+/g;

// Friendly names for sites that show up in notes; anything else shows its host name ("example.com").
const SITES = [
  [/^(forms\.gle|docs\.google\.com\/forms)/, 'Google Form'],
  [/^mail\.google\.com/, 'Gmail'],
  [/^docs\.google\.com\/document/, 'Google Doc'],
  [/^docs\.google\.com\/spreadsheets/, 'Google Sheet'],
  [/^(drive|docs)\.google\.com/, 'Google Drive'],
  [/^calendar\.google\.com/, 'Google Calendar'],
  [/^(maps\.google\.|www\.google\.com\/maps|maps\.app\.goo\.gl)/, 'Map'],
  [/^(www\.)?notion\.(so|site)/, 'Notion'],
  [/^(www\.)?(amazon\.com|amzn\.to|a\.co)/, 'Amazon'],
  [/^(www\.|old\.)?reddit\.com/, 'Reddit'],
  [/^(www\.)?(youtube\.com|youtu\.be)/, 'YouTube'],
];

/** A short name for a link: the site ("Google Form", "Gmail") or its host name without "www.". */
export function linkName(url) {
  let u;
  try { u = new URL(url); } catch { return url; }
  const hp = u.hostname + u.pathname;
  for (const [re, name] of SITES) if (re.test(hp)) return name;
  return u.hostname.replace(/^www\./, '');
}

/** Every http(s) link in `notes`, in order, without repeats: [{ url, label }]. A Markdown link keeps its text
 *  as the label (unless the text is the URL itself); a bare URL is labeled with linkName(). */
export function noteLinks(notes) {
  const seen = new Set(), out = [];
  for (const m of String(notes || '').matchAll(ANY_LINK)) {
    const url = m[2] || m[0].replace(/[.,;:!?]+$/, '');
    if (seen.has(url)) continue;
    seen.add(url);
    const text = m[2] && m[1] && !/^https?:\/\//.test(m[1]) ? m[1] : null;
    out.push({ url, label: text || linkName(url) });
  }
  return out;
}

/** Notes as safe HTML with every link tappable (Markdown links show their text). Line breaks are left to CSS.
 *  With `short`, a bare URL (or a Markdown link whose text is the URL) shows as its site name, e.g. "Gmail". */
export function notesHtml(notes, { short = false } = {}) {
  const s = String(notes || '');
  let out = '', last = 0;
  for (const m of s.matchAll(ANY_LINK)) {
    let url = m[2] || m[0], label = m[2] ? (m[1] || m[2]) : m[0], end = m.index + m[0].length;
    if (!m[2]) { // bare URL: trailing punctuation belongs to the sentence
      const trail = /[.,;:!?]+$/.exec(url)?.[0] || '';
      url = label = url.slice(0, url.length - trail.length);
      end -= trail.length;
    }
    if (short && /^https?:\/\//.test(label)) label = `${linkName(url)} ↗`;
    out += escHtml(s.slice(last, m.index)) + `<a href="${escHtml(url)}" target="_blank" rel="noopener">${escHtml(label)}</a>`;
    last = end;
  }
  return out + escHtml(s.slice(last));
}
