import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyBaseLogger } from 'fastify';
import helmet from '@fastify/helmet';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { z, ZodError } from 'zod';
import {
  DEFAULT_CONFIG, HOLIDAYS, Pseudonymizer, applyAction, buildNotices, diffDays, eur, evaluate, investigate,
  nextExpected, noticeText, score, simulateWithSkips, skipDebit, undoSkip, usualAmountCents,
  type Investigation, type Mandate, type MandateState, type Action, type EvalItem,
} from '@mdd/core';
import type { Config } from './config.ts';
import type { DataSource, Customer } from './data.ts';
import type { StateStore, AuditEntry } from './store.ts';
import type { NamedModel } from './providers.ts';
import { createAuthenticator, AuthError } from './auth.ts';
import { businessDate } from './clock.ts';

export interface Deps {
  cfg: Config; data: DataSource; store: StateStore;
  /** A model, null for rules only, or a factory that receives the app logger. */
  model: NamedModel | null | ((log: FastifyBaseLogger) => NamedModel | null);
  jwks?: Parameters<typeof createAuthenticator>[2];
}

declare module 'fastify' { interface FastifyRequest { customer: Customer; } }

const ALL_TOKENS = ['CREDITOR', 'PERSON', 'ADDRESS', 'EMAIL', 'IBAN', 'PHONE', 'POSTCODE', 'REF'] as const;
const DateQ = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
const SkipBody = z.object({ mandateId: z.string().regex(/^MNDT-\d{4}$/), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();
const ActionBody = z.discriminatedUnion('type', [
  z.object({ type: z.literal('PAUSE'), until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict(),
  z.object({ type: z.literal('LIMIT'), limitCents: z.number().int().positive().max(100_000_000) }).strict(),
  z.object({ type: z.literal('STOP') }).strict(),
  z.object({ type: z.literal('RESUME') }).strict(),
]);
const IdParam = z.object({ id: z.string().regex(/^MNDT-\d{4}$/) }).strict();
const IdemKey = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);

class HttpError extends Error {
  readonly status: number; readonly code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

export async function buildApp(deps: Deps): Promise<FastifyInstance> {
  const { cfg, data, store } = deps;
  const app = Fastify({
    logger: cfg.LOG_LEVEL === 'silent' ? false : {
      level: cfg.LOG_LEVEL,
      redact: { paths: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["api-key"]', 'req.headers["x-api-key"]'], censor: '[redacted]' },
    },
    bodyLimit: 16 * 1024,
    trustProxy: cfg.TRUST_PROXY,
    genReqId: () => randomUUID(),
  });
  const model = typeof deps.model === 'function' ? deps.model(app.log) : deps.model;

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'], imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"],
        objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"],
      },
    },
    hsts: cfg.NODE_ENV === 'production' ? { maxAge: 31536000, includeSubDomains: true } : false,
  });
  if (cfg.CORS_ORIGINS.length) await app.register(cors, { origin: cfg.CORS_ORIGINS, methods: ['GET', 'POST'], credentials: false });
  await app.register(rateLimit, { max: cfg.RATE_LIMIT_PER_MINUTE, timeWindow: '1 minute' });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) return reply.status(400).send({ error: { code: 'INVALID_INPUT', message: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') } });
    if (err instanceof HttpError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } });
    if (err instanceof AuthError) return reply.status(401).send({ error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) return reply.status(status).send({ error: { code: status === 429 ? 'RATE_LIMITED' : status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST', message: status === 429 ? 'Too many requests' : 'Bad request' } });
    req.log.error({ err }, 'unhandled error');
    return reply.status(500).send({ error: { code: 'INTERNAL', message: 'Something went wrong' } });
  });

  // ---- health (no auth) ----
  app.get('/healthz', async () => ({ status: 'ok' }));
  app.get('/readyz', async () => ({ status: 'ok', dataSource: data.kind, modelProvider: model?.name ?? 'none (rules only)' }));

  // ---- auth for /api ----
  const authenticate = createAuthenticator(cfg, data, deps.jwks);
  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    if (req.url.startsWith('/api/v1/openapi.json')) return;
    req.customer = await authenticate(req);
  });

  const openapi = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'));
  app.get('/api/v1/openapi.json', async () => openapi);

  // ---- helpers ----
  const today = (req: FastifyRequest) => businessDate(cfg, DateQ.parse(req.query ?? {}).date);
  const mandatesFor = (c: Customer): Mandate[] => {
    const st = store.get(c.id);
    return data.listMandates(c.id).map((m) => ({ ...m, state: st.mandateStates[m.id] ?? m.state }));
  };
  const findMandate = (c: Customer, id: string) => {
    const m = mandatesFor(c).find((x) => x.id === id);
    if (!m) throw new HttpError(404, 'NOT_FOUND', 'No such direct debit');
    return m;
  };
  const audit = (c: Customer, req: FastifyRequest, e: Omit<AuditEntry, 'at' | 'requestId'>) =>
    store.get(c.id).audit.push({ ...e, at: new Date().toISOString(), requestId: String(req.id) });
  const lastInvestigations = (c: Customer): Investigation[] => ((store.get(c.id).investigation as { raw?: Investigation[] } | null)?.raw) ?? [];

  // ---- config for the web app ----
  app.get('/api/v1/config', async (req) => ({
    dataMode: data.kind, modelProvider: model?.name ?? null, modelIsMock: model?.isMock ?? false,
    demoFeatures: cfg.DEMO_FEATURES, allowClockOverride: cfg.ALLOW_CLOCK_OVERRIDE, businessDate: businessDate(cfg),
    noticeLeadDays: cfg.NOTICE_LEAD_DAYS, customer: { displayName: req.customer.displayName },
  }));

  // ---- debits ----
  app.get('/api/v1/debits', async (req) => {
    const d = today(req);
    const invs = lastInvestigations(req.customer);
    return mandatesFor(req.customer).map((m) => {
      const next = nextExpected(m, HOLIDAYS);
      const inv = invs.find((i) => i.mandateId === m.id && i.triggered);
      const last = m.history[m.history.length - 1];
      return {
        id: m.id, creditorName: m.creditorName, category: m.category, frequency: m.frequency, maskedIban: m.maskedIban,
        usualAmountCents: usualAmountCents(m), latestDebit: last, state: m.state, nextExpected: next, daysUntilNext: diffDays(next, d),
        ruleFlags: evaluate(m, d, DEFAULT_CONFIG).map((f) => ({ code: f.code, params: f.params })), verdict: inv?.final.verdict ?? null,
        skippedNext: store.get(req.customer.id).skips.has(`${m.id}|${next}`),
      };
    }).sort((a, b) => diffDays(a.nextExpected, b.nextExpected));
  });

  app.get('/api/v1/debits/:id', async (req) => {
    const { id } = IdParam.parse(req.params);
    const m = findMandate(req.customer, id);
    return { id: m.id, creditorName: m.creditorName, category: m.category, frequency: m.frequency, maskedIban: m.maskedIban,
      usualAmountCents: usualAmountCents(m), state: m.state, history: m.history, nextExpected: nextExpected(m, HOLIDAYS) };
  });

  app.post('/api/v1/debits/:id/actions', async (req, reply) => {
    const { id } = IdParam.parse(req.params);
    const key = IdemKey.safeParse(req.headers['idempotency-key']);
    if (!key.success) throw new HttpError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header (8-64 letters, digits, - or _)');
    const st = store.get(req.customer.id);
    const seen = st.idempotency.get(`${id}|${key.data}`);
    if (seen) return reply.status(seen.status).send(seen.body);
    const action = ActionBody.parse(req.body) as Action;
    const m = findMandate(req.customer, id);
    const d = today(req);
    const r = applyAction(m, action, d, DEFAULT_CONFIG);
    let status = 200; let body: unknown;
    if (!r.ok) { status = 422; body = { error: { code: r.reason, message: 'This action is not possible in the current status' } }; }
    else {
      st.mandateStates[id] = r.state as MandateState;
      audit(req.customer, req, { businessDate: d, type: action.type, mandateId: id, detail: { ...(action as Record<string, string | number>) } });
      body = { id, state: r.state };
    }
    st.idempotency.set(`${id}|${key.data}`, { status, body });
    return reply.status(status).send(body);
  });

  // ---- pre-debit notices ----
  const noticesFor = (c: Customer, d: string) =>
    buildNotices(mandatesFor(c), lastInvestigations(c), store.get(c.id).skips, d, HOLIDAYS, cfg.NOTICE_LEAD_DAYS);
  const pseudoFor = (c: Customer) => new Pseudonymizer(data.knownEntities(c.id));

  app.get('/api/v1/notices', async (req) => {
    const d = today(req);
    const names = Object.fromEntries(mandatesFor(req.customer).map((m) => [m.id, m.creditorName]));
    const pseudo = pseudoFor(req.customer);
    const docs = data.listDocuments(req.customer.id);
    pseudo.encode(docs.map((x) => x.text).join('\n'));            // same token numbering as during the investigation
    return noticesFor(req.customer, d).map((n) => ({
      ...n, creditorName: names[n.mandateId], text: noticeText(n, names[n.mandateId], 'en'),
      evidence: n.evidence ? { docId: n.evidence.docId, quote: pseudo.decode(n.evidence.quote, [...ALL_TOKENS]).text } : undefined,
    }));
  });

  app.post('/api/v1/notices/skip', async (req) => {
    const b = SkipBody.parse(req.body);
    const d = today(req);
    const st = store.get(req.customer.id);
    const r = skipDebit(st.skips, noticesFor(req.customer, d), b.mandateId, b.date, d);
    if (!r.ok) throw new HttpError(422, r.reason, 'This debit cannot be skipped');
    st.skips = new Set(r.book);
    const m = findMandate(req.customer, b.mandateId);
    const notice = noticesFor(req.customer, d).find((n) => n.mandateId === b.mandateId)!;
    audit(req.customer, req, { businessDate: d, type: 'SKIP', mandateId: b.mandateId, detail: { debitDate: b.date } });
    return { skipped: true, simulatedOutcome: simulateWithSkips(m, st.skips, notice.amountCents, b.date) };
  });

  app.post('/api/v1/notices/unskip', async (req) => {
    const b = SkipBody.parse(req.body);
    const d = today(req);
    const st = store.get(req.customer.id);
    const r = undoSkip(st.skips, b.mandateId, b.date, d);
    if (!r.ok) throw new HttpError(422, r.reason, 'This skip cannot be undone');
    st.skips = new Set(r.book);
    audit(req.customer, req, { businessDate: d, type: 'UNDO_SKIP', mandateId: b.mandateId, detail: { debitDate: b.date } });
    return { skipped: false };
  });

  // ---- AI investigation ----
  await app.register(async (scoped) => {
    await scoped.register(rateLimit, { max: cfg.INVESTIGATION_RATE_PER_MINUTE, timeWindow: '1 minute', keyGenerator: (req) => req.customer?.id ?? req.ip });
    scoped.post('/api/v1/investigations', async (req) => {
      const st = store.get(req.customer.id);
      if (st.investigationRunning) throw new HttpError(409, 'ALREADY_RUNNING', 'An investigation is already running');
      st.investigationRunning = true;
      try {
        const d = today(req);
        const pseudo = pseudoFor(req.customer);
        const docs = data.listDocuments(req.customer.id);
        const ctx = { model, pseudo, today: d, holidays: HOLIDAYS, cfg: DEFAULT_CONFIG, lang: 'en' as const };
        const raw = await Promise.all(mandatesFor(req.customer).map((m) => investigate(m, docs, ctx)));
        const result = toResponse(raw, pseudo, d, model, cfg.DEMO_FEATURES);
        st.investigation = { ...result, raw };
        audit(req.customer, req, { businessDate: d, type: 'INVESTIGATION', detail: { provider: result.provider, aiCalls: result.aiCalls } });
        return result;
      } finally { st.investigationRunning = false; }
    });
  });

  app.get('/api/v1/investigations/latest', async (req) => {
    const inv = store.get(req.customer.id).investigation as ({ raw: unknown } & Record<string, unknown>) | null;
    if (!inv) throw new HttpError(404, 'NOT_FOUND', 'No investigation has run yet');
    const { raw: _raw, ...rest } = inv;
    return rest;
  });

  // ---- documents, audit, scoreboard ----
  app.get('/api/v1/documents', async (req) => {
    const pseudo = pseudoFor(req.customer);
    return data.listDocuments(req.customer.id).map((d) => ({
      id: d.id, mandateId: d.mandateId, source: d.source, date: d.date, text: d.text,
      ...(cfg.DEMO_FEATURES ? { aiView: pseudo.encode(d.text) } : {}),
    }));
  });

  app.get('/api/v1/audit', async (req) => store.get(req.customer.id).audit.slice(-200));

  app.get('/api/v1/scoreboard', async (req) => {
    const labels = data.labels(req.customer.id);
    if (!cfg.DEMO_FEATURES || !labels) throw new HttpError(404, 'NOT_FOUND', 'Scoreboard is a demo feature');
    const invs = lastInvestigations(req.customer);
    const d = businessDate(cfg);
    const items: EvalItem[] = data.listMandates(req.customer.id).map((m) => {
      const inv = invs.find((i) => i.mandateId === m.id);
      const final = inv ? inv.final.verdict : 'EXPECTED';
      return { caseId: m.id, label: labels[m.id], rulesFlagged: evaluate(m, d, DEFAULT_CONFIG).length > 0, injected: !!inv?.suspicious.length,
        rawModelVerdict: inv?.triggered ? final : null, final };
    });
    return { aiHasRun: invs.length > 0, ...score(items) };
  });

  // ---- web app ----
  const webDir = cfg.WEB_DIST_DIR ? resolve(cfg.WEB_DIST_DIR) : null;
  if (webDir && existsSync(webDir)) {
    await app.register(fastifyStatic, { root: webDir, index: ['index.html'], maxAge: '1h', immutable: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) return reply.header('cache-control', 'no-cache').sendFile('index.html');
      return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } });
    });
  } else {
    app.setNotFoundHandler((_req, reply) => reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } }));
  }
  return app;
}

