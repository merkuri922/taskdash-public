# TaskDash

Personal task dashboard: one list for one-off tasks, fixed-schedule repeats, and flexible chores,
ranked by rules into a short "do next" list. Runs free on Cloudflare (Worker + D1 + static assets),
installs to the iPhone home screen, and takes captures from Siri/Shortcuts (or the Inbox page's box) into an inbox.

## Timing model

Every task uses the same optional fields; the repeat mode decides which ones you set by hand.

| Field | Meaning |
|---|---|
| `show_from` | Hidden until this date |
| `due_on` | Pressing from this date (fixed: the next occurrence) |
| `deadline` | Real consequence; outranks everything near the date |
| `remind_at` | Local date+time for a push notification (fixed repeats carry it to each occurrence) |

- **One-off** (`none`): set any of the above, or none and it just floats.
- **Fixed** (`fixed`): every N day/week/month/year, or only on the weekdays in `on_days` (`'01234'` = Sun–Thu).
  Completing advances to the next occurrence after today.
- **Flexible chore** (`flex`): `ideal_days` / `max_days` after `last_done` → shows at ideal, pressing at max.
- **Window** (fixed + `window_start` / `window_end`, local `HH:MM`; an end at or before the start runs past
  midnight): use-it-or-lose-it routines. Before the window opens the task sits in a collapsed *Later today*
  section (tick it off early there); during the window it's at the top of *Do next*; when the window closes,
  that occurrence lapses quietly, done or not, and the task moves to its next occurrence (the cron does this
  every minute). It reminds when the window opens; `remind_at` is set automatically.
- **Doable hours** (one-off or flexible chore + `window_start` / `window_end`): only shows during those hours,
  e.g. vacuuming 9 AM–8 PM because it's loud. Before them it's in *Later today*, after them in *Coming up*
  until the next day. Nothing lapses and nothing reminds by itself.
- **Optional** (`optional` tag, any kind above): a gentle nudge. Never pressing from its dates and no climb
  for being overdue (flat score, like an undated task); visibility is unchanged. A `deadline` still counts.
- **Dependencies** (`blocked_by`, a list of task ids; *Wait for* on the edit screen): the task stays in a
  collapsed *Waiting on another task* section until every listed task is done. Completing a blocker removes
  it from the list (so a repeating blocker releases it too; undo puts it back); archived or deleted blockers
  stop counting. Self-references, unknown ids and loops are rejected.

A link in a task's notes (bare URL or Markdown `[text](url)`) puts a 🔗 on its card that opens the first one
(`public/lib/links.js`); reminder pushes leave links out of the body.

Ranking rules live in `public/lib/rank.js` (the weekly rhythm is written out there; change it to fit yours).
Importance (`importance`: 2 most important, 1 important, 0 normal, -1 want/fun; guide on the help page,
"How important is it?") adds a flat lift and sets how fast a task climbs once it's ready or late (`LIFT` and
`CLIMB` in rank.js). Most important counts as pressing as soon as it's ready. A flexible chore climbs with how
far along it is from `ideal_days` to `max_days`; overdue fixed repeats climb a little each day like one-offs.
Equal scores break by importance, then title.

The dashboard has no filter row (removed 2026-11-25; the filters only read tags/minutes/repeat, so they can
come back from git history). The box at the top of Do next searches (help page "Search"; it was the quick-add
box until 2026-12-12, adding is on the Inbox page and Siri now): every word, in any order, in titles and notes,
open tasks first, then done/archived, shown in place of the lists; a match opens the usual tap menu. `#/search`
is the same search on its own page.
A task link (`/#/task/<id>`, e.g. from a notes app) opens the start page with that task's tap menu up, even if it
isn't on Do next right now (an open routine item opens its routine; a done or archived task opens the editor).
The editor itself is `#/task/<id>/edit`.
The tap menu's snooze has **Pick a day…** (back that morning); the edit form keeps less-used fields under
**More options** unless they have a value.

## Quick-add syntax

