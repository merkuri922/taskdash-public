// Made-up "My bedtime" routine and two tasks for the Christmas countdown help screenshots. Same usage as seed.mjs.
const T = process.env.TOKEN, BASE = 'http://localhost:8787';
const api = async (p, m = 'GET', b) => { const r = await fetch(BASE + p, { method: m, headers: { authorization: 'Bearer ' + T, 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return j; };
const r = await api('/api/routines', 'POST', { name: 'My bedtime', emoji: '🛏️', window_start: '08:00', window_end: '23:00' });
const daily = { repeat: 'fixed', every_n: 1, every_unit: 'day', routine_id: r.id };
const ids = [];
for (const title of ['Read a chapter', 'Brush teeth', 'Pick out clothes', 'Charge watch', 'Living room heat']) ids.push((await api('/api/tasks', 'POST', { title, ...daily })).id);
await api('/api/countdown', 'POST', { on: true });
const items = (await api('/api/tasks?status=active')).filter(t => t.routine_id === r.id);
const sign = items.find(t => t.title.startsWith('Change the sign'));
await api(`/api/routines/${r.id}/order`, 'PUT', { ids: [ids[0], ids[1], ids[2], sign.id, ids[3], ids[4]] });
for (const id of [ids[0], ids[2]]) await api(`/api/tasks/${id}/complete`, 'POST', {});
await api('/api/tasks', 'POST', { title: 'Water plants', repeat: 'flex', ideal_days: 7, max_days: 21 });
await api('/api/tasks', 'POST', { title: 'Vacuum office floor' });
console.log('routine', r.id, 'sign', sign.id);
