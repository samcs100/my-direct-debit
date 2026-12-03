# Configuration

All settings are environment variables, validated at start-up. Invalid configuration stops the process with a message that names the variable but never echoes its value.

| Variable | Default | Meaning |
|---|---|---|
| `NODE_ENV` | `development` | `production` enables HSTS and the production guards below |
| `HOST`, `PORT` | `0.0.0.0`, `8080` | Listen address |
| `LOG_LEVEL` | `info` | `silent` … `trace`. Logs never include request bodies, prompts or tokens |
| `TRUST_PROXY` | `false` | Set `true` behind a reverse proxy |
| `CORS_ORIGINS` | empty | Comma-separated origins; empty = same origin only |
| `WEB_DIST_DIR` | unset | Folder with the built web app to serve |
| `AUTH_MODE` | `none` | `none` or `oidc` |
| `ALLOW_ANONYMOUS_DEMO` | `false` | Required to run `AUTH_MODE=none` in production |
| `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URL` | — | Required for `oidc`. Signature, issuer, audience and expiry are checked |
| `DATA_SOURCE` | `synthetic` | Only `synthetic` exists |
| `DEMO_CUSTOMER_ID` | `cust-demo-001` | The fictional customer |
| `DEMO_FEATURES` | `false` | Scoreboard, "what the AI saw" payloads, tokenised document view |
| `CLOCK_MODE` | `fixed` | `fixed` or `system` |
| `CLOCK_FIXED_DATE` | `2026-11-12` | Business date when fixed |
| `ALLOW_CLOCK_OVERRIDE` | `false` | Allow `?date=` (demo) |
| `NOTICE_LEAD_DAYS` | `2` | Days before a debit that the notice appears (1–14) |
| `MODEL_PROVIDER` | `none` | `none`, `mock`, `azure-openai`, `openai-compatible`, `anthropic` |
| `ALLOW_MOCK_MODEL` | `false` | Required for `mock` in production |
| `MODEL_TIMEOUT_MS` | `30000` | Per call; one retry on 408/429/5xx |
| `MODEL_MAX_TOKENS` | `800` | Per call |
| `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_DEPLOYMENT`, `AZURE_OPENAI_API_KEY` | — | Required for `azure-openai` |
| `AZURE_OPENAI_API_VERSION` | `2024-10-21` | Check it against your Azure resource |
| `OPENAI_BASE_URL`, `OPENAI_MODEL` | — | Required for `openai-compatible` (e.g. Ollama `http://localhost:11434/v1`) |
| `OPENAI_API_KEY` | — | Optional bearer key |
| `ANTHROPIC_MODEL`, `ANTHROPIC_API_KEY` | — | Required for `anthropic` |
| `ANTHROPIC_BASE_URL` | `https://api.anthropic.com` | |
| `RATE_LIMIT_PER_MINUTE` | `120` | Per client, all routes |
| `INVESTIGATION_RATE_PER_MINUTE` | `5` | Per customer, AI investigation |

Secrets belong in your platform's secret store (e.g. Azure Key Vault, Kubernetes secrets), injected as environment variables. Never commit `.env`.
