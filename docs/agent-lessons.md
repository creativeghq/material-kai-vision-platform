# Agent Lessons

What an agent has learned about doing its job in ONE workspace (#640). A lesson is a single
imperative with its trigger — "WHEN drafting a quote ALWAYS state the unit of sale on every line" —
that is injected into that agent's prompt for every teammate in the workspace. Lessons never leave
the workspace that taught them.

This is separate from long-term memory. Memory holds facts about a person and their business;
lessons hold how to do the work.

## Where a lesson comes from

| Source | How |
|---|---|
| Review | An on-demand model review of turns that carried an outcome signal. |
| Person | An owner or admin writes one under Profile → Agent Lessons, or dictates it to the agent (`my_agent_lessons`, action `add`, Approve/Decline). |
| Operator | A platform admin writes one for a workspace. |

## Signals

Signals are DERIVED by `agent_turn_signals()`; there is no signals table.

| Kind | Meaning | Starts a review |
|---|---|---|
| `tool_failure` | A tool call failed and the turn never recovered. Transient errors are excluded. | yes |
| `rated_down` | Thumbs down. Carries the person's "what was wrong?" answer when they gave one. | yes |
| `hedged` | The reply said it could not see, reach or do something. | yes |
| `draft_edited` | A person rewrote an AI-drafted customer reply before sending it. | yes |
| `rated_up` | Thumbs up. Context only. | no |
| `platform_fault` | The platform itself was broken: a missing key, an unpaid provider, a refused permission. Shown to the operator; never the subject of a lesson. | no |

`agent_tool_error_is_transient()` and `agent_tool_error_is_platform_fault()` are the two
classifiers. A new provider error wording belongs in one of them.

## The review

Nothing is scheduled. After an internal agent turn, `agents_due_for_lesson_reflection()` names
every agent in the workspace with unreviewed signals, the one that just ran or not, and each is
reviewed through `claim_agent_lesson_reflection` → model → `complete_agent_lesson_reflection`.

- The gate is SQL: 30 minutes idle, 4 hours between runs per (workspace, agent), doubling after a
  failure, giving up after three. All constants live in `agent_lesson_policy()`.
- The reviewer prompt is the `prompts` row `agent_lesson_reviewer`. Output is a strict JSON schema.
  Turns and lessons are cited by NUMBER and mapped back to ids in code, so the model cannot name an
  id it was not shown.
- The run is billed to the workspace as `<agent>:lessons` through `log_agent_usage`, after a credit
  preflight.
- `agent_lesson_reflections` is the run ledger.

## What the writer refuses

`complete_agent_lesson_reflection` is the only writer for reviewed lessons. It refuses a lesson that:

- cites no turn from the window it was shown;
- duplicates an active lesson, or repeats wording a person retired;
- rests only on evidence behind a lesson a person retired;
- names a company or contact from the workspace's own CRM (`agent_lesson_names_a_party`);
- would take the agent past `max_active`.

## Injection

`loadActiveLessons` (`_shared/agent-lessons.ts`) reads the lessons for one workspace and agent and
fences them as data in a `<learned_lessons>` block, after the cached prompt prefix. Up to
`max_injected` are carried. Past that, `select_agent_lessons` ranks them against the request, with
person-written lessons first.

`agent_turns.lesson_ids` records exactly which lessons a turn carried.

A customer-facing turn (Inbox reply, audience `customer`) never carries the internal lessons. It
carries only the lessons of the pseudo-agent `inbox-reply`, which are learned from `draft_edited`
signals. The reviewer for those sees the draft and what the person sent instead, never the
customer's own words.

## Is a lesson working

`agent_lesson_effectiveness(workspace)` answers per lesson:

| Verdict | Meaning |
|---|---|
| `holding` | Carried on at least `effect_min_turns` turns with no repeat of the failure. |
| `recurring` | The same tool failed again on `recurrence_flag` or more turns that carried the lesson. |
| `too_early` | Not enough turns yet. |
| `not_measurable` | No tool failure behind the lesson, so there is nothing to count. |

A `recurring` lesson is marked STILL FAILING in the next review, which is asked to rewrite or
retire it. Nothing retires a lesson automatically.

## Surfaces

- **Profile → Agent Lessons**: the list, the evidence, the working verdict, Add and Retire
  (owner/admin). A teammate's evidence shows the date only.
- **/admin → Agent Harness → What the Agents Are Learning**: signals, runs and lessons per agent,
  platform faults, lessons that are not working, and cross-workspace patterns. A pattern is the
  same reviewed lesson reached in `pattern_min_workspaces` workspaces; it is a proposal to edit the
  agent's prompt and is never applied automatically.
- **Notification**: `agent_lesson_learned` goes to owners and admins through a seeded default flow
  they can mute.
- **Agent tool**: `my_agent_lessons` (list, add, retire).

## Probes

`agent.lessons_reflection_silent` and `agent.lesson_injection_missing`, both with autoheal off.

Guarded by [tests/unit/agentLessons.test.ts](../tests/unit/agentLessons.test.ts).