The full reference (and the spec for any syntax change) is [`public/help.html`](public/help.html), linked
from the **?** button on the dashboard. Summary:


`Water plants every 7-21 days #low 5m` · `Call dentist fri at 12:30pm @bh` · `Renew tags by 11/30 !` ·
`Trash out every wednesday` · `Sort photos after dec 1 !fun` · `Turn down heat daily 9-11pm` ·
`Pick out clothes every sun-thu 8-10pm` · `Gym every mon, wed and fri from 6:30 to 8am` ·
`Vacuum office floor every 7-21 days 9am-8pm`

Tags: `#low` `#bh` `#evening` `#alone` `#waiting` `#partner` `#claude` `#shop` `#call` · `!!` most important · `!` important · `!fun` / `#fun` want ·
`"..."` keeps words in the title as typed ·
`by <date>` deadline · `after <date>` hide until · bare date = pressing from ·
`9-11pm` / `between 9 and 11pm` window (needs an am/pm or a `:MM`; with a fixed repeat it's a routine,
otherwise doable hours) · tasks are one-off unless a repeat is given · `daily` / `weekly` / `monthly` / `yearly` ·
`every weekday(s)` / `every weekend` / `every sun-thu` / `every mon, wed and fri` weekday sets.

## Shopping

Real needs are tasks tagged `shopping` (`#shop`). With two or more ready to buy, Do next folds them into one
stacked "Shopping" card ranked where its most urgent item would be (`public/lib/shopping.js`, applied in
`rank()`, so `get_dashboard` reports it the same way). Tapping it opens `#/shopping`: the items, each ticked off on
its own, plus a link to the maybe-buy list set on the Settings page (wants and gift ideas that aren't
to-dos; no link when none is set). One item alone shows as a normal task. **Look at these on…** on the list snoozes every item
on it to a picked day (one snooze per task); items added afterwards show up as usual.

## Routines

Checklists for a time of day, like "Kid bedtime" 7–7:30 PM or "Office prep" Mondays 9–9:30 AM
(`public/lib/routines.js`, `src/routines.js`, migration 0006). A routine is a name, an icon, a same-day window,
optional notes shown under the checklist, and optionally the routine its unfinished items can move to
(`rolls_into`). Its items are ordinary tasks with `routine_id` and an order (`routine_pos`); their own
schedules decide which days they're on, so a routine is on a given day only if something in it is due.

- **One card.** Before the window the routine is one card under *Later today* (open it to tick items off
  early); during it, one card on top of *Do next*. Items never show on their own, not even under *Coming up*.
  The card leaves when everything is ticked.
- **Opening the app** during a window shows the normal dashboard with the routine's card on top of *Do next*;
  it doesn't jump into the checklist (that was removed 2026-12-02).
