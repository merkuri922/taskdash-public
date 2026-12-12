// Per-person settings, stored as JSON in the kv row "settings" (see public/lib/settings.js).
import { DEFAULT_SETTINGS, cleanSettings } from '../public/lib/settings.js';
import { kvGet, kvSet } from './leftovers.js';
import { HttpError } from './tasks.js';

export async function getSettings(env) {
  let saved = {};
  try { saved = JSON.parse(await kvGet(env, 'settings') || '{}'); } catch { /* unreadable: defaults */ }
  return { ...DEFAULT_SETTINGS, ...saved };
}

export async function saveSettings(env, patch) {
  let clean;
  try { clean = cleanSettings(patch); } catch (e) { throw new HttpError(400, e.message); }
  const next = { ...await getSettings(env), ...clean };
  await kvSet(env, 'settings', JSON.stringify(next));
  return next;
}

/**
 * The env for one request or cron run, with the settings attached: SETTINGS, and TZ from the saved time
 * zone (wrangler.toml's TZ is the fallback when none is set).
 */
export async function withSettings(env) {
  const s = await getSettings(env).catch(() => ({ ...DEFAULT_SETTINGS }));
  return { ...env, SETTINGS: s, TZ_DEFAULT: env.TZ, TZ: s.time_zone || env.TZ };
}
