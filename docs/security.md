# Security

## Data

- Synthetic data only. `npm run check:synthetic` (also in CI) asserts fake IBANs (bank code `TEST`), fake creditor ids, and no real bank, employer or internal project names anywhere in the repository.
- No database: state is in memory and lost on restart.

## AI guardrails

| Risk | Control | Test |
|---|---|---|
| Personal data reaches a model | Consistent tokenisation of names, addresses, e-mail, phone, IBANs, reference numbers; payload scan | core `ai.test.ts`, API investigation test, `npm run eval` |
| Prompt injection in a document | Injection scan; quarantined extraction; facts-only judge; gate refuses EXPECTED with a suspicious document | core `ai.test.ts` |
| Hallucinated facts or proof | Verbatim quote + value-in-quote checks; evidence re-check | core `ai.test.ts` |
| Model arithmetic errors | Code checks for dates and amounts | core `ai.test.ts` |
| Model unavailable or malformed | Strict schemas; fallback to rules only | API provider tests |
| AI moves money | No such capability; actions need customer confirmation; chat agent can only create proposals | core `ai.test.ts`, e2e |

## Application security

| Area | Control |
|---|---|
| Authentication | OIDC bearer tokens (JWKS, issuer, audience, expiry); `none` refused in production unless explicitly allowed |
| Input | Zod schemas, strict objects, 16 KB body limit |
| Abuse | Global and per-customer investigation rate limits; one investigation at a time per customer |
| Headers | CSP (`default-src 'self'`, no inline script, `frame-ancestors 'none'`), HSTS in production, nosniff, referrer policy and others via Helmet |
| Idempotency | `Idempotency-Key` required on actions; replays return the stored response |
| Audit | Every skip, undo, action and investigation with request id and timestamps |
| Logging | Structured JSON; authorization and API-key headers redacted; no bodies or prompts |
| Errors | Generic messages; details only in server logs |
| Supply chain | Lockfile, `npm ci --ignore-scripts`, `npm audit` in CI, Dependabot, gitleaks |
| Container | Multi-stage, production dependencies only, non-root user, health check; compose runs read-only with all capabilities dropped |

## Not yet in place (needed before real customers)

Strong customer authentication for actions; a real data source and a database store; integration with payment processing for refusals and limits; notification channels; metrics and tracing; penetration test; data-protection impact assessment; model-risk review; accessibility audit; evaluation with the approved model on realistic data.
