import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from './api.ts';
import type { ClientConfig, Debit, Doc, Investigation, Notice, Scoreboard } from './types.ts';
import { addDays, fmtDate } from './format.ts';
import { NoticeCard } from './components/NoticeCard.tsx';
import { AiDesk, Documents, FindingsPanel, Ledger, ScoreboardPanel } from './components/Panels.tsx';
import { DEMO_JUMPS } from './demo.ts';

const OUTCOME: Record<string, string> = { REFUSED_SKIPPED: 'refused, skipped by you', PAID: 'paid', REFUSED_PAUSED: 'refused (paused)', REFUSED_STOPPED: 'refused (stopped)', REFUSED_OVER_LIMIT: 'refused (over limit)' };
const message = (e: unknown) => (e instanceof ApiError ? `${e.message} (${e.code})` : 'Something went wrong. Please try again.');

export function App() {
  const [cfg, setCfg] = useState<ClientConfig | null>(null);
  const [date, setDate] = useState('');
  const [debits, setDebits] = useState<Debit[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [inv, setInv] = useState<Investigation | null>(null);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [score, setScore] = useState<Scoreboard | null>(null);
  const [results, setResults] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  const dateParam = cfg?.allowClockOverride ? date : undefined;

  useEffect(() => {
    (async () => {
      try {
        const c = await api.config();
        setCfg(c); setDate(c.businessDate);
        setDocs(await api.documents());
        try { setInv(await api.latest()); } catch (e) { if (!(e instanceof ApiError && e.status === 404)) throw e; }
      } catch (e) { setError(message(e)); }
    })();
  }, []);

  const refresh = useCallback(async () => {
    if (!cfg || !date) return;
    try {
      const [d, n] = await Promise.all([api.debits(dateParam), api.notices(dateParam)]);
      setDebits(d); setNotices(n);
      if (cfg.demoFeatures) setScore(await api.scoreboard());
      setError(null);
    } catch (e) { setError(message(e)); }
  }, [cfg, date, dateParam]);
  useEffect(() => { void refresh(); }, [refresh]);

  const names = useMemo(() => Object.fromEntries(debits.map((d) => [d.id, d.creditorName])), [debits]);
  const docLabel = useCallback((id: string) => {
    const d = docs.find((x) => x.id === id);
    return d ? `${d.source === 'REMITTANCE' ? 'Payment description' : 'Letter / email'} · ${fmtDate(d.date, true)}` : id;
  }, [docs]);

  const run = async () => {
    setRunning(true); setStatus('Reading documents and checking debits…');
    try {
      const r = await api.investigate();
      setInv(r);
      const fallbacks = r.results.filter((x) => x.source === 'RULES_ONLY').length;
      setStatus(`Done: ${r.aiCalls} AI calls${fallbacks ? `; ${fallbacks} agreement(s) fell back to rules only` : ''}.`);
      await refresh();
    } catch (e) { setStatus(''); setError(message(e)); }
    finally { setRunning(false); }
  };
  const key = (n: Notice) => `${n.mandateId}|${n.expectedDate}`;
  const skip = async (n: Notice) => {
    setBusy(true);
    try {
      const r = await api.skip(n.mandateId, n.expectedDate, dateParam);
      setResults((m) => ({ ...m, [key(n)]: `Simulated on ${fmtDate(n.expectedDate)}: ${OUTCOME[r.simulatedOutcome] ?? r.simulatedOutcome}. The agreement stays active. No money moved.` }));
      await refresh();
    } catch (e) { setResults((m) => ({ ...m, [key(n)]: `Could not skip: ${message(e)}` })); }
    finally { setBusy(false); }
  };
  const undo = async (n: Notice) => {
    setBusy(true);
    try {
      await api.unskip(n.mandateId, n.expectedDate, dateParam);
      setResults((m) => ({ ...m, [key(n)]: 'Skip undone. This debit will be paid as normal.' }));
      await refresh();
    } catch (e) { setResults((m) => ({ ...m, [key(n)]: `Could not undo: ${message(e)}` })); }
    finally { setBusy(false); }
  };
  const act = async (id: string, a: { type: 'PAUSE'; until: string } | { type: 'STOP' }) => {
    try { await api.action(id, a, dateParam); await refresh(); } catch (e) { setError(message(e)); }
  };

  if (!cfg) return <div className="wrap">{error ? <p className="error" role="alert">{error}</p> : <p className="muted">Loading…</p>}</div>;
  const canMove = cfg.allowClockOverride;
  return (
    <div className="wrap">
      <header className="top">
        <div>
          <p className="label">AI Debit Investigator</p>
          <h1>My Direct Debits</h1>
        </div>
        <div className="clock" role="group" aria-label="Business date">
          <span className="label">{canMove ? 'Demo date' : 'Date'}</span>
          {canMove && <button aria-label="Previous day" onClick={() => setDate(addDays(date, -1))}>◀</button>}
          <span className="today" aria-live="polite">{fmtDate(date, true)}</span>
          {canMove && <button aria-label="Next day" onClick={() => setDate(addDays(date, 1))}>▶</button>}
          {canMove && cfg.demoFeatures && (
            <span className="row">{DEMO_JUMPS.map(([d, l]) => <button key={d} className="chip" aria-pressed={date === d} onClick={() => setDate(d)}>{l}</button>)}</span>
          )}
        </div>
      </header>
      <p className="banner">Synthetic data only: a fictional customer ({cfg.customer.displayName.replace(' (fictional)', '')}) and fictional companies. No real account and no money moves.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="grid">
        <div className="col">
          <section className="panel" aria-labelledby="noticesTitle">
            <div className="panel-head">
              <h2 id="noticesTitle">Coming up: debits in the next {cfg.noticeLeadDays} days</h2>
              <span className="muted small">The amount, and a way to skip it, before the money goes</span>
            </div>
            <div className="cards">
              {notices.length === 0 && <p className="empty">Nothing is due in the next {cfg.noticeLeadDays} days.{canMove ? ' Try another date.' : ''}</p>}
              {notices.map((n) => <NoticeCard key={key(n)} notice={n} docLabel={docLabel} result={results[key(n)]} busy={busy} onSkip={skip} onUndo={undo} />)}
            </div>
          </section>
          <FindingsPanel debits={debits} inv={inv} today={date} docLabel={docLabel} onAction={act} />
          <Ledger debits={debits} />
        </div>
        <div className="col">
          <AiDesk cfg={cfg} inv={inv} running={running} status={status} onRun={run} />
          <ScoreboardPanel score={score} />
          <Documents docs={docs} names={names} docLabel={docLabel} />
        </div>
      </div>
    </div>
  );
}
