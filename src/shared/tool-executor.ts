/**
 * Tool EXECUTOR — the business logic behind each tool, in two flavours.
 *
 * D2 Task 2.2: "The MCP isError flag pattern... structured error metadata
 * (errorCategory, isRetryable) ... uniform error responses ('Operation failed')
 * prevent the agent from making appropriate recovery decisions."
 *
 * ✅ GOOD mode returns McpToolError objects with errorCategory + isRetryable.
 * ❌ BAD mode returns a flat { error: "Operation failed" } for everything, so the
 *    agent cannot tell a retryable timeout from a permanent policy violation.
 *
 * In production this would live behind an MCP client call; here it runs in-process
 * so the demo needs only one terminal.
 */

import type { DemoMode, McpToolError } from "../types/index.js";
import { findCustomer, ORDERS } from "./database.js";

const REFUND_LIMIT_USD = 500;
let idSeed = 1000; // deterministic ids — avoids Date.now() noise on screen
function nextId(prefix: string): string {
  idSeed += 1;
  return `${prefix}-${idSeed}`;
}

// ✅ GOOD: structured, actionable error (D2 Task 2.2)
function goodError(
  category: McpToolError["errorCategory"],
  retryable: boolean,
  message: string,
  details?: string
): McpToolError {
  return { isError: true, errorCategory: category, isRetryable: retryable, message, ...(details ? { details } : {}) };
}

// ❌ ANTI-PATTERN: every failure looks the same. The agent can't choose a recovery.
function badError(_message: string): { error: string } {
  return { error: "Operation failed" };
}

// Inputs arrive as `unknown` (model-supplied JSON). Coerce safely to a string,
// treating objects/arrays/missing as "" rather than "[object Object]".
function str(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

// A mode-aware error factory: structured in GOOD, generic in BAD.
type ErrFn = (cat: McpToolError["errorCategory"], retry: boolean, msg: string, det?: string) => unknown;
function errFactory(mode: DemoMode): ErrFn {
  return (cat, retry, msg, det) => (mode === "good" ? goodError(cat, retry, msg, det) : badError(msg));
}

function runGetCustomer(input: Record<string, unknown>, err: ErrFn): unknown {
  const identifier = str(input.identifier);
  const identifierType = str(input.identifier_type) || "email";
  const customer = findCustomer(identifier, identifierType);
  if (!customer) {
    return err("validation", false, `No customer found with ${identifierType}: ${identifier}`,
      "Verify the identifier or ask the customer for an alternative.");
  }
  return customer;
}

function runLookupOrder(input: Record<string, unknown>, err: ErrFn): unknown {
  const orderId = str(input.order_id);
  const customerId = str(input.customer_id) || null;
  const order = ORDERS[orderId];
  if (!order) return err("validation", false, `Order ${orderId} not found`);
  if (customerId && order.customer_id !== customerId) {
    return err("permission", false,
      `Order ${orderId} does not belong to customer ${customerId}`,
      "Confirm the customer is requesting their own order.");
  }
  return order;
}

function runProcessRefund(input: Record<string, unknown>, err: ErrFn): unknown {
  const orderId = str(input.order_id);
  const customerId = str(input.customer_id) || null;
  const amount = Number(input.refund_amount_usd ?? 0);
  const order = ORDERS[orderId];
  if (!order || (customerId && order.customer_id !== customerId)) {
    return err("validation", false, "Cannot process refund: order validation failed");
  }
  if (!order.return_eligible) {
    return err("business", false, `Order ${orderId} is outside the 30-day return window`,
      `Purchase date ${order.purchase_date}. Returns allowed within 30 days only.`);
  }
  if (amount > order.amount_usd) {
    return err("validation", false, `Refund $${amount} exceeds order total $${order.amount_usd}`);
  }
  if (amount > REFUND_LIMIT_USD) {
    // D1/D2: in GOOD mode the hook blocks this BEFORE we ever get here.
    // We still return a business error as defense-in-depth.
    return err("business", false,
      `Refund of $${amount} exceeds the $${REFUND_LIMIT_USD} autonomous approval limit`,
      "Requires human approval — use escalate_to_human with the refund details.");
  }
  order.status = "returned";
  return { success: true, refund_id: nextId("REF"), amount_usd: amount, estimated_days: 3 };
}

/**
 * Execute a tool call and return its raw result (success object OR error object).
 * The shape of the error object depends on `mode` — that is the D2.2 lesson.
 */
export async function executeTool(
  mode: DemoMode,
  toolName: string,
  input: Record<string, unknown>
): Promise<unknown> {
  const err = errFactory(mode);
  switch (toolName) {
    case "get_customer":
      return runGetCustomer(input, err);
    case "lookup_order":
      return runLookupOrder(input, err);
    case "process_refund":
      return runProcessRefund(input, err);
    case "escalate_to_human":
      return { ticket_id: nextId("TKT"), queue_position: 2, estimated_wait_minutes: 7 };
    default:
      return err("validation", false, `Unknown tool: ${toolName}`);
  }
}
