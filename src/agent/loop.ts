/**
 * The agentic loop — the core execution engine, in two flavours.
 *
 * D1 Task 1.1: "Implementing agentic loop control flow that continues when
 * stop_reason is 'tool_use' and terminates when stop_reason is 'end_turn'."
 * Explicitly listed anti-pattern: "parsing natural language signals to determine
 * loop termination ... or checking for assistant text content as a completion
 * indicator."
 *
 * ✅ GOOD mode terminates on response.stop_reason === "end_turn".
 * ❌ BAD mode terminates when the assistant's TEXT contains "task complete" — the
 *    exact anti-pattern. It both misfires (the model says "task complete" mid-step)
 *    and can crash when the first content block is a tool_use, not text.
 *
 * D1 Task 1.4/1.5: hook integration (see hooks.ts) — pre-check before every tool
 * call, post-update after success.  D5: results trimmed before entering context.
 */

import Anthropic from "@anthropic-ai/sdk";
import type { DemoMode, McpToolError, TraceSink } from "../types/index.js";
import { systemPromptFor } from "./system-prompt.js";
import { AgentHooks } from "./hooks.js";
import { ContextManager, parseToolResult } from "./context-manager.js";
import { toolsFor } from "../shared/tools.js";
import { executeTool } from "../shared/tool-executor.js";

const MODEL = process.env.ANTHROPIC_MODEL ?? "claude-sonnet-4-6";
const MAX_ITERATIONS = 12; // safety backstop ONLY — never the primary stop signal

export class AgentLoop {
  private readonly client: Anthropic;
  private readonly hooks: AgentHooks;
  private readonly ctx: ContextManager;

  constructor(private readonly mode: DemoMode, private readonly trace: TraceSink = () => {}) {
    this.client = new Anthropic(); // reads ANTHROPIC_API_KEY from the environment
    this.hooks = new AgentHooks(mode);
    this.ctx = new ContextManager(mode);
  }

