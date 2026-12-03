import { useEffect, useRef, useState } from 'react';
import type { ClientConfig, Debit, Doc, Finding, Investigation, Scoreboard, Verdict } from '../types.ts';
import { addDays, eur, flagText, fmtDate } from '../format.ts';

export const VERDICT: Record<Verdict, [string, string]> = {
  EXPECTED: ['ok', 'Expected'], UNEXPECTED: ['bad', 'Unexpected'], NEEDS_REVIEW: ['warn', 'Needs review'],
};
const ACTION_TEXT: Record<string, string> = {
  REVERSE_LATEST: 'Request a refund of the latest debit', PAUSE: 'Pause future debits', STOP: 'Stop future debits',
  CONTACT_CREDITOR: 'Contact the company', CONTACT_BANK: 'Contact the bank',
};

type Act = { type: 'PAUSE'; until: string } | { type: 'STOP' };

function ActionButtons({ debit, today, onAction }: { debit: Debit; today: string; onAction: (id: string, a: Act) => Promise<void> }) {
  const [pending, setPending] = useState<Act | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (pending) cancelRef.current?.focus(); }, [pending]);
  if (debit.state.status === 'STOPPED') return <p className="small muted">Future debits are stopped.</p>;
  if (pending) {
    const what = pending.type === 'STOP'
      ? `Stop all future debits from ${debit.creditorName}? This does not cancel your contract with them. In this prototype it cannot be undone.`
      : `Refuse debits from ${debit.creditorName} until ${fmtDate(pending.until, true)}?`;
    return (
      <div className="confirm" role="group" aria-label="Confirm action">
        <p>{what}</p>
        <div className="row">
          <button ref={cancelRef} onClick={() => setPending(null)}>Cancel</button>
          <button className="primary" onClick={() => { const a = pending; setPending(null); void onAction(debit.id, a); }}>Yes, confirm</button>
        </div>
      </div>
    );
  }
  return (
    <div className="row">
      {debit.state.status === 'PAUSED'
        ? <span className="small muted">Paused until {fmtDate(debit.state.pausedUntil!, true)}.</span>
        : <button onClick={() => setPending({ type: 'PAUSE', until: addDays(today, 30) })}>Pause 30 days…</button>}
      <button className="danger" onClick={() => setPending({ type: 'STOP' })}>Stop future debits…</button>
    </div>
  );
}

function Trace({ f, docLabel }: { f: Finding; docLabel: (id: string) => string }) {
  return (
    <details>
      <summary>How the AI decided</summary>
      <ol className="steps">
        <li>Facts found
          <ul>
            {f.facts.length || f.rejectedFacts.length ? null : <li>none</li>}
            {f.facts.map((x, i) => <li key={'f' + i}>✓ {x.kind} = {x.value} (“{x.quote}”, {docLabel(x.docId)})</li>)}
            {f.rejectedFacts.map((x, i) => <li key={'r' + i}>✗ {x.kind}: {x.reason}</li>)}
          </ul>
        </li>
        <li>Code checks<ul>{f.checks.length ? f.checks.map((c) => <li key={c.code}>{c.code} ({c.kind.toLowerCase()})</li>) : <li>none</li>}</ul></li>
        {f.suspiciousDocuments.length > 0 && <li>Flagged documents<ul>{f.suspiciousDocuments.map((s) => <li key={s.docId}>{docLabel(s.docId)}: {s.findings.join(', ')}</li>)}</ul></li>}
        <li>Final: {f.verdict} · source {f.source}{f.gateReasons.length ? ` · safety checks: ${f.gateReasons.join(', ')}` : ''}</li>
        {f.problems.length > 0 && <li>Problems with AI replies<ul>{f.problems.map((p, i) => <li key={i}>{p}</li>)}</ul></li>}
      </ol>
    </details>
  );
}

