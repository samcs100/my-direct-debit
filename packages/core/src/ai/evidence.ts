import type { Fact, DocFacts } from './types.ts';

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const pad = (n: number) => String(n).padStart(2, '0');

const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  januari: 1, februari: 2, maart: 3, mei: 5, juni: 6, juli: 7, augustus: 8, oktober: 10,
};

/** Every date written in a piece of text, as YYYY-MM-DD. Formats: "31 October 2026", "31 oktober 2026", "31-03-2026", "31/03/2026", "2026-03-31". */
export function datesIn(text: string): Set<string> {
  const out = new Set<string>();
  const t = text.toLowerCase();
  for (const m of t.matchAll(/\b(\d{1,2})\s+([a-z]+)\s+(\d{4})\b/g)) {
    const mo = MONTHS[m[2]];
    if (mo) out.add(`${m[3]}-${pad(mo)}-${pad(Number(m[1]))}`);
  }
  for (const m of t.matchAll(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/g)) out.add(`${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`);
  for (const m of t.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) out.add(`${m[1]}-${m[2]}-${m[3]}`);
  return out;
}

/** Every euro amount in a text, as integer cents strings. Formats: "€ 96,50", "€96,50", "EUR 1.050,00". */
export function amountsIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/(?:€|EUR)\s?(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})\b/g)) {
    out.add(String(Number(m[1].replace(/\./g, '')) * 100 + Number(m[2])));
  }
  return out;
}

export const quoteFound = (quote: string, docText: string): boolean =>
  norm(quote).length >= 8 && norm(docText).includes(norm(quote));

/** Is the fact's value actually stated in its own quote? */
export function valueGrounded(f: Fact): boolean {
  switch (f.kind) {
    case 'END_DATE': case 'EFFECTIVE_DATE': return datesIn(f.quote).has(f.value);
    case 'NEW_AMOUNT': case 'OLD_AMOUNT': case 'EXTRA_AMOUNT': return amountsIn(f.quote).has(f.value);
    case 'INVOICE_REF': return /^\[REF_\d+\]$/.test(f.value) && f.quote.includes(f.value);
    case 'NO_FURTHER_COLLECTIONS': return f.value === 'true';
  }
}

export interface FactCheck { verified: Fact[]; rejected: { fact: Fact; reason: 'QUOTE_NOT_IN_DOCUMENT' | 'VALUE_NOT_IN_QUOTE' }[]; }

/** Keep only facts whose quote is in the (pseudonymised) document AND whose value is stated in that quote. */
export function verifyFacts(df: DocFacts, pseudoDocText: string): FactCheck {
  const res: FactCheck = { verified: [], rejected: [] };
  for (const f of df.facts) {
    if (!quoteFound(f.quote, pseudoDocText)) res.rejected.push({ fact: f, reason: 'QUOTE_NOT_IN_DOCUMENT' });
    else if (!valueGrounded(f)) res.rejected.push({ fact: f, reason: 'VALUE_NOT_IN_QUOTE' });
    else res.verified.push(f);
  }
  return res;
}
