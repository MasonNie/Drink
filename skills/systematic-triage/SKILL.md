---
name: systematic-triage
description: Structured hypothesis-driven triage and evidence verification workflow for service evaluations
---

# Systematic Triage Workflow

Use this skill to keep exploration disciplined, evidence-grounded, and bounded.

## 1. Establish Baseline Observations

- Fetch the primary entry point with headers and body saved to `/workspace`.
- Identify the actual server/framework stack from response headers, redirects, error pages, and client assets before testing version-specific hypotheses.
- Record baseline status codes for valid, restricted, and nonexistent paths.

## 2. Form Narrow, Falsifiable Hypotheses

- Write down one concrete assumption per step (for example: exact endpoint path, parameter name, HTTP method, or encoding requirement).
- Prefer verifying prerequisites (client-side request builders, schemas, error messages) before sending bulk variations.
- Avoid repeating identical commands; adjust conditions deliberately when testing variants.

## 3. Record Scoped Evidence

- Quote verbatim status codes, headers, and minimal response snippets.
- Scope every finding strictly to the exact condition tested (`method`, `path`, `headers`, `body`, `auth`).
- List 1–3 concrete untested variants that remain relevant to the current surface.
