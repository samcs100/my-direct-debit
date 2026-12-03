import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { NoticeCard } from './NoticeCard.tsx';
import type { Notice } from '../types.ts';

const n: Notice = {
  mandateId: 'MNDT-0001', creditorName: 'FitNova Sportclub', expectedDate: '2026-12-01', daysUntil: 2, amountCents: 2999,
  amountBasis: 'HISTORY', advice: 'SKIP_RECOMMENDED', adviceReason: 'AGREEMENT_ENDED', skipped: false,
  evidence: { docId: 'DOC-01', quote: 'Your membership ends on 31 October 2026' },
  text: 'FitNova Sportclub is expected to collect €29,99 on Tue 1 Dec (in 2 days).',
};
afterEach(cleanup);

describe('NoticeCard', () => {
  it('asks for confirmation before skipping, and cancel changes nothing', () => {
    const onSkip = vi.fn();
    render(<NoticeCard notice={n} docLabel={() => 'Letter'} onSkip={onSkip} onUndo={vi.fn()} />);
    expect(screen.getByText('Skip recommended')).toBeTruthy();
    expect(screen.getByText(/Your membership ends on 31 October 2026/)).toBeTruthy();
    fireEvent.click(screen.getByText('Skip this debit…'));
    expect(screen.getByRole('group', { name: 'Confirm skip' }).textContent).toContain('You can undo until Mon 30 Nov');
    expect(document.activeElement?.textContent).toBe('Cancel');
    fireEvent.click(screen.getByText('Cancel'));
    expect(onSkip).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Skip this debit…'));
    fireEvent.click(screen.getByText('Yes, skip this debit'));
    expect(onSkip).toHaveBeenCalledWith(n);
  });
  it('offers undo for a skipped debit', () => {
    const onUndo = vi.fn();
    render(<NoticeCard notice={{ ...n, skipped: true }} docLabel={() => 'Letter'} onSkip={vi.fn()} onUndo={onUndo} />);
    fireEvent.click(screen.getByText('Undo skip'));
    expect(onUndo).toHaveBeenCalled();
  });
});
