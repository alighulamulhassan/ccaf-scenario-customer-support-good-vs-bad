# CCA-F Customer Support Demo

Reference implementation for **CCA-F Scenario 1 — Customer Support Resolution Agent**,
built to demonstrate **good design vs. anti-patterns** side by side for a Claude
Certified Architect Foundations (CCA-F) kickoff session.

- `npm run good` — best-practice agent (stop_reason loop, hook-enforced ordering, structured errors, trimmed context)
- `npm run bad` — same scenario with the documented anti-patterns (text-parse loop, prompt-only ordering, generic errors, raw context)

Every divergence between the two modes is commented with the exact CCA-F Task
Statement (e.g. `D1 Task 1.1`) it illustrates. See `DEMO.md` for the run-of-show.
