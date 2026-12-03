/**
 * Guards for a public repository with synthetic data:
 *  1. fixtures use fake IBANs (bank code TEST) and fake creditor ids;
 *  2. documents contain no IBAN with a real-looking bank code;
 *  3. no file names a real bank, employer or internal project (patterns are base64 so this file does not contain them).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { MANDATES, DOCS } from '@mdd/core';

const problems: string[] = [];
for (const m of MANDATES) {
  if (!m.maskedIban.includes('TEST')) problems.push(`${m.id}: IBAN is not a TEST IBAN`);
  if (!m.creditorId.startsWith('FAKE-CID-')) problems.push(`${m.id}: creditor id is not fake`);
}
for (const d of DOCS) {
  for (const iban of d.text.match(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g) ?? []) {
    if (iban.replace(/\s/g, '').slice(4, 8) !== 'TEST') problems.push(`${d.id}: IBAN with a non-TEST bank code`);
  }
}

const FORBIDDEN = ["YWJuW1xzXy1dP2Ftcm8=", "XGJ0Y3NcYg==", "dGF0YSBjb25zdWx0YW5jeQ==", "XGJkZHNzXGI=", "ZW1lcmFsZCAoZGVzaWdufDF8Mik=", "a25pZ2h0cyB0ZWFt"].map((b) => new RegExp(Buffer.from(b, 'base64').toString(), 'i'));
const SKIP = new Set(['node_modules', 'dist', '.git', 'test-results', 'playwright-report', 'coverage']);
const root = new URL('..', import.meta.url).pathname;
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  if (SKIP.has(n)) return [];
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
for (const f of walk(root)) {
  if (!/\.(ts|tsx|js|mjs|json|md|ya?ml|html|css|txt|example)$|Dockerfile|LICENSE|\.gitignore$/.test(f)) continue;
  const text = readFileSync(f, 'utf8');
  for (const re of FORBIDDEN) if (re.test(text)) problems.push(`${relative(root, f)}: contains a forbidden name (${re.source.length} chars)`);
}

if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`synthetic-data and naming checks passed (${MANDATES.length} agreements, ${DOCS.length} documents)`);
