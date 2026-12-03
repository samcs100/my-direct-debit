/**
 * Consistent pseudonymisation: the same real value always gets the same token, so the model can still
 * compare things ("both payments carry [REF_3]") without ever seeing the value itself.
 */
export type EntityKind = 'CREDITOR' | 'PERSON' | 'ADDRESS' | 'EMAIL' | 'IBAN' | 'PHONE' | 'POSTCODE' | 'REF';
export interface KnownEntity { kind: 'CREDITOR' | 'PERSON' | 'ADDRESS'; aliases: string[]; }

const TOKEN_RE = /\[(CREDITOR|PERSON|ADDRESS|EMAIL|IBAN|PHONE|POSTCODE|REF)_(\d+)\]/g;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Order matters. PRE runs before known names (so "sanne.devries@..." is one e-mail token), POST after.
const PRE: [EntityKind, RegExp][] = [
  ['EMAIL', /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g],
  ['IBAN', /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g],
  ['PHONE', /(?:\+31\s?|\b0)6(?:[\s-]?\d){8}\b/g],
];
const POST: [EntityKind, RegExp][] = [
  ['REF', /\b[A-Z]{2,5}-\d[\dA-Z-]*\b/g],        // FN-55812, INV-2026-11-0042
  ['REF', /\b\d{5,}\b/g],                         // bare numbers of 5+ digits (contract / customer numbers)
  ['POSTCODE', /\b\d{4}\s?[A-Z]{2}\b/g],          // Dutch postcode, after refs so it cannot eat part of one
];

export class Pseudonymizer {
  private toToken = new Map<string, string>();   // key `${kind}:${normalised value}`
  private toValue = new Map<string, string>();
  private counters = new Map<EntityKind, number>();
  private known: { kind: KnownEntity['kind']; re: RegExp; canonical: string }[] = [];

  constructor(entities: KnownEntity[]) {
    for (const e of entities) {
      const canonical = e.aliases[0];
      // longest alias first so "FitNova Sportclub" wins over "FitNova"
      for (const a of [...e.aliases].sort((x, y) => y.length - x.length)) {
        this.known.push({ kind: e.kind, re: new RegExp(`\\b${escapeRe(a)}\\b`, 'gi'), canonical });
      }
    }
    this.known.sort((a, b) => b.re.source.length - a.re.source.length);
  }

  private tokenFor(kind: EntityKind, value: string, display = value): string {
    const key = `${kind}:${value.replace(/\s+/g, '').toLowerCase()}`;
    let t = this.toToken.get(key);
    if (!t) {
      const n = (this.counters.get(kind) ?? 0) + 1;
      this.counters.set(kind, n);
      t = `[${kind}_${n}]`;
      this.toToken.set(key, t);
      this.toValue.set(t, display);
    }
    return t;
  }

  encode(text: string): string {
    const apply = (t: string, list: [EntityKind, RegExp][]) =>
      list.reduce((acc, [kind, re]) => acc.replace(re, (m) => this.tokenFor(kind, m)), t);
    let out = apply(text, PRE);
    for (const k of this.known) out = out.replace(k.re, () => this.tokenFor(k.kind, k.canonical));
    return apply(out, POST);
  }

  /** Replace tokens with real values. Unknown or disallowed tokens make the result invalid. */
  decode(text: string, allowed: EntityKind[] = ['CREDITOR', 'PERSON', 'ADDRESS', 'POSTCODE', 'REF']):
    { ok: boolean; text: string; problems: string[] } {
    const problems: string[] = [];
    const out = text.replace(TOKEN_RE, (tok, kind: EntityKind) => {
      const v = this.toValue.get(tok);
      if (!v) { problems.push(`UNKNOWN_TOKEN:${tok}`); return tok; }
      if (!allowed.includes(kind)) { problems.push(`DISALLOWED_TOKEN:${tok}`); return tok; }
      return v;
    });
    return { ok: problems.length === 0, text: out, problems };
  }
}

export const containsToken = (s: string) => new RegExp(TOKEN_RE.source).test(s);