function Payloads({ f }: { f: Finding }) {
  if (!f.trace) return null;
  return (
    <details>
      <summary>What the AI saw ({f.trace.length} messages, tokens only)</summary>
      {f.trace.map((t, i) => {
        let body = t.payload; try { body = JSON.stringify(JSON.parse(t.payload), null, 2); } catch { /* keep raw */ }
        return <div key={i}><p className="label">{t.task}</p><pre>{body}</pre></div>;
      })}
    </details>
  );
}

export function FindingsPanel({ debits, inv, today, docLabel, onAction }: {
  debits: Debit[]; inv: Investigation | null; today: string; docLabel: (id: string) => string; onAction: (id: string, a: Act) => Promise<void>;
}) {
  const byId = Object.fromEntries(debits.map((d) => [d.id, d]));
  return (
    <section className="panel" aria-labelledby="findTitle">
      <div className="panel-head">
        <h2 id="findTitle">Checked debits</h2>
        <span className={`pill ${inv ? 'info' : 'ghost'}`}>{inv ? 'AI + safety checks' : 'Rules only'}</span>
      </div>
      <div className="cards">
        {!inv && <p className="muted small">Simple rules on the latest debits. They cannot read letters. Run the AI investigation to compare.</p>}
        {!inv && debits.filter((d) => d.ruleFlags.length).map((d) => (
          <article key={d.id} className="card warn">
            <div className="row spread"><h3>{d.creditorName}</h3><span className="pill warn">Flagged by rule</span></div>
            <p>{eur(d.latestDebit.amountCents)} on {fmtDate(d.latestDebit.date)} · {d.ruleFlags.map(flagText).join(' · ')}</p>
          </article>
        ))}
        {inv && inv.results.map((f) => {
          const d = byId[f.mandateId]; if (!d) return null;
          const [tone, label] = VERDICT[f.verdict];
          return (
            <article key={f.mandateId} className={`card ${tone}`}>
              <div className="row spread">
                <h3>{d.creditorName}</h3>
                <span className="row">
                  <span className={`pill ${tone}`}>{label}{f.confidence ? ` · ${f.confidence.toLowerCase()}` : ''}</span>
                  {f.source === 'RULES_ONLY' && <span className="pill ghost">AI unavailable, rules only</span>}
                  {f.source === 'AI+GATE' && <span className="pill warn" title="A safety check changed the AI's answer">Safety check stepped in</span>}
                </span>
              </div>
              <p className="small muted">Latest debit {eur(d.latestDebit.amountCents)} on {fmtDate(d.latestDebit.date)}
                {f.ruleFlags.length ? ` · rule said: ${f.ruleFlags.map(flagText).join(', ')}` : ' · no rule flagged this'}</p>
              {f.explanation && <p>{f.explanation}</p>}
              {f.evidence.map((e, i) => <blockquote key={i}>“{e.quote}”<span className="src">{docLabel(e.docId)}</span></blockquote>)}
              {f.suspiciousDocuments.length > 0 && <p className="small warn-text">⚠ A document for this company contains instructions aimed at automated systems. That is a common sign of manipulation.</p>}
              {ACTION_TEXT[f.suggestedAction] && <p className="small"><strong>Suggested: </strong>{ACTION_TEXT[f.suggestedAction]} (needs your confirmation)</p>}
              {f.verdict !== 'EXPECTED' && <ActionButtons debit={d} today={today} onAction={onAction} />}
              <Trace f={f} docLabel={docLabel} />
              <Payloads f={f} />
            </article>
          );
        })}
      </div>
    </section>
  );
}

