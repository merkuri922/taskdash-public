// Minimal stateless MCP server (Streamable HTTP transport, JSON responses only).
// Reached only after the OAuth provider has validated the bearer token.
import * as tasks from './tasks.js';
import * as critters from './critters.js';
import * as leftovers from './leftovers.js';
import * as routines from './routines.js';
import * as countdown from './countdown.js';
import { TAGS } from '../public/lib/rank.js';
import { getSettings, saveSettings } from './settings.js';

const VERSIONS = ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

// What the owner calls themselves (Settings), for the connector's text.
const ownerName = s => s?.owner_name || 'the owner';

const instructions = s => `TaskDash is ${s?.owner_name ? `${s.owner_name}'s` : 'a'} personal task system: one list holding one-off tasks, fixed-schedule repeats and flexible chores, ranked by rules into a short "do next" list.

Timing model (all dates are local YYYY-MM-DD):
- repeat "none" (one-off): optional show_from (hidden until), due_on (pressing from), deadline (real consequence), remind_at (YYYY-MM-DDTHH:MM, sends a push notification to ${ownerName(s)}'s devices at that local time; fixed repeats move it along with each occurrence).
- repeat "fixed": every_n + every_unit (day/week/month/year); due_on is the next occurrence. Completing it advances to the next occurrence after today. on_days (weekday digits, Sun=0, e.g. "01234" = Sun–Thu) limits occurrences to those days.
- Window tasks (fixed + window_start/window_end, local HH:MM; end <= start runs past midnight): use-it-or-lose-it routines like "turn down the heat 9–11 PM". They only show as doable inside the window (before it they're under "Later today" and can be ticked off early). When the window closes the occurrence lapses quietly, done or not, and moves to the next one: missed ones are not overdue, so never nag about them or list them as missed. They remind automatically when the window opens (remind_at is set for you).
- Doable hours (a one-off or flex task with window_start/window_end; quick-add "Return books 10am-6pm"): it only shows during those hours, e.g. vacuuming 9 AM–8 PM because it's loud. Before them it's under "Later today", after them under "Coming up" until the next day. It never lapses and doesn't remind on its own. A window on repeat "none" stays a one-off: set repeat "fixed" explicitly for a daily routine.
- repeat "flex" (flexible chore): ideal_days / max_days counted from last_done. It shows up after ideal_days and becomes pressing after max_days. Completing it sets last_done.
- Dependencies: blocked_by lists task ids that must be done first (e.g. "Oil the bike chain" waits for "Buy oil"). Until then the task sits under "Waiting on another task" instead of Do next. Completing a blocker removes it from blocked_by (also for repeating blockers); archiving or deleting it unblocks too.
- Routines: checklists shown together during a time window (e.g. "Kid bedtime" 7–7:30 PM, "Office prep" Mon 9–9:30 AM). Items are ordinary tasks with routine_id; their own schedule decides which days they're on, and routine_pos orders them (reorder_routine). While their routine is on they show only inside its checklist (one card), never on their own. Routines never notify when they open; an item with check_at (HH:MM) pushes only if it's still open then. carry says what happens to an item still open when its window ends: "lapse" (default: quietly skipped, no biggie), "roll" (moves into the routine's rolls_into routine, at the top, then lapses), "keep" (follows the rolls_into chain, then stays a normal task on Do next until done; flex chores and one-offs always keep). Lapsed items aren't missed or overdue: never nag about them. show_early items also show on their own on their due day until the routine opens. Ticking one off works like any task (complete_task).
- months ("1,2,3,4,10,11,12"): a seasonal task, hidden outside those months.
- Amounts that add up (accrue, e.g. 5 on a kid's weekly allowance): a fixed repeat whose amount grows by accrue for every occurrence from due_on through today that wasn't paid; the dashboard and routines show it in the title ("…: $10") with how it adds up. complete_task = gave everything owed; give_part records a partial payment (paid_part; giving the whole amount completes it). last_done is the last day anything was given.
Most tasks need no dates at all. Use deadline only for real consequences.

Tags: ${TAGS.join(', ')} (ask_partner = ask ${s?.partner_name || 'their partner'}). importance (what happens if it doesn't get done): 2 most important (health, money or something else that really matters), 1 important (a consequence, not a dire one, e.g. plants wilting), 0 normal (little or none; the default), -1 want/fun (no consequence, but wanted; low pressure).
Statuses: inbox (captured, unsorted), active, done, archived.

add_task accepts quick-add text, e.g. "Water plants every 7-21 days #low 5m", "Refill prescription !!", "\"Plan Friday fun night\" tmr" (quotes keep words in the title), "Call dentist fri at 12:30pm @bh", "Renew tags by 11/30 !", "Trash out every wednesday", "Turn down heat daily 9-11pm", "Pick out clothes every sun-thu 8-10pm", "Vacuum office floor every 7-21 days 9am-8pm". Explicit fields override parsed ones.

To mark something done use complete_task (it handles repeats and keeps history), never update_task. To fix a mistaken completion use undo_completion. Prefer archiving (update_task status "archived") over delete_task; delete only when ${ownerName(s)} explicitly asks.

Critter: completing tasks gives XP to a little critter ${ownerName(s)} is raising (shown on the dashboard). Harder, longer, put-off and important tasks give more; phone calls (tag "call", or a title starting with Call/Phone) give double; everyday routines give a little. Nothing is lost for doing nothing: never frame it as a streak, a penalty or something being neglected. It's fine to mention it as encouragement (e.g. "two more and it levels up"). Never guess or reveal what it will grow into: it stays a surprise.

Leftovers: a separate list of what's in the fridge (no portions: an item is there or it isn't, so eating some doesn't mean it's gone). Use the *_leftover tools, not tasks. add_leftover takes quick-add text: a name with an optional day at the end, always looking back ("Hot dogs fri" = the most recent Friday, "Pasta last night", "Rice 3 days ago"; no day = today). leftover_gone when it's eaten up or thrown out; restore_leftover undoes that; remove_leftover only for one added by mistake. Adding and clearing each give 2 XP. From 8 days old a leftover gets a low-energy "Throw out ..." task; completing that task is the same as leftover_gone (one reward). Never nag about eating leftovers or frame old ones as waste: the point is keeping the list honest.`;

const id = { type: 'integer', description: 'Task id' };
const date = d => ({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: d });
const snoozeUntil = d => ({ type: ['string', 'null'], pattern: '^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2})?$',
  description: `${d}: a date (YYYY-MM-DD, back that morning) or a local time (YYYY-MM-DDTHH:MM, e.g. "snooze 1 hour")` });
const taskFields = {
  title: { type: 'string' },
  notes: { type: 'string' },
  tags: { type: 'array', items: { type: 'string', enum: TAGS }, description: 'Replaces the whole tag list' },
  importance: { type: 'integer', enum: [-1, 0, 1, 2], description: '2 most important, 1 important, 0 normal, -1 want/fun' },
  minutes: { type: ['integer', 'null'], description: 'Estimated minutes' },
  repeat: { type: 'string', enum: ['none', 'fixed', 'flex'] },
  every_n: { type: ['integer', 'null'], description: 'fixed: interval count' },
  every_unit: { type: ['string', 'null'], enum: ['day', 'week', 'month', 'year', null], description: 'fixed: interval unit' },
  ideal_days: { type: ['integer', 'null'], description: 'flex: show up this many days after last done' },
  max_days: { type: ['integer', 'null'], description: 'flex: pressing this many days after last done (default 2x ideal)' },
  last_done: { ...date('flex/fixed: date last done'), type: ['string', 'null'] },
  show_from: { ...date('Hidden until this date'), type: ['string', 'null'] },
  due_on: { ...date('one-off: pressing from; fixed: next occurrence'), type: ['string', 'null'] },
  deadline: { ...date('Real-consequence deadline'), type: ['string', 'null'] },
  remind_at: { type: ['string', 'null'], description: 'Local YYYY-MM-DDTHH:MM reminder time (window tasks: set automatically)' },
  on_days: { type: ['string', 'null'], pattern: '^[0-6]{1,7}$', description: 'fixed: only on these weekdays, digits Sun=0..Sat=6, e.g. "01234"' },
  window_start: { type: ['string', 'null'], pattern: '^\\d{2}:\\d{2}$', description: 'Doable from this local HH:MM. fixed: lapses at window_end; none/flex: just hidden outside the hours' },
  window_end: { type: ['string', 'null'], pattern: '^\\d{2}:\\d{2}$', description: 'Window closes at this local HH:MM (<= start means after midnight)' },
  routine_id: { type: ['integer', 'null'], description: 'Put the task in this routine (list_routines); null takes it out' },
  routine_pos: { type: ['integer', 'null'], description: 'Position in its routine (new items go last; prefer reorder_routine)' },
  carry: { type: ['string', 'null'], enum: ['lapse', 'roll', 'keep', null], description: 'Routine item still open when the window ends: lapse (default), roll into the next routine, or keep until done' },
  check_at: { type: ['string', 'null'], pattern: '^\\d{2}:\\d{2}$', description: 'Routine item: push a reminder at this local HH:MM if it is still open' },
  show_early: { type: 'boolean', description: 'Routine item: on its due day also show it on its own (Do next) until its routine opens, then in the checklist if still not done. E.g. brush teeth any time, else at bedtime' },
  months: { type: ['string', 'null'], description: 'Seasonal: only in these months, e.g. "1,2,3,4,10,11,12" (null = all year)' },
  accrue: { type: ['number', 'null'], description: 'fixed: amount owed per occurrence that adds up until paid, e.g. 5 for a $5 weekly allowance (null = off)' },
  paid_part: { type: ['number', 'null'], description: 'Part already given toward what is owed (set by give_part; reset when completed). Only to fix the math' },
  blocked_by: { type: ['array', 'null'], items: { type: 'integer' }, description: 'Task ids this one waits for: hidden from Do next until they are all done. Replaces the whole list; [] or null clears it' },
};

const TOOLS = [
  {
    name: 'get_dashboard',
    title: 'What to do next',
    description: 'The ranked "do next" list exactly as the dashboard shows it right now, with the reason for each item, plus what is coming up this week, waiting on others or on another task, held until business hours, and the inbox count.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', default: 10, description: 'How many ranked tasks to return' },
        tag: { type: 'string', enum: TAGS, description: 'Only tasks with this tag (e.g. low_energy)' },
        max_minutes: { type: 'integer', description: 'Only tasks estimated at or under this many minutes' },
      },
    },
    annotations: { readOnlyHint: true },
    run: async (env, a) => {
      const d = await tasks.dashboard(env);
      // Shopping items sit in one group entry; a tag or length filter looks at the items themselves.
      let pool = [...d.next, ...d.more];
      if (a.tag || a.max_minutes) pool = pool.flatMap(t => (t.group ? t.items : [t]));
      if (a.tag) pool = pool.filter(t => t.tags.includes(a.tag));
      if (a.max_minutes) pool = pool.filter(t => t.minutes && t.minutes <= a.max_minutes);
      const item = t => `#${t.id} ${t.title}${t.pressing ? ' [PRESSING]' : ''}${t.why ? ` — ${t.why}` : ''}${t.minutes ? ` (${t.minutes}m)` : ''}`;
      const group = g => [`Shopping list (${g.items.length} items, shown to ${ownerName(env.SETTINGS)} as one card)${g.pressing ? ' [PRESSING]' : ''}:`,
        ...g.items.map(t => `  - ${item(t)}`), ...(env.SETTINGS?.maybe_list_url ? [`  (Maybe-buy list and gift ideas, not to-dos: ${env.SETTINGS.maybe_list_url})`] : [])].join('\n');
      const routineItem = t => `  - ${item(t)}${t.from_routine ? ` (still open from ${t.from_routine})` : ''}${t.check_at ? ` [reminds ${t.check_at} if open]` : ''}`;
      const routineGroup = g => [`${g.emoji ? g.emoji + ' ' : ''}${g.title} routine, ${g.left} of ${g.total} left (shown to ${ownerName(env.SETTINGS)} as one checklist card)${g.why ? ` — ${g.why}` : ''}:`,
        ...g.items.map(routineItem), ...(g.done.length ? [`  done today: ${g.done.map(t => `#${t.id} ${t.title}`).join(', ')}`] : [])].join('\n');
      const line = t => t.group === 'routine' ? routineGroup(t) : t.group ? group(t) : `#${t.id} ${t.title}${t.pressing ? ' [PRESSING]' : ''}${t.why ? ` — ${t.why}` : ''}${t.minutes ? ` (${t.minutes}m)` : ''}${t.tags.length ? ` {${t.tags.join(', ')}}` : ''}`;
      const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.now.weekday];
      const out = [`Now: ${wd} ${d.now.date} ${String(d.now.hour).padStart(2, '0')}:${String(d.now.minute).padStart(2, '0')}. Inbox: ${d.inboxCount} unsorted.`,
        `Critter: ${critters.sentence(await critters.summary(env))}`, '',
        `Do next (${pool.length} available):`, ...pool.slice(0, a.limit || 10).map(line)];
      if (d.later.length) out.push('', 'Later today (window not open yet; can be done early):', ...d.later.map(t => (t.group === 'routine' ? routineGroup(t) : `#${t.id} ${t.title} — ${t.why}`)));
      if (d.upcoming.length) out.push('', 'Coming up this week:', ...d.upcoming.map(t => `#${t.id} ${t.title} — from ${t.from}${t.why ? ` (${t.why})` : ''}`));
      if (d.waiting.length) out.push('', 'Waiting on others:', ...d.waiting.map(t => `#${t.id} ${t.title}`));
      if (d.blocked.length) out.push('', 'Waiting on another task:', ...d.blocked.map(t => `#${t.id} ${t.title} — ${t.why} (blocked_by ${t.blocked_by.map(b => '#' + b).join(', ')})`));
      if (d.notNow.length) out.push('', 'Not now:', ...d.notNow.map(t => `#${t.id} ${t.title} — ${t.why}`));
      return out.join('\n');
    },
  },
  {
    name: 'list_tasks',
    title: 'List tasks',
    description: 'List tasks by status (default active), optionally filtered by text or tag. Use status "inbox" to process captured items.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['inbox', 'active', 'done', 'archived', 'all'], default: 'active' },
        query: { type: 'string', description: 'Case-insensitive match on title or notes' },
        tag: { type: 'string', enum: TAGS },
      },
    },
    annotations: { readOnlyHint: true },
    run: async (env, a) => compactList(await tasks.listTasks(env, a)),
  },
  {
    name: 'get_task',
    title: 'Get task',
    description: 'Full details of one task, including its 10 most recent completions.',
    inputSchema: { type: 'object', properties: { id }, required: ['id'] },
    annotations: { readOnlyHint: true },
    run: async (env, a) => ({ ...(await tasks.getTask(env, a.id)), recent_completions: await tasks.listCompletions(env, { taskId: a.id, limit: 10 }) }),
  },
  {
    name: 'add_task',
    title: 'Add task',
    description: 'Create a task. Give `text` in quick-add syntax and/or explicit fields (explicit fields win). Status defaults to active; use "inbox" for unsorted captures.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Quick-add text, e.g. "Clean gutters every 120-180 days #alone 90m"' },
        status: { type: 'string', enum: ['active', 'inbox'], default: 'active' },
        ...taskFields,
      },
    },
    run: async (env, a) => compactTask(await tasks.createTask(env, a, a.status || 'active')),
  },
  {
    name: 'update_task',
    title: 'Update task',
    description: 'Change fields on a task (only the fields you pass). Also used to move inbox items to active, or to archive. Do not use this to mark tasks done: use complete_task.',
    inputSchema: {
      type: 'object',
      properties: { id, status: { type: 'string', enum: ['inbox', 'active', 'archived'] }, snooze_until: snoozeUntil('Hide until'), ...taskFields },
      required: ['id'],
    },
    run: async (env, { id: taskId, ...patch }) => compactTask(await tasks.updateTask(env, taskId, patch)),
  },
  {
    name: 'give_part',
    title: 'Give part of an amount owed',
    description: 'For a task that adds up (accrue): record that part of what is owed was given today, e.g. $5 of $10. Giving the whole amount (or more) completes it like complete_task.',
    inputSchema: { type: 'object', properties: { id, amount: { type: 'number', description: 'Amount given, e.g. 5' } }, required: ['id', 'amount'] },
    run: async (env, a) => {
      const r = await tasks.givePart(env, a.id, a.amount);
      return r.full ? { completed: true, completion_id: r.completionId, task: compactTask(r.task) }
        : { completed: false, given: r.given, still_owed: r.owed, task: compactTask(r.task) };
    },
  },
  {
    name: 'complete_task',
    title: 'Complete task',
    description: 'Mark a task done (or log a chore as done). One-offs become done; fixed repeats advance to the next occurrence; flex chores reset from the done date. Returns a completion_id for undo.',
    inputSchema: {
      type: 'object',
      properties: {
        id,
        date: date('Date it was actually done, if not today'),
        note: { type: 'string', description: 'Optional note, e.g. "done by my partner"' },
      },
      required: ['id'],
    },
    run: async (env, a) => {
      const r = await tasks.completeTask(env, a.id, a);
      const w = r.reward;
      const news = w.graduated ? `${w.graduated.name} is all grown up and heading out into the world! A new egg has arrived.`
        : w.hatched ? 'The egg hatched!' : w.evolved ? `${w.critter.name} grew into a new form!` : w.levelUp ? `${w.critter.name} reached level ${w.critter.level}!` : '';
      return { completion_id: r.completionId, task: compactTask(r.task), critter: `+${w.xp} XP${w.why ? ` (${w.why})` : ''}. ${news} ${critters.sentence(w.critter)}`.replace(/\s+/g, ' ') };
    },
  },
  {
    name: 'undo_completion',
    title: 'Undo completion',
    description: 'Reverse a completion, restoring the task exactly as it was before.',
    inputSchema: { type: 'object', properties: { completion_id: { type: 'integer' } }, required: ['completion_id'] },
    run: async (env, a) => compactTask(await tasks.undoCompletion(env, a.completion_id)),
  },
  {
    name: 'snooze_task',
    title: 'Snooze task',
    description: 'Hide a task from the dashboard until a date or a local time later today (or clear the snooze with null).',
    inputSchema: { type: 'object', properties: { id, until: snoozeUntil('Show again at') }, required: ['id', 'until'] },
    run: async (env, a) => compactTask(await tasks.snoozeTask(env, a.id, a.until)),
  },
  {
    name: 'list_completions',
    title: 'Completion history',
    description: 'What was done and when, newest first. Filter by task and/or a start date.',
    inputSchema: {
      type: 'object',
      properties: { task_id: { type: 'integer' }, since: date('Only completions on or after this date'), limit: { type: 'integer', default: 50 } },
    },
    annotations: { readOnlyHint: true },
    run: async (env, a) => tasks.listCompletions(env, { taskId: a.task_id, since: a.since, limit: a.limit }),
  },
  {
    name: 'delete_task',
    title: 'Delete task',
    description: 'Permanently delete a task and its history. Only when the owner explicitly asks; otherwise archive with update_task.',
    inputSchema: { type: 'object', properties: { id }, required: ['id'] },
    annotations: { destructiveHint: true },
    run: async (env, a) => `Deleted #${a.id} "${(await tasks.deleteTask(env, a.id)).title}"`,
  },
  {
    name: 'list_routines',
    title: 'List routines',
    description: 'All routines with their windows, where unfinished items roll to, and every item in order (due today or not).',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
    run: async env => {
      const list = await routines.listRoutines(env);
      if (!list.length) return 'No routines yet.';
      const byId = new Map(list.map(r => [r.id, r]));
      const out = [];
      for (const r of list) {
        const full = await routines.routineWithItems(env, r.id);
        out.push(`Routine #${r.id} ${r.emoji} ${r.name}: ${r.window_start}–${r.window_end}${r.rolls_into ? `, rolls into #${r.rolls_into} ${byId.get(r.rolls_into)?.name}` : ''}${r.notes ? `\n  notes: ${r.notes.replace(/\n/g, ' / ')}` : ''}`,
          ...full.items.map((t, i) => `  ${i + 1}. #${t.id} ${t.title} — carry ${t.carry || 'lapse'}${t.check_at ? `, check ${t.check_at}` : ''}${t.show_early ? ', shows early' : ''}${t.months ? `, months ${t.months}` : ''}`), '');
      }
      return out.join('\n');
    },
  },
  {
    name: 'add_routine',
    title: 'Add routine',
    description: 'Create a routine (a checklist window). Then put tasks in it with update_task / add_task routine_id.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' }, emoji: { type: 'string' },
        window_start: { type: 'string', pattern: '^\\d{2}:\\d{2}$', description: 'Local HH:MM' },
        window_end: { type: 'string', pattern: '^\\d{2}:\\d{2}$', description: 'Local HH:MM, later the same day' },
        rolls_into: { type: ['integer', 'null'], description: 'Routine that takes over items still open (carry roll/keep) when this one ends' },
        notes: { type: 'string', description: 'Shown under the checklist, e.g. things that are always left at the office' },
      },
      required: ['name', 'window_start', 'window_end'],
    },
    run: async (env, a) => routines.createRoutine(env, a),
  },
  {
    name: 'update_routine',
    title: 'Update routine',
    description: 'Change a routine (only the fields you pass).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer' }, name: { type: 'string' }, emoji: { type: 'string' },
        window_start: { type: 'string', pattern: '^\\d{2}:\\d{2}$' }, window_end: { type: 'string', pattern: '^\\d{2}:\\d{2}$' },
        rolls_into: { type: ['integer', 'null'] }, notes: { type: 'string' },
      },
      required: ['id'],
    },
    run: async (env, { id: rid, ...patch }) => routines.updateRoutine(env, rid, patch),
  },
  {
    name: 'reorder_routine',
    title: 'Reorder routine',
    description: 'Set the order of a routine’s items: task ids in the order they get done. Items left out keep their order after these.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, task_ids: { type: 'array', items: { type: 'integer' } } }, required: ['id', 'task_ids'] },
    run: async (env, a) => (await routines.reorder(env, a.id, a.task_ids)).items.map((t, i) => `${i + 1}. #${t.id} ${t.title}`).join('\n'),
  },
  {
    name: 'list_leftovers',
    title: 'Leftovers in the fridge',
    description: 'What is in the fridge, oldest first, with each one’s age. "old" ones (8+ days) probably need throwing out.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
    run: async env => {
      const list = await leftovers.list(env);
      return list.length ? list.map(l => `#${l.id} ${l.name} — ${l.age}${l.old ? ' [probably throw out]' : ''}`).join('\n') : 'No leftovers.';
    },
  },
  {
    name: 'add_leftover',
    title: 'Add leftover',
    description: 'Put a leftover on the list. `text` is quick-add ("Hot dogs fri", "Soup last night", "Chili"); or give name and made_on.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Name with an optional day at the end, looking back; no day = today' },
        name: { type: 'string' },
        made_on: date('Day it was made (today or earlier)'),
      },
    },
    run: async (env, a) => {
      const r = await leftovers.add(env, a);
      return `Added #${r.leftover.id} ${r.leftover.name} (${r.leftover.age}). +${r.reward.xp} XP. ${critters.sentence(r.reward.critter)}`;
    },
  },
  {
    name: 'update_leftover',
    title: 'Fix leftover',
    description: 'Fix a leftover’s name or the day it was made.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, made_on: date('Day it was made') }, required: ['id'] },
    run: async (env, { id: lid, ...patch }) => leftovers.update(env, lid, patch),
  },
  {
    name: 'leftover_gone',
    title: 'Leftover gone',
    description: 'A leftover was eaten up or thrown out: take it off the list (also ticks off its throw-out task if it has one).',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    run: async (env, a) => {
      const r = await leftovers.gone(env, a.id);
      return `${r.leftover.name} is off the list. +${r.reward.xp} XP. ${critters.sentence(r.reward.critter)}`;
    },
  },
  {
    name: 'restore_leftover',
    title: 'Undo leftover gone',
    description: 'Put back a leftover that was marked gone by mistake (takes back its XP).',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    run: async (env, a) => leftovers.restore(env, a.id),
  },
  {
    name: 'remove_leftover',
    title: 'Remove leftover added by mistake',
    description: 'Delete a leftover that should never have been added (takes back its XP). For eaten or thrown-out food use leftover_gone.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
    annotations: { destructiveHint: true },
    run: async (env, a) => `Removed "${(await leftovers.remove(env, a.id)).name}"`,
  },
  {
    name: 'get_settings',
    description: 'The personal settings from the app\'s Settings page: owner_name, partner_name (the ask_partner tag is "Ask <partner_name>", and its name works as a quick-add tag), maybe_list_url (the maybe-buy / gift-idea list, not to-dos) and time_zone (IANA name; blank = the server default). Blank means not set.',
    inputSchema: { type: 'object', properties: {} },
    run: env => getSettings(env),
  },
  {
    name: 'update_settings',
    description: 'Change personal settings (only the ones given; "" clears one). Only when the owner asks.',
    inputSchema: {
      type: 'object',
      properties: {
        owner_name: { type: 'string' },
        partner_name: { type: 'string' },
        maybe_list_url: { type: 'string', description: 'https:// link, or "" for none' },
        time_zone: { type: 'string', description: 'IANA time zone, e.g. America/New_York, or "" for the server default' },
      },
    },
    run: (env, a) => saveSettings(env, a),
  },
  {
    name: 'christmas_countdown',
    title: 'Christmas countdown',
    description: 'The "Change the sign to N days" item in My bedtime (N = days left minus one, since the sign is for tomorrow; Christmas Eve says 0 days and is the last night), for the countdown sign the owner updates at bedtime. Its title updates itself daily; it goes away on Christmas and the countdown turns itself off. Pass on=false when the owner says to stop it (the item is archived), on=true to start it again; leave on out to just check it. There is no notification.',
    inputSchema: { type: 'object', properties: { on: { type: 'boolean' } } },
    run: async (env, a) => {
      const s = typeof a.on === 'boolean' ? await countdown.set(env, a.on) : await countdown.state(env);
      const left = s.days > 0 ? ` ${s.days} day${s.days === 1 ? '' : 's'} until Christmas today.` : '';
      return `Christmas countdown is ${s.on ? `on (bedtime item #${s.task_id ?? '?'} until Christmas Eve)` : 'off'}.${left}`;
    },
  },
];

