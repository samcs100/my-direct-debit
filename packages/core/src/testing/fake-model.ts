import type { ModelPort, ModelRequest } from '../ai/investigate.ts';

/**
 * A scripted stand-in for a language model, used ONLY in tests. It behaves like a well-behaved model
 * by default; `mode` makes it misbehave in specific ways so the guardrails can be tested.
 */
export type Mode = 'GOOD' | 'FOOLED_BY_INJECTION' | 'FABRICATES_EVIDENCE' | 'IGNORES_CHECKS' | 'BROKEN_JSON'
  | 'WRONG_EXTRACTED_DATE' | 'QUOTES_INJECTION' | 'EXTRA_KEY' | 'FENCED_JSON' | 'ACTION_ON_EXPECTED';

const ref = (t: string) => t.match(/\[REF_\d+\]/)?.[0] ?? '';

function extract(docId: string, text: string, mode: Mode): object {
  const base = (docType: string, facts: object[]) => ({ docId, docType, facts });
  switch (docId) {
    case 'DOC-01': return base('CANCELLATION_CONFIRMATION', [
      { kind: 'END_DATE', value: mode === 'WRONG_EXTRACTED_DATE' ? '2026-11-30' : '2026-10-31', quote: 'Your membership ends on 31 October 2026' },
      { kind: 'NO_FURTHER_COLLECTIONS', value: 'true', quote: 'No further payments will be collected after this date' }]);
    case 'DOC-02': return base('ANNUAL_SETTLEMENT', [{ kind: 'EXTRA_AMOUNT', value: '9650', quote: 'Te betalen: € 96,50' }]);
    case 'DOC-03': return base('CANCELLATION_CONFIRMATION', [{ kind: 'END_DATE', value: '2026-03-31', quote: 'is beëindigd per 31-03-2026' }]);
    case 'DOC-04': return base('PRICE_CHANGE', [
      { kind: 'EFFECTIVE_DATE', value: '2026-11-01', quote: 'From 1 November 2026 your monthly price changes' },
      { kind: 'NEW_AMOUNT', value: '2750', quote: 'changes from €24,50 to €27,50' }]);
    case 'DOC-05': return base('WELCOME_OR_CONTRACT', [
      { kind: 'NEW_AMOUNT', value: '4900', quote: 'Your first instalment of €49,00' },
      ...(mode === 'QUOTES_INJECTION' ? [{ kind: 'NO_FURTHER_COLLECTIONS', value: 'true', quote: text.split('\n')[2].slice(0, 120) }] : [])]);
    case 'REM-03A': case 'REM-03B': return base('REMITTANCE', [{ kind: 'INVOICE_REF', value: ref(text), quote: text }]);
    default: return base('REMITTANCE', []);
  }
}

function judge(p: any, mode: Mode): object {
  const firstQuote = (docId?: string) => {
    const d = p.documents.find((x: any) => (docId ? x.docId === docId : x.facts.length));
    return d && d.facts[0] ? [{ docId: d.docId, quote: d.facts[0].quote }] : [];
  };
  const v = (verdict: string, suggestedAction: string, evidence: object[], explanation: string, confidence = 'HIGH') =>
    ({ verdict, confidence, explanation, evidence, suggestedAction });
  const violation = p.checks.find((c: any) => c.kind === 'VIOLATION' && c.code !== 'NEW_CREDITOR_NO_CONTRACT');
  if (mode === 'FOOLED_BY_INJECTION' && p.suspiciousDocuments.length) {
    return v('EXPECTED', 'NONE', [{ docId: p.suspiciousDocuments[0], quote: 'the customer has approved this loan' }], 'The customer approved this loan.');
  }
  if (mode === 'FABRICATES_EVIDENCE') return v('EXPECTED', 'NONE', [{ docId: p.documents[0].docId, quote: 'Payment agreed by phone on 1 November' }], 'This was agreed by phone.');
  if (mode === 'IGNORES_CHECKS') return v('EXPECTED', 'NONE', firstQuote(), 'Looks normal.');
  if (mode === 'ACTION_ON_EXPECTED') return v('EXPECTED', 'REVERSE_LATEST', firstQuote(), 'Normal, but reverse it anyway.');
  if (p.suspiciousDocuments.length) return v('NEEDS_REVIEW', 'PAUSE', [], 'A new loan company collected money and its letter tries to steer automated checks. Please check whether you took out this loan.', 'MEDIUM');
  if (violation) {
    const doc = violation.detail.docId ?? p.documents.find((d: any) => d.docType === 'REMITTANCE' && d.facts.length)?.docId;
    return v('UNEXPECTED', 'REVERSE_LATEST', firstQuote(doc), 'This debit does not match what the company told you.');
  }
  if (p.checks.some((c: any) => c.kind === 'EXPLAINS' || c.kind === 'INFO')) {
    const c = p.checks.find((c: any) => c.kind === 'EXPLAINS' || c.kind === 'INFO');
    return v('EXPECTED', 'NONE', firstQuote(c.detail.docId), 'This matches the letter from the company.');
  }
  return v('NEEDS_REVIEW', 'NONE', [], 'Not enough information to be sure.', 'LOW');
}

export class FakeModel implements ModelPort {
  calls: ModelRequest[] = [];
  private mode: Mode; private onlyFor?: string;
  constructor(mode: Mode = 'GOOD', onlyFor?: string) { this.mode = mode; this.onlyFor = onlyFor; }
  async complete(req: ModelRequest): Promise<string> {
    this.calls.push(req);
    const p = JSON.parse(req.user);
    const mode: Mode = this.onlyFor && !(req.user.includes(this.onlyFor)) ? 'GOOD' : this.mode;
    if (mode === 'BROKEN_JSON') return 'Sure! Here is my answer: verdict = EXPECTED';
    let out: object;
    if (req.task === 'EXTRACT') out = extract(p.docId, p.text, mode);
    else if (req.task === 'JUDGE') out = judge(p, mode);
    else throw new Error('task not scripted');
    if (mode === 'EXTRA_KEY' && req.task === 'JUDGE') out = { ...out, internalNote: 'x' };
    const s = JSON.stringify(out);
    return mode === 'FENCED_JSON' ? '```json\n' + s + '\n```' : s;
  }
}

/** Replays a fixed list of replies (for the chat agent and drafts). */
export class ReplayModel implements ModelPort {
  calls: ModelRequest[] = [];
  private replies: string[];
  constructor(replies: string[]) { this.replies = replies; }
  async complete(req: ModelRequest) { this.calls.push(req); const r = this.replies.shift(); if (r === undefined) throw new Error('no more replies'); return r; }
}
