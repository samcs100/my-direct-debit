import type { Mandate, ISODate } from '../core/types.ts';
import { addDays, diffDays, weekday } from '../core/dates.ts';
import { nextExpected, usualAmountCents } from '../core/predict.ts';
import { effectiveState, simulateDebit, type DebitOutcome } from '../core/actions.ts';
import { eur } from '../core/explain.ts';
import type { Investigation } from './investigate.ts';

/**
 * UPI AutoPay-style pre-debit notice: N days before the expected debit, tell the customer the amount
 * and let them skip that one debit. In the PoC the date and amount are PREDICTED (history + letters the
 * AI has read). A real bank could mark a notice CONFIRMED once the creditor's collection arrives.
 */
export interface PreDebitNotice {
  mandateId: string;
  expectedDate: ISODate;
  notifyFrom: ISODate;
  daysUntil: number;
  amountCents: number;
  amountBasis: 'HISTORY' | 'LETTER';
  status: 'PREDICTED';
  advice: 'NONE' | 'SKIP_RECOMMENDED' | 'REVIEW';
  adviceReason?: 'AGREEMENT_ENDED' | 'UNVERIFIED_CREDITOR';
  evidence?: { docId: string; quote: string };
  skipped: boolean;
  options: ('ALLOW' | 'SKIP_THIS_DEBIT' | 'UNDO_SKIP' | 'PAUSE' | 'STOP')[];
}

export type SkipBook = ReadonlySet<string>;          // keys "MNDT-0001|2026-12-01"
const key = (mandateId: string, date: ISODate) => `${mandateId}|${date}`;

export function buildNotices(
  mandates: Mandate[], invs: Investigation[], skips: SkipBook,
  today: ISODate, holidays: ReadonlySet<ISODate>, leadDays = 2,
): PreDebitNotice[] {
  const out: PreDebitNotice[] = [];
  for (const m of mandates) {
    const expected = nextExpected(m, holidays);
    const days = diffDays(expected, today);
    if (days <= 0 || days > leadDays) continue;                          // only inside the window, never on the day itself
    const st = effectiveState(m.state, expected);
    if (st.status === 'STOPPED' || st.status === 'PAUSED') continue;      // will be refused anyway
    const inv = invs.find((i) => i.mandateId === m.id && i.triggered);
    const facts = inv?.docFacts ?? [];

    // Amount: a verified price change that is in force on the expected date wins over history.
    let amountCents = usualAmountCents(m);
    let amountBasis: PreDebitNotice['amountBasis'] = 'HISTORY';
    let evidence: PreDebitNotice['evidence'];
    for (const df of facts.filter((d) => d.docType === 'PRICE_CHANGE')) {
      const eff = df.facts.find((f) => f.kind === 'EFFECTIVE_DATE');
      const amt = df.facts.find((f) => f.kind === 'NEW_AMOUNT');
      if (eff && amt && diffDays(expected, eff.value) >= 0) {
        amountCents = Number(amt.value); amountBasis = 'LETTER'; evidence = { docId: df.docId, quote: amt.quote };
      }
    }

    // Advice that applies to the UPCOMING debit (a past problem such as a duplicate does not count).
    let advice: PreDebitNotice['advice'] = 'NONE';
    let adviceReason: PreDebitNotice['adviceReason'];
    for (const df of facts.filter((d) => d.docType === 'CANCELLATION_CONFIRMATION')) {
      const end = df.facts.find((f) => f.kind === 'END_DATE');
      if (end && diffDays(expected, end.value) > 0) {
        advice = 'SKIP_RECOMMENDED'; adviceReason = 'AGREEMENT_ENDED'; evidence = { docId: df.docId, quote: end.quote };
      }
    }
    if (advice === 'NONE' && inv && (inv.suspicious.length || inv.checks.some((c) => c.code === 'NEW_CREDITOR_NO_CONTRACT'))) {
      advice = 'REVIEW'; adviceReason = 'UNVERIFIED_CREDITOR';
    }

    const skipped = skips.has(key(m.id, expected));
    out.push({
      mandateId: m.id, expectedDate: expected, notifyFrom: addDays(expected, -leadDays), daysUntil: days,
      amountCents, amountBasis, status: 'PREDICTED', advice, adviceReason, evidence, skipped,
      options: skipped ? ['UNDO_SKIP', 'PAUSE', 'STOP'] : ['ALLOW', 'SKIP_THIS_DEBIT', 'PAUSE', 'STOP'],
    });
  }
  return out.sort((a, b) => diffDays(a.expectedDate, b.expectedDate));
}

