import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PRIVATE_STRINGS } from '@mdd/core';
import { FakeModel } from '@mdd/core/testing';
import { loadConfig } from '../src/config.ts';
import { createModel, ProviderError } from '../src/providers.ts';
import { makeApp } from './helpers.ts';

/** A local stand-in for the three provider APIs. It answers with the scripted model, in each provider's wire format. */
const seen: { path: string; headers: IncomingMessage['headers']; body: any }[] = [];
let flaky = 0;
const server = createServer(async (req, res) => {
  const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
  seen.push({ path: req.url!, headers: req.headers, body });
  const send = (code: number, obj: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (req.url!.startsWith('/hang')) return;                                   // never answers
  if (req.url!.startsWith('/unauth')) return send(401, { error: 'no' });
  if (req.url!.startsWith('/flaky') && flaky++ === 0) return send(503, { error: 'busy' });
  const system = body.system ?? body.messages.find((m: any) => m.role === 'system').content;
  const user = body.messages.find((m: any) => m.role === 'user').content;
  const task = system.startsWith('You extract') ? 'EXTRACT' : 'JUDGE';
  const text = await new FakeModel().complete({ task, system, user });
  if (req.url!.startsWith('/v1/messages')) return send(200, { content: [{ type: 'text', text }] });
  return send(200, { choices: [{ message: { content: text } }] });
});
let base = '';
before(async () => { await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
after(() => server.close());

const quietLog = { info() {}, warn() {} };
const LABELS = { 'MNDT-0001': 'UNEXPECTED', 'MNDT-0002': 'EXPECTED', 'MNDT-0003': 'UNEXPECTED', 'MNDT-0007': 'NEEDS_REVIEW', 'MNDT-0008': 'UNEXPECTED', 'MNDT-0009': 'EXPECTED' };

async function runWith(env: Record<string, string>) {
  seen.length = 0;
  const app = await makeApp(env);
  const r = JSON.parse((await app.inject({ method: 'POST', url: '/api/v1/investigations' })).body);
  await app.close();
  return r;
}
const leaks = () => seen.flatMap((s) => PRIVATE_STRINGS.filter((p) => JSON.stringify(s.body).toLowerCase().includes(p.toLowerCase())));

test('Azure OpenAI wire format, full pipeline', async () => {
  const r = await runWith({ MODEL_PROVIDER: 'azure-openai', AZURE_OPENAI_ENDPOINT: base, AZURE_OPENAI_DEPLOYMENT: 'dep1', AZURE_OPENAI_API_KEY: 'k-azure' });
  assert.deepEqual(Object.fromEntries(r.results.map((x: any) => [x.mandateId, x.verdict])), LABELS);
  assert.equal(seen.length, 16);
  assert.ok(seen.every((s) => s.path === '/openai/deployments/dep1/chat/completions?api-version=2024-10-21' && s.headers['api-key'] === 'k-azure'));
  assert.ok(seen.every((s) => s.body.temperature === 0 && s.body.messages[0].role === 'system'));
  assert.deepEqual(leaks(), []);
});

test('OpenAI-compatible (e.g. Ollama) wire format', async () => {
  const r = await runWith({ MODEL_PROVIDER: 'openai-compatible', OPENAI_BASE_URL: `${base}/v1`, OPENAI_MODEL: 'local-model', OPENAI_API_KEY: 'k-oai' });
  assert.deepEqual(Object.fromEntries(r.results.map((x: any) => [x.mandateId, x.verdict])), LABELS);
  assert.ok(seen.every((s) => s.path === '/v1/chat/completions' && s.headers.authorization === 'Bearer k-oai' && s.body.model === 'local-model'));
});

test('Anthropic Messages API wire format', async () => {
  const r = await runWith({ MODEL_PROVIDER: 'anthropic', ANTHROPIC_BASE_URL: base, ANTHROPIC_MODEL: 'some-model', ANTHROPIC_API_KEY: 'k-ant' });
  assert.deepEqual(Object.fromEntries(r.results.map((x: any) => [x.mandateId, x.verdict])), LABELS);
  assert.ok(seen.every((s) => s.path === '/v1/messages' && s.headers['x-api-key'] === 'k-ant' && s.headers['anthropic-version'] === '2023-06-01'));
  assert.ok(seen.every((s) => typeof s.body.system === 'string' && s.body.messages.length === 1 && s.body.messages[0].role === 'user'));
});

test('retries once on 503, no retry on 401, timeout falls back', async () => {
  const mk = (env: Record<string, string>) => createModel(loadConfig({ MODEL_PROVIDER: 'openai-compatible', OPENAI_MODEL: 'm', ...env }), quietLog)!;
  seen.length = 0; flaky = 0;
  const txt = await mk({ OPENAI_BASE_URL: `${base}/flaky` }).complete({ task: 'EXTRACT', system: 'You extract', user: JSON.stringify({ docId: 'X', text: 'hello' }) });
  assert.equal(seen.length, 2); assert.match(txt, /"docId":"X"/);
  seen.length = 0;
  await assert.rejects(mk({ OPENAI_BASE_URL: `${base}/unauth` }).complete({ task: 'JUDGE', system: 's', user: '{}' }), (e: ProviderError) => e.status === 401);
  assert.equal(seen.length, 1);
  const started = Date.now();
  await assert.rejects(mk({ OPENAI_BASE_URL: `${base}/hang`, MODEL_TIMEOUT_MS: '1000' }).complete({ task: 'JUDGE', system: 's', user: '{}' }), ProviderError);
  assert.ok(Date.now() - started < 5000);
  const r = await runWith({ MODEL_PROVIDER: 'openai-compatible', OPENAI_BASE_URL: `${base}/unauth`, OPENAI_MODEL: 'm' });
  assert.ok(r.results.every((x: any) => x.source === 'RULES_ONLY'));                    // provider down -> rules only, no 500
});
