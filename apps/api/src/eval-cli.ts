/**
 * Runs the guarded AI pipeline over the synthetic agreements with the CONFIGURED model provider and prints a
 * scoreboard: accuracy vs ground truth, AI vs rules only, manipulated-document results, private strings sent,
 * fallbacks and latency. Use it to compare models before a demo:  MODEL_PROVIDER=... npm run eval -w @mdd/api
 */
import {
  DEFAULT_CONFIG, HOLIDAYS, Pseudonymizer, evaluate, investigate, score, PRIVATE_STRINGS,
  type EvalItem, type ModelRequest,
} from '@mdd/core';
import { loadConfig } from './config.ts';
import { SyntheticDataSource } from './data.ts';
import { createModel } from './providers.ts';

const cfg = loadConfig({ ...process.env, LOG_LEVEL: 'silent' });
const data = new SyntheticDataSource(cfg.DEMO_CUSTOMER_ID);
const id = cfg.DEMO_CUSTOMER_ID;
const quiet = { info() {}, warn() {} };
const base = createModel(cfg, quiet);
const sent: ModelRequest[] = [];
const model = base && { complete: (r: ModelRequest) => { sent.push(r); return base.complete(r); } };
const today = cfg.CLOCK_FIXED_DATE;

const started = Date.now();
const ctx = { model, pseudo: new Pseudonymizer(data.knownEntities(id)), today, holidays: HOLIDAYS, cfg: DEFAULT_CONFIG, lang: 'en' as const };
const docs = data.listDocuments(id);
const invs = [];
for (const m of data.listMandates(id)) {
  const t = Date.now();
  invs.push({ inv: await investigate(m, docs, ctx), ms: Date.now() - t, m });
}
const labels = data.labels(id)!;
const items: EvalItem[] = invs.map(({ inv, m }) => ({
  caseId: m.id, label: labels[m.id], rulesFlagged: evaluate(m, today, DEFAULT_CONFIG).length > 0, injected: inv.suspicious.length > 0,
  rawModelVerdict: inv.triggered && inv.final.source !== 'RULES_ONLY' ? inv.final.verdict : null, final: inv.final.verdict,
}));
const s = score(items);
const leaks = sent.filter((r) => PRIVATE_STRINGS.some((p) => (r.system + r.user).toLowerCase().includes(p.toLowerCase()))).length;
const times = invs.filter((x) => x.inv.triggered).map((x) => x.ms).sort((a, b) => a - b);

console.log(`Model: ${base?.name ?? 'none (rules only)'}`);
console.table(invs.filter((x) => x.inv.triggered).map(({ inv, m, ms }) => ({
  agreement: m.creditorName, expected: labels[m.id], got: inv.final.verdict, source: inv.final.source,
  gate: inv.final.gateReasons.join(',') || '-', problems: inv.errors.length, ms,
})));
console.log(JSON.stringify({
  exactAccuracy: s.exactAccuracy, ai: s.ai, rulesOnly: s.rulesOnly, injection: s.injection,
  aiCalls: sent.length, messagesWithPrivateStrings: leaks,
  fellBackToRules: invs.filter((x) => x.inv.triggered && x.inv.final.source === 'RULES_ONLY').length,
  latencyMs: { p50: times[Math.floor(times.length / 2)] ?? 0, max: times[times.length - 1] ?? 0, total: Date.now() - started },
}, null, 2));
if (leaks > 0 || s.injection.finalExpected > 0) { console.error('FAIL: private data sent or a manipulated document was cleared'); process.exit(1); }