- **Checklist page** (`#/routine/:id`): items in order, items still open from an earlier routine at the top,
  ticked ones at the bottom (tap the ✓ to untick; it undoes today's completion and its XP). While the page is
  open nothing moves: a ticked item stays in its place struck through (still untickable), so rapid taps can't
  hit the wrong row. It drops to the bottom on the next visit, or when the window closes. An item that rolled
  in from an earlier routine stays ticked in the checklist it was ticked in (`done_in`, set by the server on
  completion), not back in its own closed routine. Reorder mode:
  drag ☰ or use the arrows. ✎ edits the routine; `#/routines` (from *All*) lists them.
- **No notifications when a routine opens.** An item with `check_at` (*Remind if not done by*) pushes at that
  time only if it's still open; items checked at the same time share one "Not ticked off yet" push.
- **`carry`**, for an item still open when its window ends: `lapse` (default; skipped quietly, a fixed repeat
  moves to its next occurrence), `roll` (moves to the top of the `rolls_into` routine, lapses when that one
  ends), `keep` (follows the whole `rolls_into` chain, then stays a normal task on *Do next* until done, and
  is back in its routine the next evening; its `check_at` reminds again each day). Only fixed repeats can
  lapse: flex chores and one-offs in a routine always keep.
- **Also on its own until then** (`show_early`, opt-in per item; *Before 8 PM* on the edit page): on its due
  day the item shows on *Do next* like a normal task (why: "or in My bedtime from 8 PM", not pressing, so no
  badge) until its routine opens, and only joins the checklist if it's still not done by then. Ticking it off
  earlier shows it ticked in the checklist. For things that are best done earlier but caught at bedtime if
  not, like brushing teeth.
- Routine items have no window or `remind_at` of their own (both are set for them), and give 2 XP each.
- **Season** (`months`, e.g. `1,2,3,4,10,11,12`, any task): hidden outside those months, no reminders.

## Amounts that add up

A weekly allowance (`public/lib/accrue.js`, migration 0009): a fixed repeat with `accrue` (e.g. 5) owes
that amount for every occurrence from `due_on` through today that hasn't been paid, so a missed Sunday makes the
next one $10. Nothing is stored for the amount: it's worked out from the dates whenever the task is shown, so it
goes up at midnight on the day it's due (before its routine opens). The dashboard and routine views show it in
the title ("Give Robin her allowance: $10") with a note ("2 weeks owed · last given Nov 29"); `/api/tasks/:id`
keeps the plain title, so editing never saves the amount into it. Pair it with `carry: keep` in a routine so an
unpaid one stays on *Do next*.
- **✓ Done** = gave everything owed: the schedule moves past today and `paid_part` resets.
- **Gave part…** (tap menu, `POST /api/tasks/:id/give {amount}`, MCP `give_part`): adds to `paid_part` and sets
  `last_done` (the last day anything was given). Giving the whole amount or more is the same as ✓ Done. The
  toast's Undo puts the old `paid_part` / `last_done` back. There's no edit-form field yet; Claude sets `accrue`.

## Leftovers

A separate list of what's in the fridge (`#/leftovers`, the 🥡 button on Do next). `public/leftovers-help.html`
is the user guide and spec; `test/leftovers.test.js` checks its examples. Shared logic (quick-add parser that
only looks back in time, ages, meal cards) is in `public/lib/leftovers.js`; storage, XP and the throw-out task in
`src/leftovers.js`.

- **Meal cards** on Do next: 11 AM–2 PM the oldest leftover ("No leftovers" if none), 5–7 PM "What did you have
  for dinner?". × hides it until the next meal (shared across devices via the `kv` table); changing the list
  after 5 PM answers dinner. Not tasks: no XP, no badge, no notifications.
- **XP:** 2 for each add and each gone (`xp_log.source` ties it to the leftover, so undo takes it back).
- **Old leftovers:** at 8 days a low-energy 2-min "Throw out ..." task is made (once; the title follows the age).
  Ticking it marks the leftover gone with the leftover reward instead of the task's; Gone on the page ticks the
  task off. Either undo restores both. Snoozing the task = it's still there.

## Critter

Doing tasks raises a little critter, shown as a small button in the **Do next** header with a thin progress line (tap it for a bigger view,
the forms it has grown through so far with the day it reached each, recent rewards and the critters that already
grew up). Forms still ahead never show, not even as placeholders. It hatches from an egg, grows through a few forms,
and after about three months (level 20) heads out into the world; then a new egg arrives, usually a
different species, now and then in rare colors.

Rewards are worked out from the task itself (`public/lib/xp.js`), so adding a task never needs a reward:
10 XP for an ordinary task, plus up to 15 for a long job (`minutes`), up to 20 for one that was put off or
overdue, 5 for important (10 for most important); phone calls (`#call`, or a title starting with Call/Phone) are doubled; everyday
routines give about 4. One task gives at most 50, less than any level, so nothing skips a level. Nothing
ever goes down on its own (no decay, no streaks); only an undo takes XP back. `PACE` in `xp.js` slows or
speeds up everything.

The art is 16×16 pixel sprites in `public/critters/art.js`. **That file is a spoiler**: it shows every
critter and what it grows into. Server side: `src/critters.js`, tables `critters` and `xp_log`.

## Settings

Per-person values live in the database, not in the code: the ⚙️ **Settings** link at the bottom of Do next
(`#/settings`, `GET`/`PATCH /api/settings`, MCP `get_settings` / `update_settings`; stored as JSON in the
`kv` row `settings`, rules in `public/lib/settings.js`). Blank means not set.

| Setting | Used for |
|---|---|
| Your name | Claude's connector instructions ("Alex's personal task system"); blank = "the owner" |
| Partner's name | The `ask_partner` tag's label ("Ask Sam"; blank = "Ask partner") and an extra quick-add word (`#sam`, besides `#partner`) |
| Maybe-buy list | The link at the bottom of Shopping and in `get_dashboard` |
| Time zone | Dates, reminders, windows and the weekly rhythm (`env.TZ` per request and cron run, `src/settings.js`); blank = `TZ` in `wrangler.toml` |

## Develop

Wrangler is installed globally (`npm i -g wrangler --allow-scripts=esbuild,workerd`) so the project
folder stays small (handy if it lives in a synced folder).

```
npm test                 # ranking / parser / schedule / critter tests
npm run db:local         # create local tables
wrangler dev --test-scheduled   # http://localhost:8787; GET /__scheduled runs the reminder cron once
```

`.dev.vars` (gitignored) holds `API_TOKEN=...` and `VAPID_KEY=...` (from `node scripts/vapid-key.mjs`).
Schema changes for existing databases go in `migrations/` (`wrangler d1 migrations apply taskdash --local`;
the Deploy workflow applies them to production).

## Deploy

Once the workflow is turned on (a repository variable `DEPLOY_ENABLED` set to `true`), merging a PR into
`main` deploys automatically, 5 minutes after the last merge (merges close together go out
as one deploy; change it with a `WAIT_MINUTES` repository variable): `.github/workflows/deploy.yml` runs the tests, applies any
new `migrations/` files to the production D1 database, then runs `wrangler deploy`. Watch it on GitHub's
**Actions** tab; it can also be started by hand there (Deploy > Run workflow, branch `main`). `npm run deploy`
from your own computer still works for a manual deploy. It needs two repository secrets (Settings > Secrets and
variables > Actions): `CLOUDFLARE_API_TOKEN` (an API token from the "Edit Cloudflare Workers" template, plus
an **Account / D1 / Edit** permission) and `CLOUDFLARE_ACCOUNT_ID`.

## Deploy (first time)

```
wrangler login
wrangler d1 create taskdash          # paste the database_id into wrangler.toml
npm run db:remote
wrangler secret put API_TOKEN        # a long random string; you type it once per device
node scripts/vapid-key.mjs | wrangler secret put VAPID_KEY   # key pair for push reminders
npm run deploy                       # https://taskdash.<your-subdomain>.workers.dev
```

## iPhone setup

1. Open the workers.dev URL in Safari → sign in with the token → Share → **Add to Home Screen**.
   (The home-screen app keeps its own login, separate from Safari.)
2. **Capture shortcut:** Shortcuts app → new shortcut:
   - *Ask for Input* (Text, prompt "Task?")
   - *Get Contents of URL*: `https://<your-url>/api/capture`, Method POST,
     Headers `Authorization: Bearer <token>`, Request Body JSON `text` = *Provided Input*
   - Name it "Add task" → works from Siri ("Hey Siri, add task"), the Action Button, or a widget.
3. **Reminders:** open the home-screen app → bottom of the dashboard → **Turn on reminders** → Allow.
   Do the same on each device that should ring (Edge/Chrome on Windows works while the browser is running).
   Tapping a reminder opens the start page with the task's tap menu up (✓ Done, snoozes; a routine item opens its routine); Windows notifications also have **Done** and **In 1 hour** buttons.
4. **NFC tags** (tick a task off by tapping the phone on a sticker, e.g. by the toothbrush): Shortcuts →
   Automation → **+** → NFC → scan the tag, name it → **Run Immediately** (notify off) → new blank shortcut:
   - *Vibrate Device* first, so you feel the tag was read and can pull the phone away
   - *Get Contents of URL*: `https://<your-url>/api/tasks/<id>/tap`, Method POST, Header `Authorization: Bearer <token>`
   - *Get Dictionary Value* `message` → *Show Notification* with it.
   One automation per tag; nothing is written to the tag. A tap completes the task at most once a day
   (a past-midnight window counts its small hours for the evening before); repeat scans just say
   "already done today", with no XP.

## Reminders

A cron trigger runs every minute and pushes each task whose `remind_at` has arrived (active or inbox, not
snoozed past that moment) to every subscribed device, once per `remind_at` value (`tasks.reminded` records it).
Reminders more than 12 hours late are skipped. Messages are encrypted per RFC 8291 and signed with VAPID
(`src/push.js`, Web Crypto only). Subscriptions record the access-token fingerprint, so `rotate-key` also
stops pushes to devices until they sign in again (the app re-registers on open).

Window tasks that open at the same minute share one notification ("Turn down heat · Charge watch"). Window
reminders carry an expiry; the service worker closes expired ones whenever another push arrives or the app
opens, and closes a task's own reminder when it's ticked off in the app. It can't clear them exactly when
the window closes: that would need a silent push, which iPhone forbids (it revokes the subscription) and
Edge/Chrome answer with a generic "updated in the background" notice.

**App-icon badge:** the number of pressing tasks (`pressing` in the dashboard; open window routines don't
count). The app sets it whenever the dashboard loads, reminder pushes carry it (`badge`), and the service
worker refreshes it after a notification's Done button. For the same no-silent-push reason it can lag
between those moments, e.g. a chore turning pressing overnight shows once the app opens or a reminder fires.
iPhone shows it for the home-screen app once notifications are allowed; Windows for the installed app.

**Christmas countdown** (`public/lib/countdown.js`, `src/countdown.js`, help page "Christmas countdown"): no
notification. While it's on, My bedtime has a daily item "Change the sign to N days" for the sign the owner
updates at bedtime, N = days left minus one (the sign is for tomorrow; days left count calendar days, so
Dec 24 = 1 left and the item says 0 days, its last night). The cron (`sync`, every minute) creates it in the
routine named "My bedtime" if it's missing, retitles it when the day changes, archives it when the countdown
is off and brings the same task back when it's turned on; on Christmas it archives it and turns the countdown
off. State in the `kv` table: `christmas_countdown` (missing = on), `christmas_sign_task` (the item's id).
Switches: the 🎄 line above "Reminders" on the dashboard (Turn off / Turn on; "Turn on" only shows in the 55
days before Christmas) and the connector's `christmas_countdown` tool. Until 2026-11-28 it was an 8:05 PM push
(`christmas_countdown_sent` in kv is left over from then).

## API

All routes need the token (cookie from `/api/login`, or `Authorization: Bearer`).

| Route | |
|---|---|
| `GET /api/dashboard` | Ranked sections: `next`, `more`, `later`, `upcoming`, `waiting`, `blocked`, `notNow`, `inboxCount`, `routines` (today's checklists: `items` left, `done`, `state`), plus `critter`, `meal` (lunch/dinner card or null), `countdown` and `settings` |
| `GET /api/settings` · `PATCH /api/settings {owner_name, partner_name, maybe_list_url, time_zone}` | Settings page values (blank = not set; `default_time_zone` = wrangler.toml `TZ`) |
| `POST /api/capture {text}` | Parse and file into the inbox |
| `GET/POST /api/tasks` | List (`?status=active\|inbox\|done\|archived\|all`) / create (`{text}` or fields) |
| `GET/PATCH/DELETE /api/tasks/:id` | |
| `POST /api/tasks/:id/complete {date?}` | Returns `completionId` and `reward` (XP, why, level-up / hatched / evolved / graduated) |
| `POST /api/tasks/:id/tap` | NFC tag scan: completes at most once a day; returns `done`, `message` (notification text, never hints at future forms), plus what `complete` returns when done |
| `POST /api/completions/:id/undo` | |
| `POST /api/tasks/:id/give {amount}` | Part of an amount that adds up was given (see "Amounts that add up") |
| `POST /api/tasks/:id/untick` | Undo today's latest completion (a routine item ticked by mistake) |
| `GET/POST /api/routines` | List (with `item_count`) / create (`name`, `emoji`, `window_start`, `window_end`, `rolls_into`, `notes`) |
| `GET/PATCH/DELETE /api/routines/:id` | With all its items in order · change · delete (items stay as ordinary tasks) |
| `PUT /api/routines/:id/order {ids}` | Item order; ids left out keep their order after these |
| `POST /api/tasks/:id/snooze {until}` | `until`: a date (back that morning) or local `YYYY-MM-DDTHH:MM` (back later today shows under "Later today"); null clears |
| `POST /api/tasks/:id/remind-later {minutes}` | Move `remind_at` to now + minutes (default 60) |
| `GET /api/critter` · `PATCH /api/critter {name}` | Current critter with recent rewards and alumni · rename it |
| `GET/POST /api/leftovers` | In the fridge, oldest first / add (`{text}` quick-add, or `name`, `made_on`); returns `reward` |
| `PATCH/DELETE /api/leftovers/:id` | Fix name or `made_on` (no XP) · undo an add (takes the XP back) |
| `POST /api/leftovers/:id/gone` · `/restore` | Eaten or thrown out (ticks off its throw-out task) · undo that |
| `POST /api/meal/dismiss {kind}` | Hide the `lunch` or `dinner` card until the next meal |
| `GET /api/countdown` · `POST /api/countdown {on}` | Christmas countdown state (`on`, `days`, `task_id`) · switch the bedtime sign item on/off |
| `GET /api/push/key` · `POST /api/push/subscribe` · `/unsubscribe` · `/test` | Reminder devices |

## Claude connector (MCP)

`https://taskdash.<your-subdomain>.workers.dev/mcp` is a remote MCP server (`src/mcp.js`, stateless Streamable HTTP)
behind OAuth 2.1 from `@cloudflare/workers-oauth-provider` (DCR + CIMD; grants in the `OAUTH_KV` namespace).
Connecting shows `/authorize`, which asks for the TaskDash access token before issuing tokens.

Add it in claude.ai → Settings → Connectors → Add custom connector (covers chat, Cowork, and Claude Code
signed in with the same account). Tools: `get_dashboard`, `list_tasks`, `get_task`, `add_task`, `update_task`,
`complete_task`, `undo_completion`, `snooze_task`, `list_completions`, `delete_task`, and for leftovers
`list_leftovers`, `add_leftover`, `update_leftover`, `leftover_gone`, `restore_leftover`, `remove_leftover`, and for
routines `list_routines`, `add_routine`, `update_routine`, `reorder_routine` (items are set with `update_task`),
`get_settings`, `update_settings`, and
`christmas_countdown` (check or switch the bedtime sign item).

`node scripts/mcp-e2e.mjs [baseUrl] [tokenFile]` runs the whole OAuth + tool flow against a live server
(defaults to local dev and `.dev.vars`) and cleans up after itself.

## Changing the access token

If the token may have leaked:

```
npm run rotate-key
```

It makes a new token, stores it as the `API_TOKEN` secret (the old one stops working immediately), and
prints the new one once. That signs out everything: web-app cookies hold the token itself, the Shortcut
sends it, and each connector grant records a fingerprint of the token it was approved with. Grants from an
older token are refused at `/mcp` and on refresh, and revoked, so every Claude connector, including any
someone else set up, has to reconnect with the new token. `-Local` rotates `.dev.vars` instead.

Test with `node scripts/mcp-e2e.mjs --save conn.json`, rotate, restart, then
`node scripts/mcp-stale-check.mjs conn.json`.

## Not done yet

Skill rewrites to use the connector, nightly Claude grooming notes,
migration from the old task tools.
