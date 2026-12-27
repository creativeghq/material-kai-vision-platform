# Background Jobs

One list, one history and one engine for everything the platform does on its own.

**Page:** Admin → Agent Ops → Processes (`/admin/agent-ops?tab=processes`), panel Background Jobs. **Agent:** JARVIS tool `platform_jobs` (platform operator only).

## The parts

| Part | What it is |
|---|---|
| `platform_jobs` | The list: name, plain description, area, `risk` (`standard` / `money` / `legal`), schedule (UTC), what to call, time limit, `gate`, `retry_safe`. Written by migrations only, because `command` and `gate` are executed as SQL. No client can read or write it. |
| `platform_job_runs` | The history: one row per run with its real outcome. Kept 15 days, and always the newest 10 runs of each job. |
| `job-engine-requests` | pg_cron, every minute: `platform_job_tick()`. Collects the answers of earlier requests, records the jobs that keep their own timer, starts the requests that are due. |
| `job-engine-database` | pg_cron, every minute: `platform_job_run_database()`. Runs the due SQL jobs one after another, each in its own transaction. |
| Background agents | Stay in `background_agents` / `agent_runs`; the page and the tool show them in the same list. The engine job `agent-scheduler` starts them. |

pg_cron opens one database connection per timer. With 111 timers, the ones that shared a minute ran out of connections and were lost with `job startup timeout`, 44 runs in one day (measured 2026-12-27). The engine needs two connections whatever the number of jobs.

## What the engine guarantees

- **A missed run is caught up.** A job is due when `next_run_at` has passed, not when the clock shows its minute. It runs once, late, never once per missed slot.
- **Never two at once.** A job whose previous run is still going waits. `allow_overlap` is only for the two schedulers that read the current minute themselves (`agent-scheduler`, `flow-scheduler`).
- **The real outcome.** A request counts as `succeeded` only when the function answered below 400 and did not say `success: false`. `no_answer` means it took longer than `timeout_ms` and may still have finished; it is unknown, not failed.
- **A time limit.** `timeout_ms` for requests; the database's 120-second statement limit for SQL jobs.
- **Retry only where repeating is harmless.** `retry_safe` gives one second try after 5 minutes. A CHECK refuses it on `money` and `legal` jobs.
- **A failure becomes a case.** `ops_sync_cases` opens a `scheduled_job` case when a job fails twice in a row, or once with an hour or more to the next run. Money and legal jobs open it as critical.
- **The engine is watched from outside.** `ops-sync-cases` keeps its own timer and opens a critical case when either lane is silent for 10 minutes, and the scheduled GitHub monitor fails when `platform-health-check` goes stale.

Money and legal jobs have no off switch, on the page or in the tool. Only background agents can be switched or started by hand.

## Jobs that keep their own timer

`ops-sync-cases` (it reports a stopped engine), `cron-run-details-cleanup-daily`, `pg-net-response-vacuum-daily` (`VACUUM` cannot run inside the engine) and `lexicon-site-terms-nightly` (about 90 seconds, it would hold up the others). They are on the list and in the history like the rest.

## Adding a job

1. **Which kind?** It uses AI, costs money or needs a person's eye → a background agent ([background-agents.md](background-agents.md)). Simple housekeeping → a scheduled job.
2. Insert one row into `platform_jobs` in the same migration as the function it calls. Never `cron.schedule`.

```sql
insert into public.platform_jobs (key, name, description, area, runner, kind, schedule, command, retry_safe)
values ('old-things-prune', 'Old Things Clean-Up', 'Deletes old things.', 'Clean-Up', 'engine', 'database', '40 3 * * *', 'select public.prune_old_things()', true);
```

A request job sets `kind = 'request'`, `path`, `body`, `auth` (`cron` / `service` / `both`) and `timeout_ms` instead of `command`. A job over about 30 seconds of SQL gets its own timer: `runner = 'timer'` plus a pg_cron row with the same name.

`lint_platform_jobs()` lists a timer nobody listed, a job held twice, and a missing lane. The `db.platform-jobs` smoke check holds it at zero.

`platform_job_release(key)` gives a moved job its original timer back; `platform_job_adopt(key)` moves it onto the engine again. Both are for a migration or the SQL editor.
