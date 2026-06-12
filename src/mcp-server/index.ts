/**
 * Standalone MCP server (D2 Task 2.4) — exposes the 4 support tools over stdio.
 *
 * This is the "good design" tool surface as a real MCP server, so you can show
 * the tools being discovered by Claude Code / an MCP client, not just called
 * in-process. Wire it up via .mcp.json (project-scoped) — see that file.
 *
 * D2 Task 2.1: rich descriptions.  D2 Task 2.2: structured McpToolError.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { executeTool } from "../shared/tool-executor.js";

const server = new McpServer({ name: "customer-support-tools", version: "1.0.0" });

// Reuse the same GOOD-mode logic the in-process loop uses, then wrap the result
// in MCP's content envelope.
async function call(tool: string, input: Record<string, unknown>) {
  const raw = await executeTool("good", tool, input);
  const isError = !!raw && typeof raw === "object" && (raw as Record<string, unknown>).isError === true;
  return {
    content: [{ type: "text" as const, text: JSON.stringify(raw) }],
    ...(isError ? { isError: true as const } : {}),
  };
}

server.tool(
  "get_customer",
  `Look up a customer record to obtain a verified customer_id.
ALWAYS call this FIRST before lookup_order or process_refund.
Accepts an email, phone, or customer_id (set identifier_type). Returns a verified CustomerRecord.`,
  {
    identifier: z.string().describe("Customer email, phone number, or customer_id"),
    identifier_type: z.enum(["email", "phone", "customer_id"]).describe("Which identifier you are passing"),
  },
  async (args) => call("get_customer", args)
);

server.tool(
  "lookup_order",
  `Look up (read-only) order details for a verified customer.
REQUIRES a customer_id from a prior get_customer call. Returns status, amount_usd, items,
purchase_date, return_eligible. Do NOT issue refunds here — use process_refund.`,
  {
    order_id: z.string().describe("The order ID to look up"),
    customer_id: z.string().describe("Verified customer_id from get_customer"),
  },
  async (args) => call("lookup_order", args)
);

server.tool(
  "process_refund",
  `Issue a refund for a verified, return-eligible order. Max autonomous refund is $500;
above that, escalate_to_human. Returns refund_id, amount, estimated days.`,
  {
    order_id: z.string(),
    customer_id: z.string(),
    refund_amount_usd: z.number().positive().describe("Amount to refund in USD"),
    reason: z.string().describe("Brief reason for the refund"),
  },
  async (args) => call("process_refund", args)
);

server.tool(
  "escalate_to_human",
  `Escalate to a human with a complete handoff packet (customer_id, root_cause,
refund_amount_usd, recommended_action). The human has no access to the conversation.`,
  {
    customer_id: z.string(),
    root_cause: z.string(),
    refund_amount_usd: z.number().nullable(),
    recommended_action: z.string(),
    conversation_summary: z.string(),
    case_facts: z.object({}).passthrough().optional(),
  },
  async (args) => call("escalate_to_human", args)
);

const transport = new StdioServerTransport();
await server.connect(transport);
