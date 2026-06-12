/**
 * Shared types for the Customer Support Resolution Agent.
 *
 * CCA-F Scenario 1 — Domains exercised: D1 (Agentic Architecture & Orchestration),
 * D2 (Tool Design & MCP Integration), D5 (Context Management & Reliability).
 */

import type Anthropic from "@anthropic-ai/sdk";

// ─── Demo mode ───────────────────────────────────────────────────────────────
// The whole point of this repo: ONE codebase, TWO behaviours.
//   "good" — the reference implementation that follows CCA-F best practices
//   "bad"  — the same scenario built with the exam's documented anti-patterns
export type DemoMode = "good" | "bad";

// ─── MCP Tool Input Schemas (D2) ────────────────────────────────────────────
// D2 Task 2.1: Typed input contracts define exactly what Claude must provide.

export interface GetCustomerInput {
  identifier: string;
  identifier_type: "email" | "phone" | "customer_id";
}

export interface LookupOrderInput {
  order_id: string;
  customer_id: string; // MUST come from a prior get_customer call — never a stated name
}

export interface ProcessRefundInput {
  order_id: string;
  customer_id: string;
  refund_amount_usd: number;
  reason: string;
}

// ─── MCP Tool Output Types ───────────────────────────────────────────────────

export interface CustomerRecord {
  customer_id: string;
  name: string;
  email: string;
  phone: string;
  account_status: "active" | "suspended" | "closed";
  tier: "standard" | "premium" | "enterprise";
}

export interface OrderItem {
  sku: string;
  name: string;
  quantity: number;
  price_usd: number;
}

export interface OrderRecord {
  order_id: string;
  customer_id: string;
  status: "pending" | "shipped" | "delivered" | "cancelled" | "returned";
  amount_usd: number;
  items: OrderItem[];
  purchase_date: string; // ISO 8601
  return_eligible: boolean;
}

export interface RefundResult {
  success: boolean;
  refund_id: string;
  amount_usd: number;
  estimated_days: number;
}

export interface EscalationResult {
  ticket_id: string;
  queue_position: number;
  estimated_wait_minutes: number;
}

// ─── D2 Task 2.2: Structured error responses ────────────────────────────────
// ✅ GOOD: errorCategory + isRetryable tells the agent HOW to react:
//   transient  → retry; validation → fix input; business → explain to customer;
//   permission → surface / escalate.
// ❌ ANTI-PATTERN (bad mode): a generic { error: "Operation failed" } string,
//    which the exam guide flags: "uniform error responses prevent the agent from
//    making appropriate recovery decisions."
export interface McpToolError {
  isError: true;
  errorCategory: "transient" | "validation" | "permission" | "business";
  isRetryable: boolean;
  message: string;
  details?: string;
}

// ─── D1 Task 1.4 + D5: Escalation Handoff Packet ────────────────────────────
// The human agent has NO access to the conversation transcript, so the handoff
// must be self-contained. The exam guide names four required fields:
//   customer ID, root cause, refund amount, recommended action.
export interface CaseFacts {
  customer_id: string | null;
  order_ids: string[];
  amounts_usd: number[];
  statuses: string[];
  purchase_dates: string[];
}

export interface EscalationHandoff {
  customer_id: string; // verified identity
  root_cause: string; // one-sentence issue summary
  refund_amount_usd: number | null; // null if no refund involved
  recommended_action: string; // what the human should do
  conversation_summary: string; // D5: condensed history, not the raw transcript
  case_facts: CaseFacts; // D5: structured numbers/dates for the ticketing system
}

// ─── D1: Agent Internal State ────────────────────────────────────────────────

export interface AgentState {
  customerVerified: boolean; // PostToolUse hook sets this after get_customer succeeds
  verified_customer_id: string | null;
  caseFacts: CaseFacts;
  iterationCount: number;
}

// ─── Observability: trace events for the live "internals" panel ──────────────
// These power the on-screen narration during the demo so the audience can SEE
// the loop deciding, the hook firing, and the stop_reason — not just the chat.
export type TraceEvent =
  | { kind: "llm_call"; iteration: number }
  | { kind: "stop_reason"; value: string; iteration: number }
  | { kind: "tool_call"; tool: string; input: Record<string, unknown> }
  | { kind: "hook_block"; tool: string; reason: string; redirectTo?: string }
  | { kind: "tool_result"; tool: string; isError: boolean; summary: string }
  | { kind: "termination"; how: string }
  | { kind: "note"; text: string };

export type TraceSink = (event: TraceEvent) => void;