export type SkipError = 'NO_OPEN_NOTICE' | 'TOO_LATE' | 'ALREADY_SKIPPED' | 'NOT_SKIPPED';

/** Skip exactly one upcoming debit. Only possible for a debit that has an open notice, and only before its date. */
export function skipDebit(book: SkipBook, notices: PreDebitNotice[], mandateId: string, date: ISODate, today: ISODate):
  { ok: true; book: SkipBook } | { ok: false; reason: SkipError } {
  const n = notices.find((x) => x.mandateId === mandateId && x.expectedDate === date);
  if (!n) return { ok: false, reason: 'NO_OPEN_NOTICE' };
  if (diffDays(date, today) <= 0) return { ok: false, reason: 'TOO_LATE' };
  if (book.has(key(mandateId, date))) return { ok: false, reason: 'ALREADY_SKIPPED' };
  return { ok: true, book: new Set([...book, key(mandateId, date)]) };
}

export function undoSkip(book: SkipBook, mandateId: string, date: ISODate, today: ISODate):
  { ok: true; book: SkipBook } | { ok: false; reason: SkipError } {
  if (!book.has(key(mandateId, date))) return { ok: false, reason: 'NOT_SKIPPED' };
  if (diffDays(date, today) <= 0) return { ok: false, reason: 'TOO_LATE' };
  const next = new Set(book); next.delete(key(mandateId, date));
  return { ok: true, book: next };
}

/** v1 simulation plus skipped debits. Moves no money. */
export function simulateWithSkips(m: Mandate, book: SkipBook, amountCents: number, onDate: ISODate): DebitOutcome | 'REFUSED_SKIPPED' {
  const base = simulateDebit(m.state, amountCents, onDate);
  if (base !== 'PAID') return base;
  return book.has(key(m.id, onDate)) ? 'REFUSED_SKIPPED' : 'PAID';
}

const EN_DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const NL_DAY = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
const EN_MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const NL_MON = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const fmt = (d: ISODate, lang: 'en' | 'nl') => {
  const [, m, day] = d.split('-').map(Number);
  return lang === 'nl' ? `${NL_DAY[weekday(d)]} ${day} ${NL_MON[m - 1]}` : `${EN_DAY[weekday(d)]} ${day} ${EN_MON[m - 1]}`;
};

/** Deterministic notice text (fast and reliable; the AI's contribution is the amount and the advice). */
export function noticeText(n: PreDebitNotice, creditorName: string, lang: 'en' | 'nl'): string {
  const when = n.daysUntil === 1 ? (lang === 'nl' ? 'morgen' : 'tomorrow') : (lang === 'nl' ? `over ${n.daysUntil} dagen` : `in ${n.daysUntil} days`);
  const lines = [lang === 'nl'
    ? `${creditorName} incasseert naar verwachting ${eur(n.amountCents)} op ${fmt(n.expectedDate, 'nl')} (${when}).`
    : `${creditorName} is expected to collect ${eur(n.amountCents)} on ${fmt(n.expectedDate, 'en')} (${when}).`];
  if (n.amountBasis === 'LETTER') lines.push(lang === 'nl' ? 'Nieuw bedrag volgens hun brief.' : 'New amount, based on their letter.');
  if (n.adviceReason === 'AGREEMENT_ENDED') lines.push(lang === 'nl'
    ? 'Volgens hun bevestiging is je overeenkomst beëindigd. Wij raden aan deze incasso over te slaan.'
    : 'Their confirmation says your agreement has ended. We recommend skipping this debit.');
  if (n.adviceReason === 'UNVERIFIED_CREDITOR') lines.push(lang === 'nl'
    ? 'We konden dit bedrijf niet controleren. Kijk het na voordat er wordt geïncasseerd.'
    : 'We could not verify this company. Please check before it collects.');
  if (n.skipped) lines.push(lang === 'nl' ? 'Je hebt deze incasso overgeslagen.' : 'You have skipped this debit.');
  return lines.join(' ');
}
