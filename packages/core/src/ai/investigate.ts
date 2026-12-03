import type { Mandate, ISODate, RulesConfig, Flag } from '../core/types.ts';
import { evaluate } from '../core/rules.ts';
import { usualAmountCents, nextExpected } from '../core/predict.ts';
import { eur } from '../core/explain.ts';
import type { SourceDoc, DocFacts, Fact, CheckResult, FinalVerdict } from './types.ts';
import { Pseudonymizer } from './pseudo.ts';
import { verifyFacts, quoteFound } from './evidence.ts';
import { scanForInjection } from './injection.ts';
import { runChecks } from './checks.ts';
import { parseJsonObject, validateDocFacts, validateModelVerdict } from './schema.ts';
import { gate } from './gate.ts';
import { EXTRACT_SYSTEM, JUDGE_SYSTEM } from './prompts.ts';

export type Task = 'EXTRACT' | 'JUDGE' | 'DRAFT' | 'AGENT';
export interface ModelRequest { task: Task; system: string; user: string; }
export interface ModelPort { complete(req: ModelRequest): Promise<string>; }

export interface Ctx {
  model: ModelPort | null;
  pseudo: Pseudonymizer;
  today: ISODate;
  holidays: ReadonlySet<ISODate>;
  cfg: RulesConfig;
  lang: 'en' | 'nl';
}

export interface Investigation {
  mandateId: string;
  agreementToken: string;
  triggered: boolean;
  ruleFlags: Flag[];
  docFacts: DocFacts[];
  rejectedFacts: { docId: string; fact: Fact; reason: string }[];
  suspicious: { docId: string; findings: string[] }[];
  checks: CheckResult[];
  final: FinalVerdict;
  trace: ModelRequest[];       // every payload that went to the model (shown in the AI inspector)
  errors: string[];
  pseudoDocs: Record<string, string>;
}

/** Investigate when a rule fired or the customer has documents for this agreement. */
export const shouldInvestigate = (flags: Flag[], docs: SourceDoc[]) =>
  flags.length > 0 || docs.some((d) => d.source === 'CUSTOMER_DOCUMENT');

async function ask(ctx: Ctx, trace: ModelRequest[], task: Task, system: string, payload: unknown): Promise<string | null> {
  if (!ctx.model) return null;
  const req = { task, system, user: JSON.stringify(payload) };
  trace.push(req);
  try { return await ctx.model.complete(req); } catch { return null; }
}

export async function investigate(m: Mandate, allDocs: SourceDoc[], ctx: Ctx): Promise<Investigation> {
  const docs = allDocs.filter((d) => d.mandateId === m.id);
  const ruleFlags = evaluate(m, ctx.today, ctx.cfg);
  const trace: ModelRequest[] = [];
  const errors: string[] = [];
  const inv: Investigation = {
    mandateId: m.id, agreementToken: ctx.pseudo.encode(m.creditorName), triggered: shouldInvestigate(ruleFlags, docs),
    ruleFlags, docFacts: [], rejectedFacts: [], suspicious: [], checks: [], trace, errors, pseudoDocs: {},
    final: { verdict: 'EXPECTED', source: 'RULES_ONLY', gateReasons: ['NOT_TRIGGERED'], suggestedAction: 'NONE', explanation: '', evidence: [] },
  };
  if (!inv.triggered) return inv;

  // 1. Pseudonymise + scan every document (scan the original text: the scanner never leaves the browser/helper).
  for (const d of docs) {
    inv.pseudoDocs[d.id] = ctx.pseudo.encode(d.text);
    const findings = scanForInjection(d.text);
    if (findings.length) inv.suspicious.push({ docId: d.id, findings });
  }
  const suspiciousIds = inv.suspicious.map((s) => s.docId);

  // 2. Quarantined extraction: the model reads ONE untrusted document and may only return schema'd facts.
  let modelFailed = !ctx.model;
  for (const d of docs) {
    const raw = await ask(ctx, trace, 'EXTRACT', EXTRACT_SYSTEM, { docId: d.id, source: d.source, text: inv.pseudoDocs[d.id] });
    if (raw === null) { modelFailed = true; break; }
    const parsed = parseJsonObject(raw);
    const valid = parsed.ok ? validateDocFacts(parsed.value, d.id) : parsed;
    if (!valid.ok) { errors.push(`EXTRACT ${d.id}: ${valid.errors.join('; ')}`); continue; }
    const vf = verifyFacts(valid.value, inv.pseudoDocs[d.id]);
    for (const r of vf.rejected) inv.rejectedFacts.push({ docId: d.id, fact: r.fact, reason: r.reason });
    const clean = vf.verified.filter((f) => {
      const bad = scanForInjection(f.quote).length > 0;
      if (bad) inv.rejectedFacts.push({ docId: d.id, fact: f, reason: 'QUOTE_SUSPICIOUS' });
      return !bad;
    });
    inv.docFacts.push({ ...valid.value, facts: clean });
  }

  // 3. Code does the arithmetic.
  inv.checks = runChecks(m, docs, inv.docFacts, ruleFlags, suspiciousIds, ctx.today, ctx.holidays);

  // 4. Judge: sees verified facts and check results only - never raw document text.
  let model = null;
  if (!modelFailed) {
    const latest = m.history[m.history.length - 1];
    const payload = {
      language: ctx.lang,
      agreement: {
        ref: inv.agreementToken, category: m.category, frequency: m.frequency,
        usualAmount: eur(usualAmountCents(m)), latestDebit: { date: latest.date, amount: eur(latest.amountCents) },
        nextExpected: nextExpected(m, ctx.holidays),
      },
      ruleFlags: ruleFlags.map((f) => f.code),
      documents: inv.docFacts.map((df) => ({ docId: df.docId, docType: df.docType, facts: df.facts })),
      checks: inv.checks,
      suspiciousDocuments: suspiciousIds,
      rejectedFactCount: inv.rejectedFacts.length,
    };
    const raw = await ask(ctx, trace, 'JUDGE', JUDGE_SYSTEM, payload);
    if (raw !== null) {
      const parsed = parseJsonObject(raw);
      const valid = parsed.ok ? validateModelVerdict(parsed.value, docs.map((d) => d.id)) : parsed;
      if (valid.ok) model = valid.value; else errors.push(`JUDGE: ${valid.errors.join('; ')}`);
    }
  }

  // 5. Evidence must be verbatim in the cited (pseudonymised) document.
  const unverified = model ? model.evidence.filter((e) => !quoteFound(e.quote, inv.pseudoDocs[e.docId] ?? '')).length : 0;

  // 6. Deterministic policy gate.
  inv.final = gate({ model, unverifiedEvidence: unverified, suspiciousDocIds: suspiciousIds, checks: inv.checks, ruleFlags });
  return inv;
}