/** Shape returned to the browser. Tokens are turned back into (fictional) names here, for display only. */
function toResponse(raw: Investigation[], pseudo: Pseudonymizer, d: string, model: NamedModel | null, demo: boolean) {
  const show = (s: string) => pseudo.decode(s, [...ALL_TOKENS]).text;
  return {
    ranAt: new Date().toISOString(), businessDate: d, provider: model?.name ?? 'none (rules only)', providerIsMock: model?.isMock ?? false,
    aiCalls: raw.reduce((n, i) => n + i.trace.length, 0),
    results: raw.filter((i) => i.triggered).map((i) => ({
      mandateId: i.mandateId,
      ruleFlags: i.ruleFlags.map((f) => ({ code: f.code, params: f.params })),
      verdict: i.final.verdict, source: i.final.source, confidence: i.final.confidence ?? null,
      explanation: show(i.final.explanation), suggestedAction: i.final.suggestedAction, gateReasons: i.final.gateReasons,
      evidence: i.final.evidence.map((e) => ({ docId: e.docId, quote: show(e.quote) })),
      facts: i.docFacts.flatMap((df) => df.facts.map((f) => ({ docId: df.docId, docType: df.docType, kind: f.kind, value: show(f.value), quote: show(f.quote) }))),
      rejectedFacts: i.rejectedFacts.map((r) => ({ docId: r.docId, kind: r.fact.kind, reason: r.reason })),
      checks: i.checks.map((c) => ({ code: c.code, kind: c.kind })),
      suspiciousDocuments: i.suspicious,
      problems: i.errors,
      ...(demo ? { trace: i.trace.map((t) => ({ task: t.task, payload: t.user })) } : {}),
    })),
  };
}

