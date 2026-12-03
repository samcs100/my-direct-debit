import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateKeyPair, exportJWK, SignJWT, createLocalJWKSet } from 'jose';
import { PRIVATE_STRINGS } from '@mdd/core';
import { loadConfig, ConfigError } from '../src/config.ts';
import { makeApp } from './helpers.ts';

const json = (r: { body: string }) => JSON.parse(r.body);
const leaks = (s: string) => PRIVATE_STRINGS.filter((p) => s.toLowerCase().includes(p.toLowerCase()));

test('config: safe defaults, production guards, secrets never echoed', () => {
  const c = loadConfig({});
  assert.equal(c.MODEL_PROVIDER, 'none'); assert.equal(c.AUTH_MODE, 'none'); assert.equal(c.DEMO_FEATURES, false); assert.equal(c.ALLOW_CLOCK_OVERRIDE, false);
  assert.throws(() => loadConfig({ NODE_ENV: 'production' }), (e: ConfigError) => e.issues.some((i) => i.startsWith('AUTH_MODE')));
  assert.doesNotThrow(() => loadConfig({ NODE_ENV: 'production', ALLOW_ANONYMOUS_DEMO: 'true' }));
  assert.throws(() => loadConfig({ NODE_ENV: 'production', ALLOW_ANONYMOUS_DEMO: 'true', MODEL_PROVIDER: 'mock' }), ConfigError);
  assert.throws(() => loadConfig({ AUTH_MODE: 'oidc' }), (e: ConfigError) => e.issues.length === 3);
  try { loadConfig({ MODEL_PROVIDER: 'azure-openai', AZURE_OPENAI_API_KEY: 'super-secret-value' }); assert.fail(); }
  catch (e) { assert.ok(e instanceof ConfigError); assert.ok(!e.message.includes('super-secret-value')); assert.ok(e.message.includes('AZURE_OPENAI_ENDPOINT')); }
});

test('health, security headers, 404 shape, body limit', async () => {
  const app = await makeApp();
  const h = await app.inject('/healthz');
  assert.equal(h.statusCode, 200);
  assert.match(String(h.headers['content-security-policy']), /default-src 'self'/);
  assert.match(String(h.headers['content-security-policy']), /frame-ancestors 'none'/);
  assert.equal(h.headers['x-content-type-options'], 'nosniff');
  const nf = await app.inject('/api/v1/nope');
  assert.equal(nf.statusCode, 404); assert.equal(json(nf).error.code, 'NOT_FOUND');
  const big = await app.inject({ method: 'POST', url: '/api/v1/notices/skip', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ x: 'a'.repeat(20000) }) });
  assert.equal(big.statusCode, 413);
  await app.close();
});

test('debits: 12 sorted by next date, 4 rule flags, validation and 404', async () => {
  const app = await makeApp();
  const list = json(await app.inject('/api/v1/debits'));
  assert.equal(list.length, 12);
  assert.equal(list[0].creditorName, 'TelcoNext Mobiel');
  assert.equal(list.filter((d: any) => d.ruleFlags.length).length, 4);
  assert.equal((await app.inject('/api/v1/debits/MNDT-0099')).statusCode, 404);
  assert.equal((await app.inject('/api/v1/debits/bad')).statusCode, 400);
  assert.equal((await app.inject('/api/v1/debits?date=yesterday')).statusCode, 400);
  await app.close();
});

test('notices: rules-only first, then AI-informed; date override only when allowed', async () => {
  const app = await makeApp({ MODEL_PROVIDER: 'mock' });
  const before = json(await app.inject('/api/v1/notices'));
  assert.deepEqual(before.map((n: any) => [n.creditorName, n.amountCents, n.amountBasis]), [['TelcoNext Mobiel', 2450, 'HISTORY']]);
  const inv = await app.inject({ method: 'POST', url: '/api/v1/investigations' });
  assert.equal(inv.statusCode, 200);
  const after = json(await app.inject('/api/v1/notices'));
  assert.deepEqual([after[0].amountCents, after[0].amountBasis], [2750, 'LETTER']);
  const n29 = json(await app.inject('/api/v1/notices?date=2026-11-29'));
  const fit = n29.find((n: any) => n.mandateId === 'MNDT-0001');
  assert.equal(fit.advice, 'SKIP_RECOMMENDED');
  assert.deepEqual(fit.evidence, { docId: 'DOC-01', quote: 'Your membership ends on 31 October 2026' });
  assert.match(fit.text, /We recommend skipping this debit/);
  await app.close();
  const locked = await makeApp({ ALLOW_CLOCK_OVERRIDE: 'false' });
  assert.deepEqual(json(await locked.inject('/api/v1/notices?date=2026-11-29')).map((n: any) => n.mandateId), ['MNDT-0009']);   // override ignored
  await locked.close();
});

