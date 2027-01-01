# Headquarters (operator admin), Agent Harness and Agent Ops

Every `/admin/*` route renders inside `AdminLayout` (`src/components/Admin/HQ/AdminShell.tsx`): the HQ
rail on the left and the page's own sections as top tabs (`HqTabbedPage`). The rail is ONE list,
`ADMIN_NAV` in `src/components/Admin/HQ/adminNav.ts`; the Overview's area cards read the same list.
All pages sit behind `AdminGuard`; the RPCs behind them are SECURITY DEFINER and self-guard on
`is_platform_operator()` / `is_platform_admin()`, so a non-operator member is refused server-side.

## The rail

| Group | Page | Route |
|---|---|---|
| — | Overview | `/admin` |
| Agents | Agent Harness | `/admin/agents` |
| Agents | Agent Ops | `/admin/agent-ops` |
| Agents | AI Configurations | `/admin/ai-configs` |
| Data & Pipeline | Job Queue | `/admin/async-queue-monitor` |
| Data & Pipeline | Ingestion Quality | `/admin/ingestion-quality` |
| Data & Pipeline | Website Quality | `/admin/website-quality` (a factory opens at `/admin/website-quality/:id`) |
| Data & Pipeline | Materials Data | `/admin/materials-data` (source documents open at `/admin/documents/:documentId`) |
| Data & Pipeline | Knowledge Base | `/admin/knowledge-base` |
| Data & Pipeline | Data Health | `/admin/data-health` |
| Operations | System Health | `/admin/system-health` (Services / Generation Providers / Capabilities / Storage) |
| Operations | Search Analytics | `/admin/search` |
| Operations | Services & Billing | `/admin/billing` (prices read from `ai_model_pricing`) |
| Operations | Platform Overview | `/admin/platform` |
| Operations | Approvals | `/admin/approvals` (one page, a tab per queue with pending counts) |
| Platform | Modules & Plans | `/admin/modules` (Modules, Subscribers, Plans, Platform Keys, API Keys) |
| Platform | Master Catalog | `/catalog-master` |

Rail badges come from one read, `admin_hq_attention()`.

**Retired addresses.** `/admin/operations?tab=…` redirects to the page that tab became
(`OperationsRedirect`), so stored notification links still land. `/admin/background-agents` redirects
to `/admin/agent-ops?tab=background-agents`, `/admin/supplier-claims` to
`/admin/approvals?tab=supplier-claims`. `/admin/logs` is gone: `system_logs` is read as evidence by the
Ops desk (`ops_recent_errors`, `ops_case_evidence`), WARNING and above only. Push Notifications moved
to the operator-only **Operator Hub** in the Apps menu, beside Emails and WhatsApp Campaigns.

## Overview (`/admin`)

An attention-first list, each problem once (`attentionRows.ts`): every open Agent Ops case, the agent
alerts that have no case, catalogues waiting on a quality review, pending approvals and enabled
providers with no health probe.

**Void** closes an item with nothing left to do; a reason is required, and the **Voided** filter shows
it with **Restore**. An approval cannot be voided: somebody is waiting for the answer.

- A case: `admin_ops_case_action(…, 'void', reason)` sets it `dismissed` and, for an integrity check,
  sets its open findings to `ignored` with the same reason. It returns when the check finds something
  that was not voided, or when the problem clears and comes back.
- An agent alert has no case, so `admin_attention_voids` hides it for 7 days, the window it is
  measured over.

Then headline numbers (from `admin_agent_harness_overview`) and an
Explore card per rail destination, plus links to Sentry and the MIVAA / edge API docs.

## Agent Harness (`/admin/agents`)

One dense page derived in SQL by `admin_agent_harness_overview(p_days)`, with sections Needs
Attention, Health, Agents & Models, Work & Quality, Tools, Failures, Quality, Automation, Memory &
Knowledge and Conversations. Rates divide by what succeeded and render `—` when there is nothing to
divide by.

- **Turn spine — `agent_turns`.** agent-chat opens a `running` row when a turn's stream starts and
  closes it on every exit with a status (`ok`, `error`, `refused`, `max_tokens`, `empty`,
  `invalid_tool_call`, `cancelled`), plus stop reason, model steps and time to first output.
  A row still `running` after 5 minutes is a lost turn (the isolate died).
  `agent_tool_call_logs.turn_id` ties every tool call to its turn.
- **Trace.** `admin_agent_conversation_trace(id)` returns one conversation as a single timeline of
  messages, model turns (tokens, cache, cost, latency), turn records with their verdict, and tool calls
  with arguments and results. Opened as a sheet; `?trace=<conversation id>` deep-links it.
