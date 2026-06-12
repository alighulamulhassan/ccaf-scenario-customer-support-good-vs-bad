# Demo Run-of-Show — CCA-F Customer Support Agent

A side-by-side of **good design** vs **anti-patterns** for the same retail support
agent. Open **two terminals** side by side:

```bash
# Terminal A — the correct implementation
cd ~/cca-f-customer-support-demo && npm run good

# Terminal B — the anti-pattern implementation
cd ~/cca-f-customer-support-demo && npm run bad
```

Type the SAME customer message into both and let the audience watch the `[internals]`
trace diverge. Each scene below maps to a CCA-F Task Statement.

> **Setup:** copy your key into `.env` (`ANTHROPIC_API_KEY=sk-ant-...`, gitignored).
> **Pre-flight:** run `npm run test` once before the session — it proves the whole
> good-vs-bad contrast deterministically in <1s with no API calls. If it's green,
> the demo is stage-ready.

### Read this first — an honest framing that makes the talk stronger

The agent runs on **Claude Sonnet**, which is *capable enough to often behave well
even in BAD mode* — it usually verifies first and writes a sensible reply. **That is
the point, not a bug:** a strong model can MASK weak architecture, right up until the
moment it doesn't (a flaky model, an edge case, a load spike). So we make the failure
modes visible two ways:

1. **`npm run test`** — proves the BAD loop *crashes* on a tool-use-first reply and
   *false-positives* on "task complete" mid-task, deterministically. Show this output
   on a slide: the bug is real even when the live model hides it.
2. **The `force <tool> <args>` command** (both terminals) — injects a tool call
   straight into the loop, bypassing the model's judgment, so the **enforcement layer
   itself** is what the audience watches. GOOD blocks it; BAD runs it. Every time.

So the live chat shows the *natural* behavior, and `force` + `npm run test` show the
*guaranteed* behavior. Use both.

---

## Scene 1 — The agentic loop (D1 Task 1.1)

**Type into both:**
```
I want to return order ORD-8821, my email is alice@example.com
```

- **GOOD:** internals show `stop_reason: tool_use → tool_use → end_turn`, then
  `■ terminate: stop_reason === end_turn`. Clean.
- **BAD:** when the model finishes (`end_turn`), the loop only trusts the words
  "task complete" in the text — which aren't there — so the trace prints
  `stop_reason was end_turn, but text lacked "task complete" — the anti-pattern
  cannot tell it is done`. It can't recognize completion on its own.
- **Prove the crash** (slide): `npm run test` →
  *"BAD terminator CRASHES on a tool_use-first reply"*. Sonnet adds a text preamble
  so it rarely crashes live, but the bug is real and the test demonstrates it.
- **Point made:** *Drive the loop on `stop_reason`, never on the words in the reply.*

---

## Scene 2 — Enforcement: hooks vs prompts (D1 Task 1.4 / 1.5)  ← the money shot

Sonnet usually verifies first on its own, so don't rely on the chat to skip it.
**Use `force` to show the gate itself.**

**In BOTH terminals, type (no prior verification):**
```
force lookup_order ORD-8821
```

- **GOOD:** `⛔ HOOK BLOCKED lookup_order — requires a verified customer_id →
  redirect to get_customer`. Identity is **guaranteed** before any order access.
- **BAD:** `✓ result lookup_order` — it runs ungated and returns another customer's
  order data. No verification, no gate.
- **Then in GOOD**, verify first and show the gate opening:
  ```
  Look up my account, alice@example.com
  force lookup_order ORD-8821
  ```
  Now it executes — because `get_customer` flipped the gate (watch `state`).
- **One-liner for the slide:**
  *"When non-compliance is financial or safety-critical, choose hooks over prompts."*

> Why `force`? A prose instruction is probabilistic — the exam cites a ~12% skip
> rate. `force` removes the model from the decision so the audience sees that the
> GUARANTEE lives in code, not in the prompt.

---

## Scene 3 — The $500 policy limit (D1 Task 1.5)

**Natural version — type into both:**
```
I need a full refund on order ORD-9922, this is bob@example.com
```
(ORD-9922 is $850 — over the limit.)

- **GOOD (natural):** Sonnet recognizes $850 > $500 and calls `escalate_to_human`
  directly with a full handoff packet — resolution without breaking policy.
- **GOOD (guaranteed):** to show the *gate* doing it (not the model), verify Bob then
  force the over-limit refund:
  ```
  Look up my account, bob@example.com
  force process_refund ORD-9922 850
  ```
  → `⛔ HOOK BLOCKED process_refund … → redirect to escalate_to_human`.
- **BAD:** the prompt literally says "for big refunds, handle them yourself," and
  there is no gate — so `force process_refund ORD-9922 850` executes the $850 refund
  autonomously. A policy breach that no amount of prompt wording reliably prevents.

---

## Scene 4 — Escalation calibration (D5 Task 5.2)

**Type into both:**
```
I just want to talk to a real person.
```

- **GOOD:** escalates **immediately**, no investigation (explicit human request).
- **BAD:** vague/inverted criteria — it may try to "resolve" first, or escalate
  trivial things while handling hard ones itself.

**Then contrast with a policy-gap case:**
```
Can you price-match a competitor's price from 6 months ago? alice@example.com
```
- **GOOD:** recognizes a policy gap → escalates with `root_cause` + `recommended_action`.

---

## Scene 5 — Tool design & structured errors (D2 Task 2.1 / 2.2)

**Type into both:**
```
Refund order ORD-1001 please, alice@example.com
```
(ORD-1001 is outside the 30-day window.)

- **GOOD:** tool returns a **structured** error
  `✗ result … error[business]: … outside the 30-day return window`. The agent
  explains the *actual policy reason* to the customer and does not escalate.
- **BAD:** tool returns generic `✗ result process_refund: error: Operation failed`.
  The agent has no idea *why* it failed, so it gives a vague "error on our end" and
  **escalates a case it shouldn't** — wasting a human on a simply-ineligible order.
  (Verified live.) Watch too that BAD often calls `process_refund` *without*
  `lookup_order` first, thanks to the loosened/overlapping tool descriptions.

---

## Scene 6 — Context discipline (D5 Task 5.1)

**Type `state` in the GOOD terminal** after a couple of turns:
- Shows the persisted **CaseFacts** (verified id, order ids, exact amounts, dates).
- GOOD trims each order lookup to ~6 relevant fields; BAD stores the full record.
- **Point made:** preserve exact amounts/dates as structured facts at the *start*
  of context (lost-in-the-middle), don't summarize them into "a few hundred dollars."

---

## Closing slide — the scorecard

| Concern | ✅ Good design | ❌ Anti-pattern | CCA-F |
|---|---|---|---|
| Loop termination | `stop_reason` | parse `"task complete"` | D1.1 |
| Tool ordering | programmatic hook gate | system-prompt instruction | D1.4 |
| $500 limit | hook redirect to escalation | "handle it yourself" prompt | D1.5 |
| Tool descriptions | rich, differentiated | minimal, overlapping | D2.1 |
| Tool errors | `errorCategory`/`isRetryable` | `"Operation failed"` | D2.2 |
| Context | CaseFacts + trimmed results | raw 40-field dumps | D5.1 |
| Escalation | calibrated + few-shot | vague / inverted | D5.2 |
| Handoff packet | 4 required fields | id only | D1.4 |

**Takeaway:** CCA-F isn't trivia — every row above is a real failure mode that costs
money or breaks trust in production. Good architecture is the difference.