test('skip / undo with audit trail', async () => {
  const app = await makeApp({ MODEL_PROVIDER: 'mock' });
  await app.inject({ method: 'POST', url: '/api/v1/investigations' });
  const body = { mandateId: 'MNDT-0001', date: '2026-12-01' };
  const s = await app.inject({ method: 'POST', url: '/api/v1/notices/skip?date=2026-11-29', payload: body });
  assert.equal(s.statusCode, 200); assert.equal(json(s).simulatedOutcome, 'REFUSED_SKIPPED');
  const again = await app.inject({ method: 'POST', url: '/api/v1/notices/skip?date=2026-11-29', payload: body });
  assert.equal(again.statusCode, 422); assert.equal(json(again).error.code, 'ALREADY_SKIPPED');
  const late = await app.inject({ method: 'POST', url: '/api/v1/notices/unskip?date=2026-12-01', payload: body });
  assert.equal(json(late).error.code, 'TOO_LATE');
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/notices/unskip?date=2026-11-30', payload: body })).statusCode, 200);
  const extraKey = await app.inject({ method: 'POST', url: '/api/v1/notices/skip?date=2026-11-29', payload: { ...body, evil: 1 } });
  assert.equal(extraKey.statusCode, 400);
  const audit = json(await app.inject('/api/v1/audit'));
  assert.deepEqual(audit.map((a: any) => a.type), ['INVESTIGATION', 'SKIP', 'UNDO_SKIP']);
  assert.ok(audit.every((a: any) => a.requestId && a.at));
  await app.close();
});

test('actions: idempotency key required, replay safe, state machine enforced', async () => {
  const app = await makeApp();
  const url = '/api/v1/debits/MNDT-0007/actions';
  assert.equal(json(await app.inject({ method: 'POST', url, payload: { type: 'STOP' } })).error.code, 'IDEMPOTENCY_KEY_REQUIRED');
  const h = { 'idempotency-key': 'stop-quickloan-1' };
  const a = await app.inject({ method: 'POST', url, headers: h, payload: { type: 'STOP' } });
  assert.equal(a.statusCode, 200); assert.deepEqual(json(a).state, { status: 'STOPPED' });
  const replay = await app.inject({ method: 'POST', url, headers: h, payload: { type: 'STOP' } });
  assert.equal(replay.body, a.body);
  const lim = await app.inject({ method: 'POST', url, headers: { 'idempotency-key': 'limit-quickloan-1' }, payload: { type: 'LIMIT', limitCents: 1000 } });
  assert.equal(lim.statusCode, 422); assert.equal(json(lim).error.code, 'NOT_ALLOWED_FROM_STATE');
  assert.equal((await app.inject({ method: 'POST', url, headers: { 'idempotency-key': 'bad-body-123' }, payload: { type: 'TRANSFER' } })).statusCode, 400);
  assert.equal(json(await app.inject('/api/v1/debits')).find((d: any) => d.id === 'MNDT-0007').state.status, 'STOPPED');
  assert.equal(json(await app.inject('/api/v1/audit')).length, 1);
  await app.close();
});