  async run(userMessage: string): Promise<string> {
    this.ctx.addUserMessage(userMessage);

    for (let iteration = 1; iteration <= MAX_ITERATIONS; iteration++) {
      this.trace({ kind: "llm_call", iteration });

      const response = await this.client.messages.create({
        model: MODEL,
        max_tokens: 1024,
        system: systemPromptFor(this.mode),
        tools: toolsFor(this.mode),
        messages: this.ctx.buildMessagesForApi(),
      });

      this.ctx.addAssistantMessage(response.content);
      this.trace({ kind: "stop_reason", value: response.stop_reason ?? "null", iteration });

      const finished = this.checkTermination(response);
      if (finished !== null) return finished;

      // Execute every requested tool call.
      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type === "tool_use") toolResults.push(await this.executeToolCall(block));
      }
      // Only append a tool-results turn if there ARE results — an empty content
      // array is rejected by the API. (In GOOD mode we never reach here without a
      // tool_use; in BAD mode this can happen when it loops past an end_turn.)
      if (toolResults.length > 0) this.ctx.addRawToolResults(toolResults);
    }

    // We only get here if MAX_ITERATIONS is hit — a backstop, not the design's stop.
    this.trace({ kind: "termination", how: "iteration cap (backstop)" });
    return "[Reached the iteration safety cap. In production this would alert an operator.]";
  }

  /**
   * Returns the final text if the loop should stop, or null if it should continue.
   * This is the heart of the GOOD vs BAD contrast (D1 Task 1.1).
   */
  private checkTermination(response: Anthropic.Message): string | null {
    return this.mode === "bad"
      ? this.checkTerminationBad(response)
      : this.checkTerminationGood(response);
  }

  // ✅ GOOD (D1 Task 1.1): decide purely on stop_reason.
  private checkTerminationGood(response: Anthropic.Message): string | null {
    if (response.stop_reason === "end_turn") {
      const textBlock = response.content.find((b) => b.type === "text") as Anthropic.TextBlock | undefined;
      this.trace({ kind: "termination", how: "stop_reason === end_turn" });
      return textBlock?.text ?? "";
    }
    if (response.stop_reason === "max_tokens") {
      this.trace({ kind: "termination", how: "stop_reason === max_tokens" });
      return "[Response hit max_tokens. Please simplify the request.]";
    }
    if (response.stop_reason !== "tool_use") {
      throw new Error(`Unexpected stop_reason: ${response.stop_reason}`);
    }
    return null; // stop_reason is tool_use → continue the loop
  }

  // ❌ ANTI-PATTERN (D1 Task 1.1): determine termination from the assistant's
  // natural-language TEXT instead of stop_reason. Two failure modes, both real:
  //   (a) CRASH — if content[0] is a tool_use block it has no .text, so parsing it
  //       throws (the exam's "checking assistant text content as completion").
  //   (b) SPIN — on a genuine end_turn whose text lacks the magic phrase, it can't
  //       tell it's done, so it loops. We surface that, then bail legibly rather
  //       than spamming empty turns at the API.
  private checkTerminationBad(response: Anthropic.Message): string | null {
    const firstBlock = response.content[0];
    if (firstBlock && firstBlock.type !== "text") {
      throw new Error(
        `anti-pattern: read content[0].text but content[0] was a "${firstBlock.type}" block (no text to parse)`
      );
    }
    const text = firstBlock?.type === "text" ? firstBlock.text : "";
    if (text.toLowerCase().includes("task complete")) {
      this.trace({ kind: "termination", how: 'TEXT contained "task complete" (anti-pattern)' });
      return text;
    }
    if (response.stop_reason === "end_turn") {
      // The model is genuinely DONE (end_turn) — but this loop only trusts the
      // magic phrase in the text, which isn't there. It can't recognize completion.
      // That is the anti-pattern. Show it, then bail legibly (a naive version would
      // loop forever / send empty turns until the API errors).
      this.trace({ kind: "note", text: 'stop_reason was end_turn, but text lacked "task complete" — the anti-pattern cannot tell it is done' });
      this.trace({ kind: "termination", how: 'failed to terminate on end_turn (text-parse anti-pattern)' });
      return text.trim() ||
        '[anti-pattern: the model returned end_turn, but because the reply did not contain "task complete" the loop never recognized completion]';
    }
    return null; // genuinely more tool_use coming → loop again
  }

  private async executeToolCall(block: Anthropic.ToolUseBlock): Promise<Anthropic.ToolResultBlockParam> {
    const { id: toolUseId, name: toolName, input } = block;
    const toolInput = (input ?? {}) as Record<string, unknown>;
    this.trace({ kind: "tool_call", tool: toolName, input: toolInput });

    // D1 Task 1.5: PreToolCall hook gate (active in GOOD, no-op in BAD).
    const pre = this.hooks.checkPrerequisites(toolName, toolInput);
    if (!pre.allowed) {
      this.trace({
        kind: "hook_block", tool: toolName,
        reason: pre.blockedReason ?? "blocked", redirectTo: pre.redirect?.tool,
      });
      const syntheticError: McpToolError = {
        isError: true, errorCategory: "validation", isRetryable: false,
        message: pre.blockedReason ?? "Prerequisite not met",
        details: pre.redirect ? `Required: call ${pre.redirect.tool} — ${pre.redirect.message}` : undefined,
      };
      return { type: "tool_result", tool_use_id: toolUseId, is_error: true, content: JSON.stringify(syntheticError) };
    }

    // Execute the tool (mode-aware error style lives in the executor).
    const rawResult = await executeTool(this.mode, toolName, toolInput);
    const resultText = JSON.stringify(rawResult);
    const { isError } = parseToolResult(resultText);

    this.hooks.onToolComplete(toolName, isError);
    if (isError) {
      this.trace({ kind: "tool_result", tool: toolName, isError: true, summary: shortSummary(rawResult) });
      return { type: "tool_result", tool_use_id: toolUseId, is_error: true, content: resultText };
    }

    // D1 Task 1.5: PostToolUse — update gate state after a real success.
    this.hooks.onToolSuccess(toolName, rawResult);
    // D5 Task 5.1: trim verbose output before it enters context (GOOD only).
    const trimmed = this.ctx.trimToolResult(toolName, rawResult);
    this.trace({ kind: "tool_result", tool: toolName, isError: false, summary: shortSummary(trimmed) });
    return { type: "tool_result", tool_use_id: toolUseId, content: JSON.stringify(trimmed) };
  }

  getHookState() {
    return this.hooks.getState();
  }

  getCaseFacts() {
    return this.ctx.getCaseFacts();
  }

  /**
   * DEMO LEVER — inject a tool call directly, bypassing the model's judgment.
   *
   * A capable model (Sonnet) usually calls get_customer first on its own, so the
   * PreToolCall gate rarely fires visibly. This routes a hand-built tool_use block
   * through the SAME executeToolCall path the model uses — nothing is faked — so
   * the prerequisite gate (D1 Task 1.4/1.5) can be shown blocking on command.
   *
   * In GOOD mode you'll see ⛔ HOOK BLOCKED; in BAD mode (no gate) it executes.
   */
  async forceToolCall(toolName: string, input: Record<string, unknown>): Promise<void> {
    this.trace({ kind: "note", text: `forcing ${toolName} directly (bypassing the model)` });
    const block = {
      type: "tool_use" as const,
      id: `toolu_forced_${toolName}`,
      name: toolName,
      input,
    } as Anthropic.ToolUseBlock;
    await this.executeToolCall(block);
  }

  /**
   * DEMO/TEST HOOK — run the termination check against a synthetic response so the
   * latent text-parse crash (D1 Task 1.1) can be PROVEN without depending on the
   * live model to emit a tool_use-first reply (Sonnet reliably adds a text preamble,
   * so the crash rarely occurs naturally). Returns the would-be final text, or null
   * if the loop would continue; throws exactly as the real loop would.
   */
  probeTermination(response: Anthropic.Message): string | null {
    return this.checkTermination(response);
  }
}

/** Build a minimal Anthropic.Message for probeTermination(). */
export function fakeMessage(
  blocks: Anthropic.ContentBlock[],
  stopReason: Anthropic.Message["stop_reason"]
): Anthropic.Message {
  return {
    id: "msg_fake", type: "message", role: "assistant", model: "fake",
    content: blocks, stop_reason: stopReason, stop_sequence: null,
    usage: {
      input_tokens: 0, output_tokens: 0,
      cache_creation_input_tokens: null, cache_read_input_tokens: null,
      server_tool_use: null, service_tier: null,
    },
  } as unknown as Anthropic.Message;
}

function shortSummary(result: unknown): string {
  if (!result || typeof result !== "object") return String(result);
  const r = result as Record<string, unknown>;
  if (typeof r.error === "string") return `error: ${r.error}`;
  if (r.isError === true) return `error[${String(r.errorCategory)}]: ${String(r.message)}`;
  const keys = Object.keys(r);
  return `{ ${keys.slice(0, 4).join(", ")}${keys.length > 4 ? ", …" : ""} }`;
}
