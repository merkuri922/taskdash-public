// Made-up tasks for the help-page screenshots (see shoot.mjs).
const T = process.env.TOKEN;
const api = async (p, m = 'GET', b) => { const r = await fetch('http://localhost:8787' + p, { method: m, headers: { authorization: 'Bearer ' + T, 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return j; };
const add = b => api('/api/tasks', 'POST', b);
await add({ title: 'Have Robin water the plants', repeat: 'flex', ideal_days: 7, max_days: 21, last_done: '2026-11-15', importance: 1, minutes: 5 });
await add({ title: 'Call pharmacy about refill', tags: ['call', 'business_hours'], importance: 2, due_on: '2026-11-23' });
await add({ title: 'Pay water bill', deadline: '2026-11-27' });
await add({ title: 'Clean up desk', repeat: 'flex', ideal_days: 7, max_days: 14, last_done: '2026-11-15', minutes: 15 });
for (const t of ['Batteries', 'Buy plant food', 'Printer ink', 'Wrapping paper']) await add({ title: t, tags: ['shopping'] });
await add({ title: 'Sort photos', importance: -1 });
await add({ title: 'Vacuum office floor', repeat: 'flex', ideal_days: 14, max_days: 30, last_done: '2026-11-14', window_start: '09:00', window_end: '20:00' });
await add({ title: 'Renew car registration', deadline: '2026-12-20' });
console.log((await api('/api/tasks?status=active')).length ?? 'ok');
