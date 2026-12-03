import { useEffect, useRef, useState } from 'react';
import type { Notice } from '../types.ts';
import { addDays, fmtDate } from '../format.ts';

interface Props {
  notice: Notice;
  docLabel: (docId: string) => string;
  result?: string;
  busy?: boolean;
  onSkip: (n: Notice) => void;
  onUndo: (n: Notice) => void;
}

export function NoticeCard({ notice: n, docLabel, result, busy, onSkip, onUndo }: Props) {
  const [confirming, setConfirming] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (confirming) cancelRef.current?.focus(); }, [confirming]);

  const tone = n.advice === 'SKIP_RECOMMENDED' ? 'bad' : n.advice === 'REVIEW' ? 'warn' : n.skipped ? 'plain' : 'ok';
  return (
    <article className={`card ${tone}`} aria-label={`Upcoming debit from ${n.creditorName}`}>
      <div className="row spread">
        <h3>{n.creditorName}</h3>
        <span className="row">
          <span className={`pill ${n.amountBasis === 'LETTER' ? 'info' : 'ghost'}`}
            title={n.amountBasis === 'LETTER' ? 'Amount from a letter the AI read' : 'Amount predicted from past debits'}>
            {n.amountBasis === 'LETTER' ? 'Amount from letter' : 'Predicted'}
          </span>
          {n.advice === 'SKIP_RECOMMENDED' && <span className="pill bad">Skip recommended</span>}
          {n.advice === 'REVIEW' && <span className="pill warn">Check first</span>}
          {n.skipped && <span className="pill ghost">Skipped</span>}
        </span>
      </div>
      <p>{n.text}</p>
      {n.evidence && (
        <blockquote>“{n.evidence.quote}”<span className="src">{docLabel(n.evidence.docId)}</span></blockquote>
      )}
      {allowed && !n.skipped ? (
        <div className="row">
          <span className="muted small">You allowed this debit. It will be paid.</span>
          <button className="chip" onClick={() => setAllowed(false)}>Undo</button>
        </div>
      ) : confirming ? (
        <div className="confirm" role="group" aria-label="Confirm skip">
          <p>
            Skip {n.creditorName} on {fmtDate(n.expectedDate, true)}? Only this debit is refused; the agreement stays active.
            You can undo until {fmtDate(addDays(n.expectedDate, -1))}.
          </p>
          <div className="row">
            <button ref={cancelRef} onClick={() => setConfirming(false)}>Cancel</button>
            <button className="primary" disabled={busy} onClick={() => { setConfirming(false); onSkip(n); }}>Yes, skip this debit</button>
          </div>
        </div>
      ) : n.skipped ? (
        <div className="row"><button disabled={busy} onClick={() => onUndo(n)}>Undo skip</button></div>
      ) : (
        <div className="row">
          <button onClick={() => setAllowed(true)}>Allow</button>
          <button className={n.advice === 'SKIP_RECOMMENDED' ? 'primary' : ''} onClick={() => setConfirming(true)}>Skip this debit…</button>
        </div>
      )}
      {result && <p className="result" role="status">{result}</p>}
    </article>
  );
}
