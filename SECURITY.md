# Security policy

This project uses **synthetic data only**. It contains no real customer, account or company data, and it must not be connected to real data without a security and data-protection review.

## Reporting a vulnerability

Please open a private security advisory on GitHub (Security → Report a vulnerability) rather than a public issue. Include steps to reproduce. We aim to respond within 5 working days.

## Scope notes

- The `mock` model provider is a scripted stand-in for demos and tests. It is refused in production unless `ALLOW_MOCK_MODEL=true`.
- `AUTH_MODE=none` is refused in production unless `ALLOW_ANONYMOUS_DEMO=true`. Any internet-facing deployment should use `AUTH_MODE=oidc`.
- State is kept in memory (lost on restart). See `docs/security.md` for the threat model and the list of what a real deployment still needs.
