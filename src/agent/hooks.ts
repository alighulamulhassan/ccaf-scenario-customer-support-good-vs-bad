/**
 * PreToolCall + PostToolUse hooks — the programmatic enforcement layer.
 *
 * D1 Task 1.4: "the difference between programmatic enforcement (hooks, prerequisite
 * gates) and prompt-based guidance ... when deterministic compliance is required
 * (e.g., identity verification before financial operations), prompt instructions
 * alone have a non-zero failure rate."
 *
 * D1 Task 1.5: "hook patterns that intercept outgoing tool calls to enforce
 * compliance rules (e.g., blocking refunds above a threshold)" and "choosing hooks
 * over prompt-based enforcement when business rules require guaranteed compliance."
 *
 * ✅ GOOD mode: the gate is ACTIVE. lookup_order/process_refund are blocked until
 *    get_customer has verified the customer; refunds > $500 are redirected to escalate.
 * ❌ BAD mode: the gate is a NO-OP. Ordering and the $500 limit are "enforced" only
 *    by the prompt — so the model can (and does) skip verification or over-refund.
 *
 * The memorable one-liner for the slide:
 *   "When non-compliance is financial or safety-critical, choose hooks over prompts."
 */

import type { AgentState, CustomerRecord, DemoMode } from "../types/index.js";

const REFUND_LIMIT_USD = 500;
const GATED_TOOLS = ["lookup_order", "process_refund", "escalate_to_human"];

export interface PreCheckResult {
  allowed: boolean;
  blockedReason?: string;
  redirect?: { tool: string; message: string };
}

export class AgentHooks {
  private state: AgentState;

  constructor(private readonly mode: DemoMode) {
    this.state = {
      customerVerified: false,
      verified_customer_id: null,
      caseFacts: { customer_id: null, order_ids: [], amounts_usd: [], statuses: [], purchase_dates: [] },
      iterationCount: 0,
    };
  }

  // ─── PreToolCall: deterministic gate BEFORE the tool runs ──────────────────
  checkPrerequisites(toolName: string, input: Record<string, unknown>): PreCheckResult {
    // ❌ BAD mode: no enforcement at all. Whatever the model decided, we allow.
    if (this.mode === "bad") return { allowed: true };

    // ✅ GOOD mode: identity must be verified before any order/refund/escalation.
    if (GATED_TOOLS.includes(toolName) && !this.state.customerVerified) {
      return {
        allowed: false,
        blockedReason: `${toolName} requires a verified customer_id — call get_customer first.`,
        redirect: {
          tool: "get_customer",
          message: "Prerequisite gate: verify customer identity before any order or refund operation.",
        },
      };
    }

    // ✅ GOOD mode: refunds over the policy limit are redirected to a human.
    if (toolName === "process_refund") {
      const amount = Number(input.refund_amount_usd ?? 0);
      if (amount > REFUND_LIMIT_USD) {
        return {
          allowed: false,
          blockedReason: `Refund of $${amount} exceeds the $${REFUND_LIMIT_USD} autonomous limit.`,
          redirect: {
            tool: "escalate_to_human",
            message: "Refund exceeds policy threshold — human approval required.",
          },
        };
      }
    }

    return { allowed: true };
  }

  // ─── PostToolUse: update state AFTER a tool succeeds ───────────────────────
  // D1 Task 1.5: the gate opens only once get_customer has actually returned an id.
  onToolSuccess(toolName: string, result: unknown): void {
    if (toolName === "get_customer") {
      const rec = result as CustomerRecord;
      if (rec?.customer_id) {
        this.state.customerVerified = true;
        this.state.verified_customer_id = rec.customer_id;
        this.state.caseFacts.customer_id = rec.customer_id;
      }
    }
    if (toolName === "lookup_order" && result && typeof result === "object") {
      const r = result as Record<string, unknown>;
      if (typeof r.order_id === "string" && !this.state.caseFacts.order_ids.includes(r.order_id)) {
        this.state.caseFacts.order_ids.push(r.order_id);
      }
      if (typeof r.amount_usd === "number") this.state.caseFacts.amounts_usd.push(r.amount_usd);
      if (typeof r.status === "string") this.state.caseFacts.statuses.push(r.status);
      if (typeof r.purchase_date === "string") this.state.caseFacts.purchase_dates.push(r.purchase_date);
    }
  }

  onToolComplete(toolName: string, wasError: boolean): void {
    this.state.iterationCount++;
    if (toolName === "get_customer" && wasError) {
      this.state.customerVerified = false;
      this.state.verified_customer_id = null;
    }
  }

  getState(): Readonly<AgentState> {
    return { ...this.state, caseFacts: { ...this.state.caseFacts } };
  }
}
