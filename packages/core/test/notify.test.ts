import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG as CFG } from '../src/core/types.ts';
import { MANDATES, HOLIDAYS, DEMO_TODAY as TODAY } from '../src/core/fixtures.ts';
import { addDays } from '../src/core/dates.ts';
import { Pseudonymizer } from '../src/ai/pseudo.ts';
import { investigate, type Investigation } from '../src/ai/investigate.ts';
import { buildNotices, skipDebit, undoSkip, simulateWithSkips, noticeText, type SkipBook } from '../src/ai/notifications.ts';
import { makeTools, type Proposal } from '../src/ai/agent.ts';
import { DOCS, ENTITIES } from '../src/ai/data.ts';
import { FakeModel } from '../src/testing/fake-model.ts';

const pseudo = new Pseudonymizer(ENTITIES);
const invs: Investigation[] = [];
for (const m of MANDATES) invs.push(await investigate(m, DOCS, { model: new FakeModel(), pseudo, today: TODAY, holidays: HOLIDAYS, cfg: CFG, lang: 'en' }));
const EMPTY: SkipBook = new Set();
const id = (n: number) => `MNDT-${String(n).padStart(4, '0')}`;
const m = (n: number) => MANDATES.find((x) => x.id === id(n))!;

test('two days ahead: TelcoNext notice uses the new price the AI read in their letter', () => {
  const ns = buildNotices(MANDATES, invs, EMPTY, TODAY, HOLIDAYS);
  assert.equal(ns.length, 1);
  assert.deepEqual({ ...ns[0], options: undefined }, {
    mandateId: id(9), expectedDate: '2026-11-13', notifyFrom: '2026-11-11', daysUntil: 1, amountCents: 2750, amountBasis: 'LETTER',
    status: 'PREDICTED', advice: 'NONE', adviceReason: undefined, evidence: { docId: 'DOC-04', quote: 'changes from €24,50 to €27,50' },
    skipped: false, options: undefined });
  // Without the AI (no investigations) the same notice would show the old price.
  assert.equal(buildNotices(MANDATES, [], EMPTY, TODAY, HOLIDAYS)[0].amountCents, 2450);
});

test('walking the demo clock: each notice appears exactly 2 days ahead, with the right advice', () => {
  const first = new Map<string, { on: string; expected: string; advice: string; reason?: string }>();
  for (let d = TODAY; d <= '2026-12-15'; d = addDays(d, 1)) {
    for (const n of buildNotices(MANDATES, invs, EMPTY, d, HOLIDAYS)) {
      if (!first.has(n.mandateId)) first.set(n.mandateId, { on: d, expected: n.expectedDate, advice: n.advice, reason: n.adviceReason });
    }
  }
  const got = Object.fromEntries([...first].map(([k, v]) => [k, `${v.on}->${v.expected} ${v.advice}${v.reason ? ' ' + v.reason : ''}`]));
  assert.deepEqual(got, {
    [id(9)]: '2026-11-12->2026-11-13 NONE',          // already inside the window on the first demo day
    [id(5)]: '2026-11-14->2026-11-16 NONE',
    [id(12)]: '2026-11-14->2026-11-16 NONE',
    [id(11)]: '2026-11-16->2026-11-18 NONE',
    [id(10)]: '2026-11-23->2026-11-25 NONE',
    [id(1)]: '2026-11-29->2026-12-01 SKIP_RECOMMENDED AGREEMENT_ENDED',
    [id(4)]: '2026-11-29->2026-12-01 NONE',
    [id(6)]: '2026-11-29->2026-12-01 NONE',
    [id(3)]: '2026-12-01->2026-12-03 NONE',            // last month's duplicate does not make the next debit wrong
    [id(2)]: '2026-12-05->2026-12-07 NONE',
    [id(7)]: '2026-12-07->2026-12-09 REVIEW UNVERIFIED_CREDITOR',
    [id(8)]: '2026-12-12->2026-12-14 SKIP_RECOMMENDED AGREEMENT_ENDED',
  });
});

