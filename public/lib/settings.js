// Per-person settings (Settings page, GET/PATCH /api/settings, MCP get_settings / update_settings).
// Stored in D1 (kv row "settings"), so they change without a deploy and stay out of the code.
// Shared by the browser and the Worker.

export const SETTING_KEYS = ['owner_name', 'partner_name', 'maybe_list_url', 'time_zone'];
export const DEFAULT_SETTINGS = { owner_name: '', partner_name: '', maybe_list_url: '', time_zone: '' };

const validZone = tz => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };

/** Clean a settings patch: trims text, blank = unset. Throws on a bad link or time zone. */
export function cleanSettings(patch = {}) {
  const out = {};
  for (const k of SETTING_KEYS) {
    if (!(k in patch)) continue;
    const v = String(patch[k] ?? '').trim();
    if (k === 'maybe_list_url' && v && !/^https?:\/\/\S+$/i.test(v)) throw new Error('The Maybe-buy link must start with https://');
    if (k === 'time_zone' && v && !validZone(v)) throw new Error(`Unknown time zone "${v}" (use a name like America/New_York)`);
    if ((k === 'owner_name' || k === 'partner_name') && v.length > 40) throw new Error('Names can be up to 40 characters');
    out[k] = v;
  }
  return out;
}

/** Label for the ask_partner tag: "Ask Sam", or "Ask partner" with no name set. */
export const partnerLabel = s => `Ask ${s?.partner_name || 'partner'}`;

/** Extra quick-add tag words: the partner's name, so "#sam" works like "#partner". */
export function partnerAliases(s) {
  const k = (s?.partner_name || '').toLowerCase().replace(/[^a-z]/g, '');
  return k ? { [k]: 'ask_partner', [`ask${k}`]: 'ask_partner' } : {};
}
