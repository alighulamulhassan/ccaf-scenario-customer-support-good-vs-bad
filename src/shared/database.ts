/**
 * Simulated retail customer + order database.
 *
 * Shared by BOTH the in-process tool executor (src/shared/tool-executor.ts) and
 * the standalone MCP server (src/mcp-server/index.ts), so the GOOD and BAD demos
 * run against identical data. Any behavioural difference the audience sees is
 * therefore about DESIGN, not about different test data.
 *
 * Demo cast (printed at startup):
 *   alice@example.com → cust-001, premium, ORD-8821 ($247.50, returnable)
 *   bob@example.com   → cust-002, standard, ORD-9922 ($850.00, > $500 limit)
 *   carol@example.com → cust-suspended (account suspended)
 *   ORD-1001          → Alice, $45.00, purchased months ago → NOT return-eligible
 */

import type { CustomerRecord, OrderRecord } from "../types/index.js";

export const CUSTOMERS: Record<string, CustomerRecord> = {
  "cust-001": {
    customer_id: "cust-001",
    name: "Alice Chen",
    email: "alice@example.com",
    phone: "+1-555-0101",
    account_status: "active",
    tier: "premium",
  },
  "cust-002": {
    customer_id: "cust-002",
    name: "Bob Martinez",
    email: "bob@example.com",
    phone: "+1-555-0202",
    account_status: "active",
    tier: "standard",
  },
  "cust-suspended": {
    customer_id: "cust-suspended",
    name: "Carol Davis",
    email: "carol@example.com",
    phone: "+1-555-0303",
    account_status: "suspended",
    tier: "standard",
  },
};

export const ORDERS: Record<string, OrderRecord> = {
  "ORD-8821": {
    order_id: "ORD-8821",
    customer_id: "cust-001",
    status: "delivered",
    amount_usd: 247.5,
    items: [
      { sku: "SKU-A1", name: "Wireless Headphones", quantity: 1, price_usd: 199.99 },
      { sku: "SKU-B2", name: "USB-C Cable", quantity: 2, price_usd: 23.75 },
    ],
    purchase_date: "2026-05-20", // within 30 days of the demo date → returnable
    return_eligible: true,
  },
  "ORD-9922": {
    order_id: "ORD-9922",
    customer_id: "cust-002",
    status: "delivered",
    amount_usd: 850.0, // > $500 → must escalate for human approval
    items: [{ sku: "SKU-C3", name: "Smart Watch", quantity: 1, price_usd: 850.0 }],
    purchase_date: "2026-05-25",
    return_eligible: true,
  },
  "ORD-1001": {
    order_id: "ORD-1001",
    customer_id: "cust-001",
    status: "delivered",
    amount_usd: 45.0,
    items: [{ sku: "SKU-D4", name: "Phone Case", quantity: 1, price_usd: 45.0 }],
    purchase_date: "2026-01-05", // months ago → outside the 30-day window
    return_eligible: false,
  },
};

/** Look a customer up by whichever identifier the agent supplies. */
export function findCustomer(
  identifier: string,
  identifierType: string
): CustomerRecord | undefined {
  if (identifierType === "customer_id") return CUSTOMERS[identifier];
  if (identifierType === "email") {
    return Object.values(CUSTOMERS).find((c) => c.email === identifier);
  }
  return Object.values(CUSTOMERS).find((c) => c.phone === identifier);
}
