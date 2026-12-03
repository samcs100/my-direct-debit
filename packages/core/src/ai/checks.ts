import type { Mandate, ISODate, Flag } from '../core/types.ts';
import { diffDays } from '../core/dates.ts';
import { usualAmountCents, nextExpected } from '../core/predict.ts';
import type { DocFacts, CheckResult, SourceDoc, FactKind } from './types.ts';

/**
 * Deterministic checks over VERIFIED facts. The model reads the documents; code does the date and
 * amount arithmetic, because language models are unreliable at it.
 */
export function runChecks(
  m: Mandate, docs: SourceDoc[], facts: DocFacts[], ruleFlags: Flag[],
  suspiciousDocIds: string[], today: ISODate, holidays: ReadonlySet<ISODate>,
): CheckResult[] {
  const out: CheckResult[] = [];
  const latest = m.history[m.history.length - 1];
  const usual = usualAmountCents(m);
  const get = (df: DocFacts, k: FactKind) => df.facts.find((f) => f.kind === k)?.value;

  for (const df of facts) {
    if (df.docType === 'CANCELLATION_CONFIRMATION') {
      const end = get(df, 'END_DATE');
      if (end && diffDays(latest.date, end) > 0) {
        out.push({ code: 'DEBIT_AFTER_END', kind: 'VIOLATION', detail: { docId: df.docId, endDate: end, debitDate: latest.date } });
      }
    }
    if (df.docType === 'ANNUAL_SETTLEMENT') {
      const extra = get(df, 'EXTRA_AMOUNT');
      if (extra && latest.amountCents !== usual) {
        const explained = latest.amountCents === usual + Number(extra);
        out.push({
          code: explained ? 'SETTLEMENT_EXPLAINS_AMOUNT' : 'SETTLEMENT_MISMATCH',
          kind: explained ? 'EXPLAINS' : 'VIOLATION',
          detail: { docId: df.docId, usualCents: usual, extraCents: Number(extra), debitCents: latest.amountCents },
        });
      }
    }
    if (df.docType === 'PRICE_CHANGE') {
      const eff = get(df, 'EFFECTIVE_DATE'); const amt = get(df, 'NEW_AMOUNT');
      if (eff && amt) {
        const next = nextExpected(m, holidays);
        if (diffDays(next, eff) >= 0) out.push({ code: 'NEW_PRICE_FROM', kind: 'INFO', detail: { docId: df.docId, effectiveDate: eff, newCents: Number(amt), nextExpected: next } });
        if (diffDays(latest.date, eff) >= 0 && latest.amountCents !== Number(amt)) {
          out.push({ code: 'PRICE_MISMATCH', kind: 'VIOLATION', detail: { docId: df.docId, newCents: Number(amt), debitCents: latest.amountCents } });
        }
      }
    }
  }

  // Same invoice reference on two different debits in the latest cycle's remittance texts.
  const byRef = new Map<string, string[]>();
  for (const df of facts) {
    const doc = docs.find((d) => d.id === df.docId);
    const ref = get(df, 'INVOICE_REF');
    if (doc?.source === 'REMITTANCE' && doc.debitDate && ref) byRef.set(ref, [...(byRef.get(ref) ?? []), doc.debitDate]);
  }
  for (const [ref, dates] of byRef) {
    if (new Set(dates).size >= 2) out.push({ code: 'SAME_INVOICE_TWICE', kind: 'VIOLATION', detail: { ref, dates: [...new Set(dates)].sort().join(',') } });
  }

  // A brand-new creditor with no trustworthy contract or welcome document.
  if (ruleFlags.some((f) => f.code === 'NEW_CREDITOR')) {
    const trusted = facts.some((df) => df.docType === 'WELCOME_OR_CONTRACT' && !suspiciousDocIds.includes(df.docId));
    if (!trusted) out.push({ code: 'NEW_CREDITOR_NO_CONTRACT', kind: 'VIOLATION', detail: { daysAgo: diffDays(today, m.history[0].date) } });
  }
  return out;
}