- **Work & Quality.** `admin_agent_work_quality(p_days)` groups every `ai_usage_logs` operation into
  areas through the `ai_work_areas` / `ai_work_operations` registry (longest prefix wins; an unmatched
  operation is listed as unclassified, never dropped), compares each area to the previous window, and
  reports content quality per writer from `ai_content_outputs` (one row per generated social post or
  email copy: check status, warning codes, avoid-list hits, outcome, edited before it went out) and SEO
  article scores.
- **Quality.** Golden eval cases (`agent_eval_cases`) are created, edited, deactivated and re-run from
  the inline case manager; see [agent-evaluation.md](agent-evaluation.md). The **Unmet Requests** panel
  reads `agent_conversation_audit(p_days)`.
- **Automation.** Background agents and flows, including stuck runs. A background agent's cost is
  derived from the log (`ai_usage_logs.agent_run_id` → `agent_run_cost_usd()`); there is no stored
  run-cost column.

## AI Configurations (`/admin/ai-configs`)

Tabs: **Prompts** (one editor for every `prompts` row — agent, tool, extraction and template prompts —
with Type / Stage / Category / Status filters derived from the rows; writes go through
`create_prompt_with_history` / `update_prompt_with_history`, so every change lands in
`prompt_history`), **Chat Starters** (same audited RPCs), **Writing Rules** and **Model Pricing**
(`ai_model_pricing`, the one USD source).

## Agent Ops (`/admin/agent-ops`)

Where JARVIS hands platform problems to two sub-agents, Stark and Veritas. Tabs: **Cases**,
**Agents**, **Background Agents**, **Servers**, **Processes**; window 24h / 7d / 30d.

**Cases.** `ops_sync_cases()` runs every 15 minutes and opens ONE case per problem source in
`ops_cases`: an integrity check with open findings, a failing generation provider, a failed or stalled
job, a failing background agent, an agent tool failing 20%+ of its calls, and a server (a non-ok
maintenance run, no run for 7 days 8 hours, an open nginx.org advisory, disk over 80%). A case
resolves itself when its source clears. Statuses: `open`, `investigating`, `awaiting_review`,
`escalated` (shown as **Needs You**), `resolved`, `dismissed` (shown as **Voided**). `ops_record()` is the one place a case
changes hands; every step is an `ops_case_events` row linked to the turn's trace.

**A review is one JARVIS turn** in toolkit `ops-desk` (platform operator only), started by **Run
Review** or, when the **Scheduled Review (Every 3h)** switch is on (`ops_desk_settings`, off by
default), by `ops_review_cron`; server cases are reviewed automatically when `auto_review_server` is
on. Each review is an `ops_reviews` row; one that never became a turn counts as failed.

- `ask_stark` — a real tool loop bound to one case: reads the evidence and logs, re-checks, applies a
  fix ONLY where the operator already enabled an unattended heal, and files an outcome: `fixed`,
  `not_a_problem`, `needs_operator` or `needs_code_change`.
- `ask_veritas` — re-reads the evidence, re-checks a claimed fix and confirms or rejects. Rejected
  twice, the case goes to a person. On a server case Veritas judges by `server_probe` (an outside check
  of the public health URL that must report `healthy`), never by the server's own report.
- Both see cron jobs and recent migrations. Every sub-agent step is logged to `agent_tool_call_logs`
  under its own agent id and its cost to `ai_usage_logs`.
- The operator can **Mark resolved** or **Void** a case from its sheet (Timeline, Evidence).

**Agents** lists JARVIS, Stark, Veritas, the four analysis sub-agents and every background agent:
runs, failure rate, latency, cost; Veritas's confirm/reject split is how often Stark is right.
**Background Agents** is the editor described in [background-agents.md](background-agents.md).
**Processes** lists reviews, background agent runs and cron jobs.

