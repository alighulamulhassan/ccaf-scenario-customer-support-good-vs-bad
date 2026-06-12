/**
 * Context management in two flavours.
 *
 * D5 Task 5.1: "Trimming verbose tool outputs to only relevant fields before they
 * accumulate in context (e.g., keeping only return-relevant fields from order
 * lookups)" and "Extracting transactional facts ... into a persistent 'case facts'
 * block included in each prompt, outside summarized history."
 *
 * D5: the "lost in the middle" effect — put key facts at the START of the input.
 *
 * ✅ GOOD mode: trims each tool result to the fields that matter, extracts amounts/
 *    dates/ids into a CaseFacts block, and injects that block at the top of the
 *    first user turn.
 * ❌ BAD mode: stores raw 40-field tool results verbatim and injects no facts block,
 *    so amounts and dates drift into the "middle" and get lost over a long chat.
 */

import type Anthropic from "@anthropic-ai/sdk";
import type { CaseFacts, CustomerRecord, DemoMode, OrderRecord } from "../types/index.js";

type InternalMessage =
  | { role: "user"; content: string }
  | { role: "assistant"; content: Anthropic.ContentBlock[] }
  | { role: "tool_results"; content: Anthropic.ToolResultBlockParam[] };

export class ContextManager {
  private history: InternalMessage[] = [];
  private caseFacts: CaseFacts = {
    customer_id: null, order_ids: [], amounts_usd: [], statuses: [], purchase_dates: [],
  };

  constructor(private readonly mode: DemoMode) {}

  addUserMessage(content: string): void {
    this.history.push({ role: "user", content });
  }

  addAssistantMessage(content: Anthropic.ContentBlock[]): void {
    this.history.push({ role: "assistant", content });
  }

  addRawToolResults(results: Anthropic.ToolResultBlockParam[]): void {
    this.history.push({ role: "tool_results", content: results });
  }

  // D5 Task 5.1: trim verbose results before they enter context (GOOD only).
  trimToolResult(toolName: string, rawResult: unknown): unknown {
    // Always extract facts so the persistent block stays accurate.
    this.extractFacts(toolName, rawResult);

    // ❌ BAD mode: no trimming — the full record (all 40-ish fields) goes into context.
    if (this.mode === "bad") return rawResult;

    if (!rawResult || typeof rawResult !== "object") return rawResult;

    if (toolName === "get_customer") {
      const r = rawResult as CustomerRecord;
      return { customer_id: r.customer_id, name: r.name, account_status: r.account_status, tier: r.tier };
    }
    if (toolName === "lookup_order") {
      const r = rawResult as OrderRecord;
      return {
        order_id: r.order_id, status: r.status, amount_usd: r.amount_usd,
        purchase_date: r.purchase_date, return_eligible: r.return_eligible,
        item_names: (r.items ?? []).map((i) => i.name),
      };
    }
    return rawResult;
  }

  private extractFacts(toolName: string, rawResult: unknown): void {
    if (!rawResult || typeof rawResult !== "object") return;
    const r = rawResult as Record<string, unknown>;
    if (toolName === "get_customer" && typeof r.customer_id === "string") {
      this.caseFacts.customer_id = r.customer_id;
    }
    if (toolName === "lookup_order") {
      if (typeof r.order_id === "string" && !this.caseFacts.order_ids.includes(r.order_id)) {
        this.caseFacts.order_ids.push(r.order_id);
      }
      if (typeof r.amount_usd === "number") this.caseFacts.amounts_usd.push(r.amount_usd);
      if (typeof r.status === "string") this.caseFacts.statuses.push(r.status);
      if (typeof r.purchase_date === "string") this.caseFacts.purchase_dates.push(r.purchase_date);
    }
  }

  // D5 Task 5.1 / "lost in the middle": build the API message array.
  // GOOD prepends a CaseFacts block to the first user turn; BAD does not.
  buildMessagesForApi(): Anthropic.MessageParam[] {
    const messages: Anthropic.MessageParam[] = [];
    const injectFacts = this.mode === "good" && this.hasFacts();
    let firstUserSeen = false;

    for (const msg of this.history) {
      if (msg.role === "user") {
        let content = msg.content;
        if (!firstUserSeen && injectFacts) content = this.factsBlock() + "\n\n" + content;
        firstUserSeen = true;
        messages.push({ role: "user", content });
      } else if (msg.role === "assistant") {
        messages.push({ role: "assistant", content: msg.content });
      } else {
        // Tool results must ride in a user turn with a content array (Anthropic API).
        messages.push({ role: "user", content: msg.content });
      }
    }
    return messages;
  }

  getCaseFacts(): CaseFacts {
    return { ...this.caseFacts };
  }

  private hasFacts(): boolean {
    return this.caseFacts.customer_id !== null || this.caseFacts.order_ids.length > 0;
  }

  private factsBlock(): string {
    return [
      "=== CASE FACTS (verified — do not re-derive) ===",
      `Customer ID: ${this.caseFacts.customer_id ?? "not yet verified"}`,
      `Orders: ${this.caseFacts.order_ids.join(", ") || "none"}`,
      `Amounts: ${this.caseFacts.amounts_usd.map((a) => `$${a}`).join(", ") || "none"}`,
      `Statuses: ${this.caseFacts.statuses.join(", ") || "none"}`,
      `Dates: ${this.caseFacts.purchase_dates.join(", ") || "none"}`,
      "================================================",
    ].join("\n");
  }
}

// D2: read a tool_result's text back into a success/error decision.
export function parseToolResult(resultText: string): { isError: boolean; data: unknown } {
  try {
    const parsed = JSON.parse(resultText) as Record<string, unknown>;
    const isError = parsed.isError === true || typeof parsed.error === "string";
    return { isError, data: parsed };
  } catch {
    return { isError: false, data: resultText };
  }
}
