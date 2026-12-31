# agent-chat

Runs one turn of an agent (JARVIS, Trinity, Vision and the rest) and streams it as JSON lines. LangGraph runs the
loop, Claude answers, prompts come from the `prompts` table. How agents work: `docs/agent-system.md`.

| Where | What |
|---|---|
| `index.ts` | Who is asking, for which workspace, with which money. Then hands over to `turn/streamTurn.ts` |
| `agents.ts` | `AGENT_CONFIGS`: each agent, the roles it is open to, the tools it lists |
| `turn/` | One turn, in order: `executeTurn` (choose the agent, gather, run), `toolkits` (what starts bound), `toolBinder` (build it), `systemPrompt`, `conversation`, `directTool` (a tool with no model call), `streamTurn` (stream, bill, remember, recover) |
| `tools/` | The tool table: one line per tool, in a `group(...)` that says who may have it |
| `lib/` | `graph` (the model and tool loop), `routing`, `models`, `access`, `billing`, `memory`, `toolLog`, `runtime` (libraries loaded on the first request, because the edge allows about two seconds to boot) |

To add a tool: write it in `_shared/tools/`, add its line in `tools/`, list it on an agent in `agents.ts`, put it in a
toolkit in `src/components/features/ai/agentTools/`, then `npm run tools:manifest`.

Check it: `deno check index.ts`, `npm run smoke:agent-chat`, `npx vitest run tests/unit/toolkitCoverage.test.ts`.