**Servers** (#590). The MIVAA server maintains itself every Sunday night and reports to the
`server-maintenance-report` edge function: HMAC over `timestamp.body` per server, checked before the
body is parsed, failing closed; `action=poll` hands the server an on-demand run requested with **Run
Now**. Runs land in `server_maintenance_runs` (service-role only; read through
`admin_server_maintenance`, which never returns the secret). After storing a run the function probes the
server from outside and emits `server_maintenance_completed`; `ask_veritas` emits the same event when it
rules on a server case. A locked system-default flow delivers it to the root workspace's owners and
admins; a resent report is ignored, so each run rings once. JARVIS has `server_maintenance_status` and
`request_server_maintenance` (Approve/Decline).

## Website Quality (`/admin/website-quality`)

How well each manufacturer's data on the public website has been checked (#722). Three separate scores,
**Facts**, **Prices** and **Content**, never averaged into one. A score says how well we checked, not that
every fact is right. Tabs: **Factories**, **Problems** (the named check cases, with the ones not looked for
yet shown as Unknown), **Updates**, **Needs You** and **Runs**. A factory opens to its open problems, series, sources and score history.

What a run finds is one of four things, counted apart:

| Group | Meaning |
|---|---|
| **Problem** | May be wrong on the website. The only group in the Problems figure |
| **Maker Question** | The maker's own documents disagree. One line per question, naming every series it concerns; slip ratings are a case of their own, at high weight |
| **Missing Information** | Nobody has the fact: no price, no material, little text |
| **Reviewed** | Looked at and right as it is. Listed in the website repository against the exact words of the finding, so a changed price or photo opens it again |

- **Computed elsewhere, stored here.** A workflow in the website repository scores every manufacturer when
  its data or a scorer changes, and posts the result to the `website-quality-report` edge function. The
  platform never recomputes a score.
- **Four product types.** Tiles, boilers, heat pumps and bathroom furniture, each its own report, so a maker of
  two types has two rows. The weekly agents change tiles only. For the other three the energy class is compared
  with the EU registry where the model is listed; the page checklist and repeated photos show as Not Measured.
- **Signed.** HMAC over `timestamp.body` with `WEBSITE_QUALITY_SECRET`, checked before the body is parsed;
  an unset secret answers 503. The website repository holds the same value as `QUALITY_REPORT_SECRET`.
- **Stored once.** `website_quality_ingest` writes the whole report in one transaction, keyed on the run's
  own id. A report older than the last one adds history and changes nothing else.
- **A run that never reports** stays open until the stuck-run reaper fails it, and a failed run opens an
  Agent Ops case.
- **A problem closes only when a run looked for it and did not find it.** A case the run did not check
  keeps its findings.
- **CRM company.** Linked by itself only when exactly one company of the root workspace has the same
  website, the brand, or the same name. Anything else waits as **To Confirm**. Company details are read
  from the CRM, never copied.
- **Operator only.** The four `website_quality_*` tables have no grant for signed-in users; every read and
  edit goes through functions guarded by `is_platform_operator()`.

### The weekly agents

Three background agents keep the website right: `website-prices` (Mondays), `website-facts` (Wednesdays) and
`website-arrivals` (Fridays). All are off until switched on in **Runs**, and can be started there by hand while off. The work itself
runs on GitHub, in the website repository; the platform starts it, stores what it reports and decides.

- **Nothing goes live by itself.** An agent opens one pull request. The repository's full checks run on it
  and report back; only then is it **Ready to Approve** in **Updates**. Approving merges exactly the commit
  that was checked. If the deploy or the live check fails, the website takes the update back and says so.
- **One update at a time.** A new run waits while another agent's update is undecided. The prices
  and arrivals agents replace their own waiting update.
- **Needs You** holds what an agent may not decide: a price that moved far, a source it cannot read, a fact
  that contradicts one already checked. An answer is used by the next run.
- **New Arrivals** reads every tile maker's own website for what our pages do not have. New catalogues go in the
  update. A new colour waits for **Add to the Page**. A new series, style or decor is told with its sizes and
  link, and answered **Seen To**: the agent never makes a page. It also reads the catalogues approved on the
  platform in the last 180 days (`website_quality_catalogue`), and starts by itself when one is approved. What was there on the first reading is not told.
  It uses no AI; a website that refuses a plain request is read in a browser.
- **AI only through the platform.** The facts agent asks `website-quality-report?action=read` for its two
  separate readings. The prompts are `website_facts_reader` and `website_facts_second_reader` in `prompts`,
  the cost is logged against the run, and the weekly limit is checked before each reading.
- **GitHub connection.** `website-quality-admin` works through a GitHub App limited to the website
  repository (actions, contents, pull requests). **Connect GitHub** creates it from our list of rights;
  its key is stored in `platform_secrets`.
- **Notices.** The `website_update_ready` event bells the root workspace's owners and admins.
- JARVIS reads the same figures with the `website_quality` tool; it cannot approve or answer.

## Related

- [agent-system.md](agent-system.md) — agents, routing, approvals
- [agent-evaluation.md](agent-evaluation.md) — coverage baseline, audit, golden cases
- [background-agents.md](background-agents.md) — the runner framework
- [data-integrity-framework.md](data-integrity-framework.md) — the checks that open integrity cases
