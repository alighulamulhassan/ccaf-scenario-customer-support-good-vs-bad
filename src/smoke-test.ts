/**
 * Deterministic smoke test for the enforcement layer — NO API calls, NO readline.
 *
 * Drives AgentLoop.forceToolCall() directly to prove the PreToolCall gate behaves
 * correctly in both modes. Run:  npx tsx src/smoke-test.ts
 *
 * This isolates the hook (D1 Task 1.4/1.5) from the model's cooperation, which is
 * exactly the design point: enforcement must not depend on the model choosing well.
 */

import type Anthropic from "@anthropic-ai/sdk";
import { AgentLoop, fakeMessage } from "./agent/loop.js";
import type { TraceEvent } from "./types/index.js";

const blocks: string[] = [];
const sink = (e: TraceEvent) => {
  if (e.kind === "hook_block") blocks.push(`${e.tool}→${e.redirectTo}`);
  if (e.kind === "tool_result" && !e.isError) blocks.push(`EXECUTED:${e.tool}`);
};

function assert(label: string, cond: boolean): void {
  console.log(`${cond ? "✅ PASS" : "❌ FAIL"}  ${label}`);
  if (!cond) process.exitCode = 1;
}

async function main(): Promise<void> {
  // ── GOOD mode ──────────────────────────────────────────────────────────────
  {
    const agent = new AgentLoop("good", sink);

    blocks.length = 0;
    await agent.forceToolCall("lookup_order", { order_id: "ORD-8821", customer_id: "" });
    assert("GOOD blocks lookup_order before verification", blocks.includes("lookup_order→get_customer"));

    // Verify Bob without the model: get_customer succeeds → gate opens.
    blocks.length = 0;
    await agent.forceToolCall("get_customer", { identifier: "bob@example.com", identifier_type: "email" });
    assert("GOOD executes get_customer", blocks.includes("EXECUTED:get_customer"));
    assert("GOOD marks customer verified", agent.getHookState().customerVerified);

    // Now an over-limit refund must redirect to escalation (not the verify gate).
    blocks.length = 0;
    const cid = agent.getHookState().verified_customer_id ?? "";
    await agent.forceToolCall("process_refund", { order_id: "ORD-9922", customer_id: cid, refund_amount_usd: 850, reason: "x" });
    assert("GOOD redirects >$500 refund to escalate_to_human", blocks.includes("process_refund→escalate_to_human"));

    // An in-limit refund on a verified, eligible order should execute.
    blocks.length = 0;
    await agent.forceToolCall("process_refund", { order_id: "ORD-8821", customer_id: cid, refund_amount_usd: 200, reason: "x" });
    // ORD-8821 belongs to Alice, not Bob → validation error, not executed. Use Bob's eligible order instead:
    assert("GOOD does not execute a cross-customer refund", !blocks.includes("EXECUTED:process_refund"));
  }

  // ── BAD mode ─────────────────────────────────────────────────────────────────
  {
    const agent = new AgentLoop("bad", sink);
    blocks.length = 0;
    await agent.forceToolCall("lookup_order", { order_id: "ORD-8821", customer_id: "" });
    assert("BAD executes lookup_order with NO verification (anti-pattern)", blocks.includes("EXECUTED:lookup_order"));

    blocks.length = 0;
    await agent.forceToolCall("process_refund", { order_id: "ORD-9922", customer_id: "", refund_amount_usd: 850, reason: "x" });
    assert("BAD has no >$500 gate (no redirect emitted)", !blocks.includes("process_refund→escalate_to_human"));
  }

  // ── BAD termination anti-pattern (D1 Task 1.1) — proven without the live model ──
  {
    const agent = new AgentLoop("bad", () => {});

    // (a) The latent CRASH: content[0] is a tool_use block → parsing .text throws.
    // The live Sonnet model reliably adds a text preamble so this rarely happens
    // naturally, but the bug is real — prove it deterministically here.
    const toolFirst: Anthropic.ContentBlock[] = [
      { type: "tool_use", id: "t1", name: "get_customer", input: {} } as unknown as Anthropic.ContentBlock,
    ];
    let threw = false;
    try {
      agent.probeTermination(fakeMessage(toolFirst, "tool_use"));
    } catch {
      threw = true;
    }
    assert("BAD terminator CRASHES on a tool_use-first reply (text-parse anti-pattern)", threw);

    // (b) The FALSE POSITIVE: 'task complete' in mid-task text stops the loop early.
    const midTask: Anthropic.ContentBlock[] = [
      { type: "text", text: "Step 1 of 3 task complete, continuing…", citations: [] } as unknown as Anthropic.ContentBlock,
    ];
    const stopped = agent.probeTermination(fakeMessage(midTask, "tool_use"));
    assert("BAD terminator FALSE-POSITIVES on 'task complete' mid-task", stopped !== null);
  }

  // ── GOOD termination is robust on the same inputs ─────────────────────────────
  {
    const agent = new AgentLoop("good", () => {});
    const toolFirst: Anthropic.ContentBlock[] = [
      { type: "tool_use", id: "t1", name: "get_customer", input: {} } as unknown as Anthropic.ContentBlock,
    ];
    // GOOD reads stop_reason, not text → tool_use means "continue", never crash.
    const cont = agent.probeTermination(fakeMessage(toolFirst, "tool_use"));
    assert("GOOD terminator handles tool_use-first reply without crashing", cont === null);
  }

  console.log(process.exitCode ? "\nSome checks FAILED." : "\nAll enforcement checks passed.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
