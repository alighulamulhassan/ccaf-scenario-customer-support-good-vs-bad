/**
 * Entry point — interactive CLI for the Customer Support Resolution Agent.
 *
 *   npm run good   → the CCA-F best-practice implementation
 *   npm run bad    → the same scenario built with the documented anti-patterns
 *
 * The right-hand "[internals]" trace lines are the teaching aid: they show each
 * LLM call, the stop_reason, every tool call, whether the hook fired, and how the
 * loop decided to terminate — so the audience SEES why GOOD works and BAD breaks.
 *
 * D1: human-in-the-loop entry point.  D5: one AgentLoop instance persists history,
 * CaseFacts, and hook state across every turn of the session.
 */

import * as readline from "node:readline";
import { loadEnv } from "./shared/load-env.js";
import { AgentLoop } from "./agent/loop.js";
import type { DemoMode, TraceEvent } from "./types/index.js";

loadEnv(); // pull ANTHROPIC_API_KEY from .env if present

const mode: DemoMode = process.argv[2] === "bad" ? "bad" : "good";

// ── ANSI colors (kept tiny; no dependency) ──────────────────────────────────
const c = {
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  cyan: (s: string) => `\x1b[36m${s}\x1b[0m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
};

// Render a trace event as an indented [internals] line.
function renderTrace(ev: TraceEvent): void {
  const tag = c.dim("  [internals] ");
  switch (ev.kind) {
    case "llm_call":
      console.log(tag + c.dim(`→ LLM call (iteration ${ev.iteration})`));
      break;
    case "stop_reason":
      console.log(tag + c.dim(`← stop_reason: `) + c.cyan(ev.value));
      break;
    case "tool_call":
      console.log(tag + c.yellow(`⚙ tool_call: ${ev.tool}`) + c.dim(` ${JSON.stringify(ev.input)}`));
      break;
    case "hook_block":
      console.log(
        tag + c.red(`⛔ HOOK BLOCKED ${ev.tool}`) +
          c.dim(` — ${ev.reason}${ev.redirectTo ? ` → redirect to ${ev.redirectTo}` : ""}`)
      );
      break;
    case "tool_result":
      console.log(
        tag + (ev.isError ? c.red("✗ result") : c.green("✓ result")) +
          c.dim(` ${ev.tool}: ${ev.summary}`)
      );
      break;
    case "termination":
      console.log(tag + c.bold(c.cyan(`■ terminate: ${ev.how}`)));
      break;
    case "note":
      console.log(tag + c.dim(ev.text));
      break;
  }
}

function banner(): void {
  const title = mode === "good" ? c.green("✅ GOOD DESIGN") : c.red("❌ ANTI-PATTERN DESIGN");
  console.log("=".repeat(64));
  console.log(`  Customer Support Resolution Agent  —  ${title}`);
  console.log(`  Model: ${process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-6"}`);
  console.log("=".repeat(64));
  console.log("\n  Test customers:");
  console.log("    alice@example.com  → cust-001, premium, ORD-8821 ($247.50, returnable)");
  console.log("    bob@example.com    → cust-002, standard, ORD-9922 ($850.00, > $500 limit)");
  console.log("    carol@example.com  → suspended account");
  console.log("    ORD-1001           → Alice, $45.00, outside 30-day window");
  console.log(c.dim("\n  Commands: 'state' = hook/case state · 'exit' = quit\n"));
}

async function main(): Promise<void> {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error(c.red("ANTHROPIC_API_KEY is not set.") + " Run:  export ANTHROPIC_API_KEY=sk-ant-...");
    process.exit(1);
  }

  const agent = new AgentLoop(mode, renderTrace);
  banner();

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let closed = false;
  rl.on("close", () => { closed = true; });
  // Guard against re-prompting a closed interface (happens when stdin is piped and
  // hits EOF). In a real interactive session this never fires.
  const prompt = () => { if (!closed) rl.question(c.bold("Customer: "), handleLine); };

  async function handleLine(input: string): Promise<void> {
    const trimmed = input.trim();
    if (trimmed === "exit" || trimmed === "quit") {
      console.log("\nSession ended.");
      rl.close();
      return;
    }
    if (trimmed === "state") {
      console.log("\n" + c.dim("[hook state] ") + JSON.stringify(agent.getHookState(), null, 2) + "\n");
      prompt();
      return;
    }
    if (!trimmed) {
      prompt();
      return;
    }
    // DEMO LEVER:  force <tool> <orderId> [amount]
    // Injects a tool call directly so the PreToolCall gate can be shown blocking
    // on command (Sonnet usually self-regulates and never triggers it). See loop.ts.
    if (trimmed.startsWith("force ")) {
      await handleForce(trimmed);
      prompt();
      return;
    }

    try {
      console.log(); // spacer; internals trace prints during the run
      const reply = await agent.run(trimmed);
      console.log("\n" + c.bold("Agent: ") + reply + "\n");
    } catch (err) {
      // ❌ In BAD mode the text-parsing terminator can throw here — that's the lesson.
      console.log(
        "\n" + c.red("Agent crashed: ") + (err instanceof Error ? err.message : String(err)) +
          (mode === "bad" ? c.dim("\n  (anti-pattern: parsed content[0].text when it was a tool_use block)") : "") +
          "\n"
      );
    }
    prompt();
  }

  // Parse "force <tool> <orderId> [amount]" and inject it straight into the loop.
  // Examples:
  //   force lookup_order ORD-8821        → blocked (no verified customer yet)
  //   force process_refund ORD-9922 850  → blocked (over $500 limit) in GOOD mode
  async function handleForce(line: string): Promise<void> {
    const [, tool, orderId, amount] = line.split(/\s+/);
    if (!tool) {
      console.log(c.dim("  usage: force <get_customer|lookup_order|process_refund> <orderId> [amount]\n"));
      return;
    }
    const input: Record<string, unknown> = {};
    if (orderId) input.order_id = orderId;
    if (amount) input.refund_amount_usd = Number(amount);
    // Use whatever customer id is currently verified (empty string if none).
    input.customer_id = agent.getHookState().verified_customer_id ?? "";
    if (tool === "process_refund") input.reason = "demo-forced refund";
    console.log();
    await agent.forceToolCall(tool, input);
    console.log();
  }

  prompt();
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
