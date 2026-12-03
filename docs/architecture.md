# Architecture

## Components

| Component | Responsibility | Notes |
|---|---|---|
| **Core** (`packages/core`) | Prediction of the next debit, four rules, action state machine, pre-debit notices, the AI pipeline (pseudonymise → scan → extract → verify → checks → judge → evidence check → gate), letter-draft validation, chat-agent sandbox, evaluation scoring, synthetic fixtures | Pure functions; no I/O, no clock (the business date is passed in) |
| **API** (`apps/api`) | HTTP, auth, config, providers, state, audit; serves the web build | Fastify 5 |
| **Web** (`apps/web`) | React single-page app | Talks only to `/api/v1` on the same origin |

## Ports and adapters

| Port | Implemented | Production adapter (not built) |
|---|---|---|
| `DataSource` | `SyntheticDataSource` | Mandates and collections from the payments platform; documents from a consented upload store |
| `StateStore` | `MemoryStore` | A database (skips, mandate states, audit, idempotency keys, investigation results) |
| `ModelPort` | `azure-openai`, `openai-compatible` (Ollama etc.), `anthropic`, `mock`, `none` | — |
| Authenticator | `none`, `oidc` (JWKS) | — |

## The investigation pipeline

```mermaid
flowchart TD
  D[Documents + payment descriptions] --> P[Pseudonymise: identity data → tokens]
  D --> S[Injection scan]
  P --> X[EXTRACT — model reads one document, returns typed facts only]
  X --> V[Verify: quote verbatim, value in quote, quote clean]
  V --> C[Code checks: dates and amounts]
  V --> J[JUDGE — model sees verified facts + checks, never raw text]
  C --> J
  S --> J
  J --> E[Evidence check]
  E --> G[Policy gate — only towards human review]
  G --> R[Verdict + evidence + suggested action]
```

An agreement is investigated when a rule fired or the customer has a document for it. The synthetic scenario needs 16 model calls (one per document plus one per agreement).

## Pre-debit notices

`buildNotices` lists debits expected within `NOTICE_LEAD_DAYS` (default 2) of the business date. The amount comes from a verified price-change letter when one applies, otherwise from history. Advice (`SKIP_RECOMMENDED`, `REVIEW`) comes only from facts that apply to the *upcoming* debit. Skips live in a separate "skip book" so the action state machine is unchanged.

## Request flow (skip)

1. `POST /api/v1/notices/skip {mandateId, date}`
2. Auth hook resolves the customer (token subject → customer).
3. Notices are rebuilt for the business date; the skip must match an open notice and be before the debit date.
4. The skip is stored, an audit entry is written, and a simulated outcome is returned. No money moves.

## Business date

Synthetic data is anchored in November 2026, so `CLOCK_MODE=fixed` with `CLOCK_FIXED_DATE` is the default. `ALLOW_CLOCK_OVERRIDE=true` lets the demo move the date with `?date=`. Use `CLOCK_MODE=system` once real data is connected.
