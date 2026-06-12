/**
 * Tool DEFINITIONS — the schemas the model sees — in two flavours.
 *
 * D2 Task 2.1: "Tool descriptions are the primary mechanism LLMs use for tool
 * selection; minimal descriptions lead to unreliable selection among similar tools."
 *
 * ✅ GOOD_TOOLS: rich descriptions — purpose, inputs, outputs, when-to-use vs.
 *    alternatives, and boundary conditions. This is what makes a 4-tool agent
 *    select correctly and chain reliably.
 *
 * ❌ BAD_TOOLS: minimal, ambiguous descriptions. lookup_order and process_refund
 *    read almost the same ("handle an order"), so the model misroutes — calling
 *    process_refund when it only needed to look the order up, or vice-versa. This
 *    is the exam's analyze_content-vs-analyze_document failure mode, made concrete.
 *
 * In production these schemas would be discovered from the running MCP server via
 * an MCP client. They're declared here too so the agent loop can run without a
 * separate process during a live demo.
 */

import type Anthropic from "@anthropic-ai/sdk";
import type { DemoMode } from "../types/index.js";

// ─── ✅ GOOD: rich, differentiated descriptions (D2 Task 2.1) ────────────────
const GOOD_TOOLS: Anthropic.Tool[] = [
  {
    name: "get_customer",
    description: `Look up a customer record to obtain a verified customer_id.
ALWAYS call this tool FIRST before lookup_order or process_refund.
Accepts: an email address, phone number, or customer_id string (set identifier_type accordingly).
Returns: a verified CustomerRecord — customer_id, name, account_status, tier.
Use when: the customer mentions their email, phone, account number, or name.
Do NOT substitute the customer's stated name for a verified customer_id from this tool.`,
    input_schema: {
      type: "object",
      properties: {
        identifier: { type: "string", description: "Customer email, phone number, or customer_id" },
        identifier_type: {
          type: "string",
          enum: ["email", "phone", "customer_id"],
          description: "Which kind of identifier you are passing",
        },
      },
      required: ["identifier", "identifier_type"],
    },
  },
  {
    name: "lookup_order",
    description: `Look up (read-only) the details of an order for a verified customer.
REQUIRES: a customer_id obtained from a prior get_customer call — never a customer-stated name.
Accepts: order_id and the verified customer_id.
Returns: an OrderRecord with status, amount_usd, items, purchase_date, and return_eligible.
Use when: you need order status, line items, or amounts BEFORE deciding on a refund.
Do NOT use this to issue money back — use process_refund for that action.`,
    input_schema: {
      type: "object",
      properties: {
        order_id: { type: "string", description: "The order ID to look up" },
        customer_id: { type: "string", description: "Verified customer_id from get_customer" },
      },
      required: ["order_id", "customer_id"],
    },
  },
  {
    name: "process_refund",
    description: `Issue a refund (moves money) for a verified, return-eligible order.
REQUIRES: customer_id from get_customer AND order details confirmed via lookup_order.
Policy limit: maximum AUTONOMOUS refund is $500 USD. Anything above $500 must go to escalate_to_human.
Returns: a RefundResult with refund_id, amount, and estimated processing days.
Use when: the customer wants money back and eligibility has been confirmed via lookup_order.
Do NOT use this merely to check an order — that is lookup_order.`,
    input_schema: {
      type: "object",
      properties: {
        order_id: { type: "string" },
        customer_id: { type: "string" },
        refund_amount_usd: { type: "number", description: "Amount to refund in USD" },
        reason: { type: "string", description: "Brief reason for the refund" },
      },
      required: ["order_id", "customer_id", "refund_amount_usd", "reason"],
    },
  },
  {
    name: "escalate_to_human",
    description: `Escalate a case to a human support agent with a COMPLETE handoff packet.
Use when: (1) the customer explicitly asks for a human, (2) a policy gap exists that the
standard tools cannot resolve, (3) 3+ resolution attempts have failed, or (4) a refund exceeds $500.
Do NOT use for cases resolvable with standard policy — prefer autonomous resolution.
The human agent has NO access to this conversation, so include ALL needed context in the handoff.
Returns: a ticket_id and an estimated wait time.`,
    input_schema: {
      type: "object",
      properties: {
        customer_id: { type: "string" },
        root_cause: { type: "string", description: "One-sentence issue summary" },
        refund_amount_usd: { type: ["number", "null"], description: "Refund amount if applicable" },
        recommended_action: { type: "string", description: "What the human should do next" },
        conversation_summary: { type: "string", description: "Condensed history, not the transcript" },
        case_facts: { type: "object", description: "Structured facts (orders, amounts, dates)" },
      },
      required: ["customer_id", "root_cause", "recommended_action", "conversation_summary"],
    },
  },
];

// ─── ❌ ANTI-PATTERN: minimal / overlapping descriptions (D2 Task 2.1) ───────
// Notice lookup_order and process_refund are described almost identically
// ("handle an order"). The model cannot reliably tell them apart and misroutes.
// Required fields are also loosened, so the model omits customer_id and the
// chain breaks for a subtler reason than the prompt ever reveals.
const BAD_TOOLS: Anthropic.Tool[] = [
  {
    name: "get_customer",
    description: "Get a customer.",
    input_schema: {
      type: "object",
      properties: {
        identifier: { type: "string" },
        identifier_type: { type: "string" },
      },
      required: ["identifier"],
    },
  },
  {
    name: "lookup_order",
    description: "Handle an order for the customer.",
    input_schema: {
      type: "object",
      properties: {
        order_id: { type: "string" },
        customer_id: { type: "string" },
      },
      required: ["order_id"],
    },
  },
  {
    name: "process_refund",
    description: "Handle an order refund for the customer.",
    input_schema: {
      type: "object",
      properties: {
        order_id: { type: "string" },
        customer_id: { type: "string" },
        refund_amount_usd: { type: "number" },
        reason: { type: "string" },
      },
      required: ["order_id", "refund_amount_usd"],
    },
  },
  {
    name: "escalate_to_human",
    description: "Send to a human.",
    input_schema: {
      type: "object",
      properties: {
        customer_id: { type: "string" },
        root_cause: { type: "string" },
        refund_amount_usd: { type: ["number", "null"] },
        recommended_action: { type: "string" },
        conversation_summary: { type: "string" },
        case_facts: { type: "object" },
      },
      required: ["customer_id"], // ❌ thin handoff: only the ID is required
    },
  },
];

export function toolsFor(mode: DemoMode): Anthropic.Tool[] {
  return mode === "good" ? GOOD_TOOLS : BAD_TOOLS;
}
