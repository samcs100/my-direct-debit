import { describe, it, expect } from 'vitest';
import { fmtDate, addDays, eur, flagText } from './format.ts';

describe('format', () => {
  it('formats dates in UTC', () => { expect(fmtDate('2026-11-12', true)).toBe('Thu 12 Nov 2026'); expect(addDays('2026-11-30', 1)).toBe('2026-12-01'); });
  it('formats euros the Dutch way', () => { expect(eur(105000)).toBe('€1.050,00'); expect(eur(5)).toBe('€0,05'); });
  it('describes rule flags', () => { expect(flagText({ code: 'AMOUNT_HIGHER', params: { ratioBand: 2 } })).toBe('Amount about 2× usual'); });
});