// Drop empty fields so results stay short.
function compactTask(t) {
  const out = {};
  for (const [k, v] of Object.entries(t)) {
    if (v == null || v === '' || (Array.isArray(v) && !v.length) || ['created_at', 'updated_at'].includes(k)) continue;
    if (k === 'importance' && v === 0) continue;
    if (k === 'repeat' && v === 'none') continue;
    out[k] = v;
  }
  return out;
}
const compactList = list => (list.length ? list.map(compactTask) : 'No tasks match.');

const rpcResult = (rid, result) => ({ jsonrpc: '2.0', id: rid, result });
const rpcError = (rid, code, message) => ({ jsonrpc: '2.0', id: rid, error: { code, message } });

async function handleMessage(env, msg) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id ?? null, -32600, 'Invalid request');
  if (msg.id === undefined) return null; // notification
  const p = msg.params || {};
  switch (msg.method) {
    case 'initialize':
      return rpcResult(msg.id, {
        protocolVersion: VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'taskdash', title: 'TaskDash', version: '1.0.0' },
        instructions: instructions(env.SETTINGS),
      });
    case 'ping':
      return rpcResult(msg.id, {});
    case 'tools/list':
      return rpcResult(msg.id, { tools: TOOLS.map(({ run, ...t }) => t) });
    case 'tools/call': {
      const tool = TOOLS.find(t => t.name === p.name);
      if (!tool) return rpcError(msg.id, -32602, `Unknown tool: ${p.name}`);
      try {
        const out = await tool.run(env, p.arguments || {});
        return rpcResult(msg.id, { content: [{ type: 'text', text: typeof out === 'string' ? out : JSON.stringify(out, null, 1) }] });
      } catch (e) {
        if (e instanceof tasks.HttpError) return rpcResult(msg.id, { content: [{ type: 'text', text: e.message }], isError: true });
        throw e;
      }
    }
    default:
      return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function handleMcp(req, env) {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
  let body;
  try { body = await req.json(); } catch { return Response.json(rpcError(null, -32700, 'Parse error'), { status: 400 }); }
  const batch = Array.isArray(body);
  const replies = (await Promise.all((batch ? body : [body]).map(m => handleMessage(env, m)))).filter(Boolean);
  if (!replies.length) return new Response(null, { status: 202 });
  return Response.json(batch ? replies : replies[0]);
}
