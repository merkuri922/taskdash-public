// Tasks for the "Notes in the tap menu" help screenshots (made-up content). Same usage as seed.mjs.
const T = process.env.TOKEN;
const api = async (p, m = 'GET', b) => { const r = await fetch('http://localhost:8787' + p, { method: m, headers: { authorization: 'Bearer ' + T, 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return j; };
await api('/api/tasks', 'POST', { title: 'Get napkins and cups for the class party', notes: `Plan for the class party on the 19th.

Sign-up: [Party sign-up sheet](https://docs.google.com/spreadsheets/d/1aBcD)

- We're bringing napkins and cups (24 kids + 4 adults)
- Check if Mr. Okafor wants paper plates too
- Drop-off at the front office before 8:30
- No nuts: two kids with allergies
- Ask Sam if he can pick up the cups Tuesday
- Leftover cups go to the art room
- Teacher's wish list: https://www.amazon.com/hz/wishlist/ls/EXAMPLE
- Volunteer form is due Friday too: https://docs.google.com/forms/d/e/EXAMPLE/viewform

Last year the cups ran out, so get the 50-pack.` });
await api('/api/tasks', 'POST', { title: 'Fill out the field trip permission form for Robin', notes: `From the teacher's Dec 8 newsletter email. Optional: without it Robin still has a normal school day, just no museum trip.

Form (link as given in the email): https://docs.google.com/forms/d/e/EXAMPLE2/viewform
Email: https://mail.google.com/mail/u/0/#inbox/EXAMPLE` });
console.log('ok');
