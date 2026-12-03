# My Direct Debits — AI Debit Investigator

> Two days before every direct debit, the customer sees the amount and can **skip it with one tap** (like UPI AutoPay). An AI reads the letters and payment descriptions behind each debit — cancellations, price changes, yearly bills — decides whether the debit is **expected**, and **quotes the sentence that proves it**. The AI never sees names or account numbers and can never move money.

**Synthetic data only.** A fictional customer and fictional companies. No real account, no real payments.

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)

---

## The problem

Direct debits are convenient, but customers usually find out about a wrong one *after* the money has gone. The information to spot it is often already in their inbox: "your membership ends on 31 October", "your price changes on 1 November", "your yearly bill of €96,50 will be collected with November's payment". Nobody connects those letters to the payments, and simple rules can't read them:

| Situation | Simple rules | With the AI |
|---|---|---|
| Gym collects after the membership was cancelled (normal amount) | Missed | **Caught**, quoting the cancellation email |
| Energy debit twice the usual (it is the yearly settlement) | False alarm | **Cleared**: €118,00 + €96,50 = €214,50 |
| Same invoice collected twice | Flagged | **Explained** (same invoice reference) |
| New loan company whose letter tries to instruct the AI | Flagged as new | **Needs review**, manipulation flagged |
| Phone plan price rises next month | Wrong amount in the notice | **New amount** in the 2-day notice |

## Features

- **Pre-debit notices** — N days before each expected debit (default 2): amount, and *Allow* / *Skip this debit* / *Undo*. Skipping refuses only that one debit.
- **AI investigation** — extracts facts from documents (Dutch and English), checks them in code, decides EXPECTED / UNEXPECTED / NEEDS_REVIEW with evidence quotes.
- **Actions** — pause or stop future debits (state only; no money moves), with confirmation, idempotency keys and an audit trail.
- **Transparency** — "How the AI decided" and "What the AI saw" (the exact tokenised payloads, demo mode).
- **Scoreboard** — AI vs rules on synthetic ground truth (demo mode), plus `npm run eval` to measure any configured model.

## How the AI is kept safe

1. **Pseudonymisation** — names, addresses, e-mail, phone, IBANs and reference numbers become tokens before any model call; tests assert that no private string is ever sent.
2. **Quarantined extraction** — the model reads one untrusted document at a time and may only return typed facts in a strict schema.
3. **Evidence or nothing** — every fact quote must appear verbatim in the document and contain the value; every verdict quote is re-checked.
4. **Code does the arithmetic** — dates and amounts are compared by code, not by the model.
5. **Injection scan** — documents with instructions aimed at AI are flagged to the customer.
6. **Policy gate** — can only make a verdict *more* cautious (e.g. a manipulated document can never yield EXPECTED).
7. **The AI only proposes** — every action needs the customer's confirmation. No model, or a failing model, falls back to rules only.

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>React app] -->|same origin /api/v1| A[API<br/>Fastify]
  A --> C[Core<br/>rules · notices · AI pipeline · gate]
  A --> D[(DataSource port<br/>synthetic)]
  A --> S[(StateStore port<br/>memory)]
  C -.->|tokens only| M{{Model provider<br/>Azure OpenAI · OpenAI-compatible/Ollama · Anthropic · none}}
```

| Path | What |
|---|---|
| `packages/core` | Domain logic and the guarded AI pipeline (framework-free TypeScript) |
| `apps/api` | Fastify API: config validation, auth (none/OIDC), providers, routes, security headers, rate limits, audit |
| `apps/web` | React + Vite single-page app, served by the API in production |
| `scripts/check-synthetic.ts` | Guard: fake IBANs only, and no real bank/employer names in the repo |

More: [docs/architecture.md](docs/architecture.md) · [docs/configuration.md](docs/configuration.md) · [docs/security.md](docs/security.md) · [OpenAPI](apps/api/openapi.json)

## Quick start

Requires Node.js ≥ 22.18.

```bash
npm ci
npm run build
# demo settings: synthetic data, movable demo date, scripted stand-in model
NODE_ENV=production ALLOW_ANONYMOUS_DEMO=true ALLOW_CLOCK_OVERRIDE=true DEMO_FEATURES=true \
MODEL_PROVIDER=mock ALLOW_MOCK_MODEL=true WEB_DIST_DIR=apps/web/dist npm start
# open http://localhost:8080
```

Development (two terminals): `MODEL_PROVIDER=mock ALLOW_CLOCK_OVERRIDE=true DEMO_FEATURES=true npm run dev:api` and `npm run dev:web` (http://localhost:5173).

With Docker: `docker compose up --build` (see the comments in `docker-compose.yml` for the mock model and a local Ollama).

### Using a real model

Set one provider (details in [docs/configuration.md](docs/configuration.md)):

```bash
MODEL_PROVIDER=azure-openai AZURE_OPENAI_ENDPOINT=https://<resource>.openai.azure.com AZURE_OPENAI_DEPLOYMENT=<name> AZURE_OPENAI_API_KEY=...
MODEL_PROVIDER=openai-compatible OPENAI_BASE_URL=http://localhost:11434/v1 OPENAI_MODEL=<local model>
MODEL_PROVIDER=anthropic ANTHROPIC_MODEL=<model id> ANTHROPIC_API_KEY=...
```

Then measure it before demoing: `npm run eval -w @mdd/api`. It prints accuracy against the synthetic ground truth, AI vs rules, manipulated-document results, private strings sent (must be 0) and latency, and fails if a guard is broken.

## Tests

| Command | Covers |
|---|---|
| `npm test` | Core (41), API (15, incl. OIDC, idempotency, rate limits, provider wire formats against a local stand-in server), web unit tests (5) |
| `npm run test:e2e` | Playwright on the production build: notices, AI run, skip/undo, stop, phone width, security headers, no third-party requests |
| `npm run check:synthetic` | Fake data only; no forbidden names |
| `npm run eval -w @mdd/api` | Model scoreboard with the configured provider |

## What is production-ready, and what is not yet

**In place:** environment-validated config with production guards; OIDC JWT auth; strict input validation; CSP/HSTS and other security headers; rate limits; body-size limits; idempotent actions; audit trail; structured logs with secret redaction and no request/prompt bodies; health and readiness endpoints; graceful shutdown; provider timeouts, retry and fallback; OpenAPI; multi-stage non-root Docker image; CI with tests, e2e, secret scanning, dependency audit and an image smoke test; Dependabot.

**Still needed before real customers:** a real `DataSource` (mandates, collections, consented documents) and a database-backed `StateStore`; strong customer authentication for actions and a real refusal/limit integration with payment processing; push/e-mail notification channels; metrics and tracing; evaluation on a large, realistic dataset with the approved model; accessibility audit; data-protection impact assessment and model-risk review; legal review of skip/limit rules under the SEPA rulebook. The two-day amount is a **prediction** — a bank typically receives the actual collection about one working day before the due date.

## Licence

MIT — see [LICENSE](LICENSE). Not affiliated with, endorsed by or a product of any bank.