test('investigation: verdicts with the mock model, trace only in demo mode, no private strings sent', async () => {
  const app = await makeApp({ MODEL_PROVIDER: 'mock' });
  const r = json(await app.inject({ method: 'POST', url: '/api/v1/investigations' }));
  assert.equal(r.providerIsMock, true); assert.equal(r.aiCalls, 16);
  assert.deepEqual(Object.fromEntries(r.results.map((x: any) => [x.mandateId, x.verdict])), {
    'MNDT-0001': 'UNEXPECTED', 'MNDT-0002': 'EXPECTED', 'MNDT-0003': 'UNEXPECTED', 'MNDT-0007': 'NEEDS_REVIEW', 'MNDT-0008': 'UNEXPECTED', 'MNDT-0009': 'EXPECTED' });
  const payloads = r.results.flatMap((x: any) => x.trace.map((t: any) => t.payload)).join('\n');
  assert.deepEqual(leaks(payloads), []);
  assert.equal(r.results[0].evidence[0].quote, 'Your membership ends on 31 October 2026');
  const latest = json(await app.inject('/api/v1/investigations/latest'));
  assert.equal(latest.results.length, 6); assert.equal(latest.raw, undefined);
  const sb = json(await app.inject('/api/v1/scoreboard'));
  assert.deepEqual([sb.ai.tp, sb.ai.fp, sb.ai.fn, sb.rulesOnly.tp, sb.rulesOnly.fp, sb.rulesOnly.fn], [4, 0, 0, 3, 1, 1]);
  await app.close();
  const prod = await makeApp({ MODEL_PROVIDER: 'mock', DEMO_FEATURES: 'false' });
  const p = json(await prod.inject({ method: 'POST', url: '/api/v1/investigations' }));
  assert.ok(p.results.every((x: any) => !('trace' in x)));
  assert.equal((await prod.inject('/api/v1/scoreboard')).statusCode, 404);
  assert.ok(json(await prod.inject('/api/v1/documents')).every((d: any) => !('aiView' in d)));
  await prod.close();
});

test('investigation without a model falls back to rules only', async () => {
  const app = await makeApp();
  const r = json(await app.inject({ method: 'POST', url: '/api/v1/investigations' }));
  assert.equal(r.aiCalls, 0);
  assert.ok(r.results.every((x: any) => x.source === 'RULES_ONLY'));
  assert.equal(r.results.find((x: any) => x.mandateId === 'MNDT-0001').verdict, 'EXPECTED');   // rules cannot read the cancellation
  await app.close();
});

test('investigation rate limit per customer', async () => {
  const app = await makeApp({ INVESTIGATION_RATE_PER_MINUTE: '1' });
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/investigations' })).statusCode, 200);
  const r = await app.inject({ method: 'POST', url: '/api/v1/investigations' });
  assert.equal(r.statusCode, 429);
  await app.close();
});

test('OIDC: rejects missing, wrong-audience and expired tokens; accepts a valid one; never logs the token', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const env = { AUTH_MODE: 'oidc', OIDC_ISSUER: 'https://login.example.test', OIDC_AUDIENCE: 'mdd-api', OIDC_JWKS_URL: 'https://login.example.test/jwks', LOG_LEVEL: 'info' };
  const lines: string[] = [];
  const orig = process.stdout.write.bind(process.stdout);
  (process.stdout as any).write = (c: any, ...rest: any[]) => { lines.push(String(c)); return true; };
  try {
    const app = await makeApp(env, { jwks });
    const sign = (aud: string, exp: string) => new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setSubject('user-123')
      .setIssuer('https://login.example.test').setAudience(aud).setIssuedAt().setExpirationTime(exp).sign(privateKey);
    assert.equal((await app.inject('/api/v1/debits')).statusCode, 401);
    assert.equal((await app.inject({ url: '/api/v1/debits', headers: { authorization: `Bearer ${await sign('other-api', '5m')}` } })).statusCode, 401);
    const expired = await new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setSubject('u').setIssuer('https://login.example.test')
      .setAudience('mdd-api').setIssuedAt(Math.floor(Date.now() / 1000) - 7200).setExpirationTime(Math.floor(Date.now() / 1000) - 3600).sign(privateKey);
    assert.equal((await app.inject({ url: '/api/v1/debits', headers: { authorization: `Bearer ${expired}` } })).statusCode, 401);
    const good = await sign('mdd-api', '5m');
    const ok = await app.inject({ url: '/api/v1/debits', headers: { authorization: `Bearer ${good}` } });
    assert.equal(ok.statusCode, 200);
    assert.equal((await app.inject('/healthz')).statusCode, 200);                  // health needs no token
    await app.close();
    assert.ok(lines.length > 0, 'logs were produced');
    assert.ok(!lines.join('').includes(good.slice(20, 60)), 'token not in logs');
  } finally { (process.stdout as any).write = orig; }
});

test('OpenAPI document matches the registered routes', async () => {
  const app = await makeApp();
  const spec = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'));
  for (const [path, ops] of Object.entries<any>(spec.paths)) {
    for (const method of Object.keys(ops)) {
      assert.ok(app.hasRoute({ method: method.toUpperCase() as any, url: path.replace(/\{(\w+)\}/g, ':$1') }), `${method} ${path}`);
    }
  }
  const served = json(await app.inject('/api/v1/openapi.json'));
  assert.equal(served.info.title, 'My Direct Debits API');
  await app.close();
});
