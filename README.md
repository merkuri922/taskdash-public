# TaskDash

A personal task dashboard I built with [Claude](https://claude.ai) for my own use, shared here for anyone who
wants to build something similar.

![The Do next list](public/help-img/search-box.webp)

## What this is (and isn't)

TaskDash keeps one list of one-off tasks, fixed-schedule repeats and flexible chores, and ranks them by
rules into a short **Do next** list I can glance at and tick off in a tap or two on my phone or PC. It
replaced a mix of a to-do app and a chores database, and I talk to it from Claude through a connector.

It is **tailored to one person: me**. The ranking rules, tags, routines, rewards and even a Christmas
countdown fit my household and how my brain works. It has a single user, no sign-up, and one access token. I
haven't tried to make it general, and I'm not offering it as a product or a hosted service.

So treat it as a starting point: fork it, run your own copy, and change whatever doesn't fit you. Most of it
was written by Claude (Claude Code) with me steering, and that's a good way to adapt it too (see
[CLAUDE.md](CLAUDE.md)).

## What it does

- **Do next list**, ranked by plain rules (`public/lib/rank.js`), each task showing *why* it's there.
- **Three kinds of task:** one-offs (optional show-from, due and deadline dates), fixed repeats ("every 2
  weeks on Sunday"), and flexible chores ("every 7 to 21 days, counted from when I last did it").
- **Quick add** in plain text: `Call dentist fri at 12:30pm #bh 10m` (the in-app **?** page is the full syntax).
- **Reminders** as Web Push notifications on iPhone and desktop, with Done and snooze buttons.
- **Routines:** checklists for a time of day, like an evening routine, shown as one card.
- **Fast capture** from Siri / iPhone Shortcuts into an inbox; **NFC tags** to tick tasks off with a tap.
- **Shopping list, leftovers tracker, amounts that add up** (like a weekly allowance).
- **A small critter** that grows as you get things done (no streaks, no punishments).
- **Claude connector:** an MCP server at `/mcp` (OAuth) so Claude can read and change tasks.

**Try before you fork:** the app's own help pages, with screenshots, are online as
[Quick-add help](https://merkuri922.github.io/taskdash-public/help/) and
[Leftovers help](https://merkuri922.github.io/taskdash-public/help/leftovers.html).

The full technical reference (timing model, quick-add syntax, API, connector, reminders) is in
[docs/reference.md](docs/reference.md). It's written about my own setup, names and all (the names in this
public copy are placeholders).

## Things you'll probably want to change

- **Ranking and weekly rhythm:** `public/lib/rank.js` (tags, business hours, which days are for what).
- **Tags:** `TAGS` in `public/lib/rank.js`, the labels in `public/app.js`, quick-add aliases in
  `public/lib/parse.js`, and the help page `public/help.html` (tests check the help page against the parser).
- **Time zone:** `TZ` in `wrangler.toml`.
- **What Claude is told:** the instructions at the top of `src/mcp.js` describe the system and its owner.
- **Critter pace:** `PACE` in `public/lib/xp.js`. Note that `public/critters/art.js` shows every critter and
  what it grows into, if you'd like to keep that a surprise.

## Run your own copy

It runs on Cloudflare's free tier: a Worker, a D1 database, static assets, a KV namespace for the Claude
connector's OAuth grants, and a once-a-minute cron for reminders. You'll need Node 22+ and a Cloudflare
account.

```
npm install
npm i -g wrangler
wrangler login
wrangler d1 create taskdash                 # put the database_id in wrangler.toml
wrangler kv namespace create OAUTH_KV       # put the id in wrangler.toml
npm run db:remote                           # create the tables
wrangler secret put API_TOKEN               # a long random string; it's your password
node scripts/vapid-key.mjs | wrangler secret put VAPID_KEY   # keys for push reminders
npm run deploy
```

Also set `PUSH_SUBJECT` in `wrangler.toml` to your own URL. Then open
`https://taskdash.<your-subdomain>.workers.dev`, sign in with the token, and add it to your home screen.
iPhone Shortcuts, reminders and the Claude connector are set up as described in
[docs/reference.md](docs/reference.md).

To work on it locally: `npm test` runs the unit tests, and `wrangler dev --test-scheduled` serves the app at
`http://localhost:8787` (put `API_TOKEN` and `VAPID_KEY` in a `.dev.vars` file, which is gitignored).

To deploy from GitHub on every push to `main` instead, `.github/workflows/deploy.yml` is ready but off: add
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as repository secrets and a repository variable
`DEPLOY_ENABLED` set to `true` (Settings > Secrets and variables > Actions).

## Issues, pull requests and forks

- **Issues are welcome:** questions, bugs, or "how did you do X". I may be slow to answer.
- **Pull requests are turned off.** This copy is published from my private one, so I can't merge changes
  here. If you spot a bug, an issue is the best way to tell me.
- **Forks are encouraged.** That's the point of sharing it: make it yours.

## License

[MIT](LICENSE): use it, change it and share it however you like.
