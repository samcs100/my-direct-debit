import type { DocFacts, ModelVerdict, DocType, FactKind, Fact } from './types.ts';

export type Parsed<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const DOC_TYPES: DocType[] = ['CANCELLATION_CONFIRMATION', 'PRICE_CHANGE', 'ANNUAL_SETTLEMENT', 'WELCOME_OR_CONTRACT', 'REMITTANCE', 'OTHER'];
const FACT_KINDS: FactKind[] = ['END_DATE', 'EFFECTIVE_DATE', 'NEW_AMOUNT', 'OLD_AMOUNT', 'EXTRA_AMOUNT', 'INVOICE_REF', 'NO_FURTHER_COLLECTIONS'];
const VALUE_FORMAT: Record<FactKind, RegExp> = {
  END_DATE: /^\d{4}-\d{2}-\d{2}$/, EFFECTIVE_DATE: /^\d{4}-\d{2}-\d{2}$/,
  NEW_AMOUNT: /^\d{1,9}$/, OLD_AMOUNT: /^\d{1,9}$/, EXTRA_AMOUNT: /^\d{1,9}$/,
  INVOICE_REF: /^\[REF_\d+\]$/, NO_FURTHER_COLLECTIONS: /^true$/,
};

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const onlyKeys = (o: Record<string, unknown>, keys: string[], where: string, errors: string[]) => {
  for (const k of Object.keys(o)) if (!keys.includes(k)) errors.push(`${where}: unexpected key "${k}"`);
};

/** Parse model text that must be exactly one JSON object (a ```json fence is tolerated). */
export function parseJsonObject(text: string): Parsed<Record<string, unknown>> {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    const v = JSON.parse(t);
    return isObj(v) ? { ok: true, value: v } : { ok: false, errors: ['not a JSON object'] };
  } catch { return { ok: false, errors: ['invalid JSON'] }; }
}

export function validateDocFacts(o: Record<string, unknown>, expectedDocId: string): Parsed<DocFacts> {
  const e: string[] = [];
  onlyKeys(o, ['docId', 'docType', 'facts'], 'DocFacts', e);
  if (o.docId !== expectedDocId) e.push('docId does not match the document sent');
  if (!DOC_TYPES.includes(o.docType as DocType)) e.push('docType invalid');
  if (!Array.isArray(o.facts) || o.facts.length > 8) e.push('facts must be an array of at most 8');
  const facts: Fact[] = [];
  for (const [i, f] of (Array.isArray(o.facts) ? o.facts : []).entries()) {
    if (!isObj(f)) { e.push(`facts[${i}] not an object`); continue; }
    onlyKeys(f, ['kind', 'value', 'quote'], `facts[${i}]`, e);
    const kind = f.kind as FactKind;
    if (!FACT_KINDS.includes(kind)) { e.push(`facts[${i}].kind invalid`); continue; }
    if (typeof f.value !== 'string' || !VALUE_FORMAT[kind].test(f.value)) e.push(`facts[${i}].value has wrong format for ${kind}`);
    if (typeof f.quote !== 'string' || f.quote.length < 8 || f.quote.length > 300) e.push(`facts[${i}].quote must be 8-300 chars`);
    facts.push({ kind, value: String(f.value), quote: String(f.quote) });
  }
  return e.length ? { ok: false, errors: e } : { ok: true, value: { docId: expectedDocId, docType: o.docType as DocType, facts } };
}

const VERDICTS = ['EXPECTED', 'UNEXPECTED', 'NEEDS_REVIEW'];
const CONF = ['HIGH', 'MEDIUM', 'LOW'];
const ACTIONS = ['NONE', 'REVERSE_LATEST', 'PAUSE', 'STOP', 'CONTACT_CREDITOR', 'CONTACT_BANK'];

export function validateModelVerdict(o: Record<string, unknown>, docIds: string[]): Parsed<ModelVerdict> {
  const e: string[] = [];
  onlyKeys(o, ['verdict', 'confidence', 'explanation', 'evidence', 'suggestedAction'], 'Verdict', e);
  if (!VERDICTS.includes(o.verdict as string)) e.push('verdict invalid');
  if (!CONF.includes(o.confidence as string)) e.push('confidence invalid');
  if (!ACTIONS.includes(o.suggestedAction as string)) e.push('suggestedAction invalid');
  if (typeof o.explanation !== 'string' || !o.explanation.trim() || o.explanation.length > 400) e.push('explanation must be 1-400 chars');
  else if (/[<>{}]|https?:|www\./i.test(o.explanation)) e.push('explanation contains markup or a link');
  if (!Array.isArray(o.evidence) || o.evidence.length > 5) e.push('evidence must be an array of at most 5');
  const evidence: ModelVerdict['evidence'] = [];
  for (const [i, ev] of (Array.isArray(o.evidence) ? o.evidence : []).entries()) {
    if (!isObj(ev)) { e.push(`evidence[${i}] not an object`); continue; }
    onlyKeys(ev, ['docId', 'quote'], `evidence[${i}]`, e);
    if (!docIds.includes(ev.docId as string)) e.push(`evidence[${i}].docId unknown`);
    if (typeof ev.quote !== 'string' || ev.quote.length < 8 || ev.quote.length > 300) e.push(`evidence[${i}].quote must be 8-300 chars`);
    evidence.push({ docId: String(ev.docId), quote: String(ev.quote) });
  }
  return e.length ? { ok: false, errors: e } : {
    ok: true,
    value: { verdict: o.verdict as ModelVerdict['verdict'], confidence: o.confidence as ModelVerdict['confidence'], explanation: String(o.explanation).trim(), evidence, suggestedAction: o.suggestedAction as ModelVerdict['suggestedAction'] },
  };
}
