import type { Pseudonymizer } from './pseudo.ts';
import { containsToken } from './pseudo.ts';
import { parseJsonObject } from './schema.ts';

export interface Draft { subject: string; body: string; }
const STRIP_TOKENS = /\[(CREDITOR|PERSON|ADDRESS|EMAIL|IBAN|PHONE|POSTCODE|REF)_\d+\]/g;
const numbers = (s: string) => s.replace(STRIP_TOKENS, ' ').match(/\d+(?:[.,]\d+)*/g) ?? [];

/**
 * Validate a model-written letter and only then turn tokens back into real values (locally).
 * allowedSource = every text the draft may draw numbers from (verified quotes, amounts, dates).
 */
export function finaliseDraft(raw: string, allowedSource: string[], pseudo: Pseudonymizer):
  { ok: true; draft: Draft } | { ok: false; problems: string[] } {
  const p = parseJsonObject(raw);
  if (!p.ok) return { ok: false, problems: p.errors };
  const o = p.value;
  const problems: string[] = [];
  if (Object.keys(o).some((k) => k !== 'subject' && k !== 'body')) problems.push('UNEXPECTED_KEYS');
  if (typeof o.subject !== 'string' || !o.subject.trim() || o.subject.length > 120) problems.push('SUBJECT_LENGTH');
  if (typeof o.body !== 'string' || !o.body.trim() || o.body.length > 1500) problems.push('BODY_LENGTH');
  if (problems.length) return { ok: false, problems };
  const subject = String(o.subject), body = String(o.body);
  if (/[<>{}]|https?:|www\./i.test(subject + body)) problems.push('MARKUP_OR_LINK');
  const allowed = new Set(allowedSource.flatMap(numbers));
  for (const n of numbers(subject + ' ' + body)) if (!allowed.has(n)) problems.push(`UNKNOWN_NUMBER:${n}`);
  const s = pseudo.decode(subject), b = pseudo.decode(body);   // default allow-list: no IBAN / EMAIL / PHONE
  problems.push(...s.problems, ...b.problems);
  if (problems.length) return { ok: false, problems };
  if (containsToken(s.text + b.text)) return { ok: false, problems: ['TOKEN_LEFT'] };
  return { ok: true, draft: { subject: s.text, body: b.text } };
}

import type { Mandate } from '../core/types.ts';
import { eur } from '../core/explain.ts';
import type { Investigation } from './investigate.ts';

const EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const NL = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const words = (iso: string, names: string[]) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${names[m - 1]} ${y}`; };

export type DraftKind = 'LETTER_TO_CREDITOR' | 'NOTE_FOR_REVERSAL';

/** What the model gets for a draft: tokens, verified facts and the verdict - no names. */
export function draftPayload(inv: Investigation, m: Mandate, customerToken: string, kind: DraftKind, lang: 'en' | 'nl') {
  const latest = m.history[m.history.length - 1];
  return {
    kind, language: lang, creditor: inv.agreementToken, customer: customerToken,
    latestDebit: { date: words(latest.date, lang === 'nl' ? NL : EN), amount: eur(latest.amountCents) },
    verdict: inv.final.verdict, explanation: inv.final.explanation,
    facts: inv.docFacts.flatMap((df) => df.facts.map((f) => ({ kind: f.kind, quote: f.quote }))),
  };
}

/** Everything a draft may take numbers from. */
export function draftAllowedSource(inv: Investigation, m: Mandate): string[] {
  const latest = m.history[m.history.length - 1];
  return [
    ...inv.docFacts.flatMap((df) => df.facts.map((f) => f.quote)),
    eur(latest.amountCents), words(latest.date, EN), words(latest.date, NL), latest.date,
  ];
}
