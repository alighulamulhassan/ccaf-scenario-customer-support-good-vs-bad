# CCA-F Customer Support Agent — Good Design vs. Anti-Patterns

A runnable reference for **Scenario 1 (Customer Support Resolution Agent)** from the
Claude Certified Architect — Foundations (CCA-F) curriculum. One codebase, two modes:
flip a switch and watch the **same** retail support scenario succeed under good design
and break under the documented anti-patterns.

## Quick start

```bash
npm install
cp .env.example .env          # then paste your key: ANTHROPIC_API_KEY=sk-ant-...
npm run good                  # ✅ best-practice agent
npm run bad                   # ❌ anti-pattern agent
```

Runs on the **Anthropic API** (`claude-sonnet-4-6` by default; override with
`ANTHROPIC_MODEL`). The `[internals]` trace shows each LLM call, the `stop_reason`,
every tool call, hook blocks, and how the loop terminated — so the design is visible,
not just the chat.

## What it demonstrates

| Concern | ✅ Good | ❌ Anti-pattern | CCA-F |
|---|---|---|---|
| Loop termination | `stop_reason` | parse `"task complete"` text | D1.1 |
| Tool ordering | programmatic hook gate | prompt instruction only | D1.4 |
| $500 refund limit | hook redirect to escalation | prompt-only | D1.5 |
| Tool descriptions | rich, differentiated | minimal, overlapping | D2.1 |
| Tool errors | `errorCategory` + `isRetryable` | `"Operation failed"` | D2.2 |
| Context | CaseFacts + trimmed results | raw record dumps | D5.1 |
| Escalation | calibrated + few-shot | vague / inverted | D5.2 |

Every divergence between the two modes is commented in-code with the exact CCA-F
Task Statement it illustrates — the source doubles as teaching material.

## Layout

```
src/
  index.ts                 CLI entry — picks good|bad, renders the internals trace
  agent/
    loop.ts                agentic loop (stop_reason vs text-parse termination)
    hooks.ts               PreToolCall/PostToolUse gate (active in good, no-op in bad)
    context-manager.ts     CaseFacts + result trimming (good) vs raw dumps (bad)
    system-prompt.ts       calibrated (good) vs vague/inverted (bad) prompts
  shared/
    tools.ts               rich (good) vs minimal (bad) tool schemas
    tool-executor.ts       structured (good) vs generic (bad) errors
    database.ts            shared simulated customers/orders
    load-env.ts            zero-dep .env loader
  mcp-server/index.ts      standalone MCP server (D2.4) over stdio
.mcp.json                  project-scoped MCP config (D2.4)
DEMO.md                    the run-of-show for the live session
```

See **[DEMO.md](DEMO.md)** for the scene-by-scene script.
