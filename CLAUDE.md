# TaskDash: notes for Claude

TaskDash is a single-user personal task system on Cloudflare (Worker + D1 + static assets + KV + cron).
[README.md](README.md) says what it is; [docs/reference.md](docs/reference.md) covers the timing model,
quick-add syntax, API, connector, reminders and deploy. This file holds the working rules that keep it
consistent. If you've forked it, rewrite this file for yourself.

## Design ideas worth keeping

- **Rules rank, Claude helps.** Ranking is plain rules in `public/lib/rank.js`, and each task gets a `why`
  string. Anything Claude adds (grooming, suggestions) layers on top and never replaces the rules.
- **Claude can read and change tasks** through the MCP server at `/mcp`. The instructions at the top of
  `src/mcp.js` are what Claude is told about the system and its owner.
- **Gentle by design:** missed window tasks and routine items lapse quietly (never "missed" or overdue), and
  the critter has no streaks or punishments.

## Working rules

- **Never print or commit token or key values** (`API_TOKEN`, `VAPID_KEY`, OAuth tokens). Local values live
  in `.dev.vars` (gitignored).
- **Schema changes:** update `schema.sql` (for fresh databases, including the file name in its
  `d1_migrations` list at the bottom) *and* add a `migrations/NNNN_*.sql` file for existing ones. A migration
  must not break the code that's still running (add, don't rename or drop).
- **The quick-add help page is the spec** (`public/help.html`; leftovers have their own,
  `public/leftovers-help.html`). New syntax starts as an edit to that page, then the parser
  (`public/lib/parse.js`) is changed to match, and `test/help.test.js` gets the expected result for each new
  example (it fails on any example it doesn't know). Never let the page and the parser disagree.
- **Shared logic:** `public/lib/*` runs in both the browser and the Worker; `src/tasks.js` is shared by the
  REST API and MCP. Keep task behavior there so the app and Claude stay consistent.
- **No new dependencies without a reason.** The only runtime dependency is
  `@cloudflare/workers-oauth-provider`, pinned exactly. Push encryption is plain Web Crypto (`src/push.js`).
- **The critter art is a spoiler:** `public/critters/art.js` shows every critter and what it grows into.

## Testing

- `npm test`: unit tests (ranking, parser, schedule, routines, push encryption against the RFC 8291 vector).
- Local server: `wrangler dev --test-scheduled` (port 8787). `npm run db:local` creates the tables on a fresh
  local database; for an existing one run `wrangler d1 migrations apply taskdash --local`.
- With the local server running, `scripts/*-check.mjs` exercise reminders, window tasks, routines, NFC taps,
  leftovers and dependencies end to end, and `node scripts/mcp-e2e.mjs` runs the full OAuth + MCP flow. Each
  cleans up after itself.
- Service workers don't register in every embedded browser, so test push with `scripts/edge-push-check.mjs`.