test('skip this debit: only that one debit is refused; undo works until the day before', () => {
  const day = '2026-11-29';
  const ns = buildNotices(MANDATES, invs, EMPTY, day, HOLIDAYS);
  const fit = ns.find((n) => n.mandateId === id(1))!;
  assert.deepEqual(fit.evidence, { docId: 'DOC-01', quote: 'Your membership ends on 31 October 2026' });
  const r = skipDebit(EMPTY, ns, id(1), '2026-12-01', day);
  assert.ok(r.ok);
  const book = (r as { book: SkipBook }).book;
  const after = buildNotices(MANDATES, invs, book, day, HOLIDAYS).find((n) => n.mandateId === id(1))!;
  assert.equal(after.skipped, true);
  assert.deepEqual(after.options, ['UNDO_SKIP', 'PAUSE', 'STOP']);
  assert.equal(simulateWithSkips(m(1), book, 2999, '2026-12-01'), 'REFUSED_SKIPPED');
  assert.equal(simulateWithSkips(m(1), book, 2999, '2027-01-04'), 'PAID');           // the next one is not affected
  assert.equal(m(1).state.status, 'ACTIVE');                                          // agreement itself unchanged
  assert.deepEqual(skipDebit(book, ns, id(1), '2026-12-01', day), { ok: false, reason: 'ALREADY_SKIPPED' });
  assert.deepEqual(skipDebit(EMPTY, ns, id(1), '2026-12-01', '2026-12-01'), { ok: false, reason: 'TOO_LATE' });
  assert.deepEqual(skipDebit(EMPTY, ns, id(2), '2026-12-07', day), { ok: false, reason: 'NO_OPEN_NOTICE' });
  assert.ok(undoSkip(book, id(1), '2026-12-01', '2026-11-30').ok);
  assert.deepEqual(undoSkip(book, id(1), '2026-12-01', '2026-12-01'), { ok: false, reason: 'TOO_LATE' });
  assert.deepEqual(undoSkip(EMPTY, id(1), '2026-12-01', day), { ok: false, reason: 'NOT_SKIPPED' });
});

test('no notice for stopped agreements or for a debit a pause already covers', () => {
  const stopped = MANDATES.map((x) => (x.id === id(9) ? { ...x, state: { status: 'STOPPED' as const } } : x));
  assert.equal(buildNotices(stopped, invs, EMPTY, TODAY, HOLIDAYS).length, 0);
  const paused = MANDATES.map((x) => (x.id === id(9) ? { ...x, state: { status: 'PAUSED' as const, pausedUntil: '2026-11-20' } } : x));
  assert.equal(buildNotices(paused, invs, EMPTY, TODAY, HOLIDAYS).length, 0);
  const pauseEnded = MANDATES.map((x) => (x.id === id(9) ? { ...x, state: { status: 'PAUSED' as const, pausedUntil: '2026-11-12' } } : x));
  assert.equal(buildNotices(pauseEnded, invs, EMPTY, TODAY, HOLIDAYS).length, 1);
});

test('notice text (EN + NL)', () => {
  const tel = buildNotices(MANDATES, invs, EMPTY, TODAY, HOLIDAYS)[0];
  assert.equal(noticeText(tel, 'TelcoNext Mobiel', 'en'), 'TelcoNext Mobiel is expected to collect €27,50 on Fri 13 Nov (tomorrow). New amount, based on their letter.');
  assert.equal(noticeText(tel, 'TelcoNext Mobiel', 'nl'), 'TelcoNext Mobiel incasseert naar verwachting €27,50 op vr 13 nov (morgen). Nieuw bedrag volgens hun brief.');
  const fit = buildNotices(MANDATES, invs, EMPTY, '2026-11-29', HOLIDAYS).find((n) => n.mandateId === id(1))!;
  assert.equal(noticeText(fit, 'FitNova Sportclub', 'en'), 'FitNova Sportclub is expected to collect €29,99 on Tue 1 Dec (in 2 days). Their confirmation says your agreement has ended. We recommend skipping this debit.');
});

test('the chat assistant may propose a skip, but only as a proposal', () => {
  const proposals: Proposal[] = [];
  const tools = makeTools(MANDATES, invs, pseudo, proposals);
  const gym = pseudo.encode('FitNova Sportclub');
  assert.equal(tools.propose_action.validate({ agreement: gym, action: 'SKIP_NEXT' }), null);
  tools.propose_action.run({ agreement: gym, action: 'SKIP_NEXT' });
  assert.deepEqual(proposals.map((p) => [p.action, p.status]), [['SKIP_NEXT', 'AWAITING_CUSTOMER_CONFIRMATION']]);
});