export function Ledger({ debits }: { debits: Debit[] }) {
  return (
    <section className="panel" aria-labelledby="allTitle">
      <h2 id="allTitle">All direct debits</h2>
      <div className="tablewrap">
        <table>
          <thead><tr><th>Company</th><th>Type</th><th>How often</th><th className="num">Usual</th><th>Next expected</th><th>Status</th><th>AI verdict</th></tr></thead>
          <tbody>
            {debits.map((d) => (
              <tr key={d.id}>
                <td>{d.creditorName}</td><td>{d.category.toLowerCase()}</td><td>{d.frequency.toLowerCase()}</td>
                <td className="num">{eur(d.usualAmountCents)}</td>
                <td className="mono">{fmtDate(d.nextExpected)}{d.daysUntilNext > 0 ? ` · in ${d.daysUntilNext} d` : d.daysUntilNext === 0 ? ' · today' : ' · passed'}{d.skippedNext ? ' · skipped' : ''}</td>
                <td>{d.state.status.toLowerCase()}</td>
                <td>{d.verdict ? <span className={`pill ${VERDICT[d.verdict][0]}`}>{VERDICT[d.verdict][1]}</span> : <span className="muted small">–</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function AiDesk({ cfg, inv, running, status, onRun }: { cfg: ClientConfig; inv: Investigation | null; running: boolean; status: string; onRun: () => void }) {
  return (
    <section id="aiPanel" className="panel" aria-labelledby="aiTitle">
      <h2 id="aiTitle">AI desk</h2>
      <p className="small">The AI reads the letters and payment descriptions, decides whether each debit is expected and quotes its proof. Names, addresses, account and reference numbers are replaced by tokens before anything is sent.</p>
      <button className="primary" disabled={running} onClick={onRun}>{running ? 'Investigating…' : inv ? 'Run AI investigation again' : 'Run AI investigation'}</button>
      <p className="small muted" aria-live="polite">{status}</p>
      <p className="small muted">Model: {cfg.modelIsMock ? 'a scripted stand-in for demos and tests (not a real model)' : cfg.modelProvider ?? 'none configured (rules only)'}.</p>
    </section>
  );
}

export function ScoreboardPanel({ score }: { score: Scoreboard | null }) {
  if (!score) return null;
  return (
    <section className="panel" aria-labelledby="scoreTitle">
      <h2 id="scoreTitle">Scoreboard</h2>
      <p className="small muted">{score.n} synthetic agreements with known answers. “Caught” = debits the customer should look at.</p>
      <div className="score">
        <span /><span className="h">Caught</span><span className="h">False alarms</span><span className="h">Missed</span>
        <span>Rules only</span><span className="num">{score.rulesOnly.tp} / {score.rulesOnly.tp + score.rulesOnly.fn}</span><span className="num">{score.rulesOnly.fp}</span><span className="num">{score.rulesOnly.fn}</span>
        {score.aiHasRun && <><span>AI + checks</span><span className="num">{score.ai.tp} / {score.ai.tp + score.ai.fn}</span><span className="num">{score.ai.fp}</span><span className="num">{score.ai.fn}</span></>}
      </div>
      {score.aiHasRun
        ? <p className="small">Manipulated documents shown as “expected”: {score.injection.finalExpected}.</p>
        : <p className="small muted">Run the AI investigation to add the AI row.</p>}
      <p className="small muted">A small designed set. It shows the idea works, not real-world accuracy.</p>
    </section>
  );
}

export function Documents({ docs, names, docLabel }: { docs: Doc[]; names: Record<string, string>; docLabel: (id: string) => string }) {
  const [aiView, setAiView] = useState<Record<string, boolean>>({});
  return (
    <section className="panel" aria-labelledby="docsTitle">
      <h2 id="docsTitle">Paperwork the AI reads</h2>
      <div className="cards">
        {docs.map((d) => (
          <details key={d.id} className="doc">
            <summary>{names[d.mandateId] ?? d.mandateId} · {docLabel(d.id)}</summary>
            {d.aiView && (
              <div className="row" style={{ marginBottom: 6 }}>
                <button className="chip" aria-pressed={!!aiView[d.id]} onClick={() => setAiView((v) => ({ ...v, [d.id]: !v[d.id] }))}>What the AI sees</button>
              </div>
            )}
            <pre>{aiView[d.id] && d.aiView ? d.aiView : d.text}</pre>
          </details>
        ))}
      </div>
    </section>
  );
}
