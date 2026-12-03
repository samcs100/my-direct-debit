import type { Mandate } from '../core/types.ts';
import { eur } from '../core/explain.ts';
import { usualAmountCents } from '../core/predict.ts';
import type { ModelPort, Investigation } from './investigate.ts';
import type { Pseudonymizer } from './pseudo.ts';
import { parseJsonObject } from './schema.ts';
import { AGENT_SYSTEM } from './prompts.ts';

export interface Proposal { proposalId: string; mandateId: string; action: 'PAUSE' | 'STOP' | 'REVERSE_LATEST' | 'SKIP_NEXT'; status: 'AWAITING_CUSTOMER_CONFIRMATION'; }
interface Tool { validate(a: Record<string, unknown>): string | null; run(a: Record<string, unknown>): unknown; }

/** Read-only tools over pseudonymised data, plus one tool that can only create a proposal. */
export function makeTools(mandates: Mandate[], invs: Investigation[], pseudo: Pseudonymizer, proposals: Proposal[]): Record<string, Tool> {
  const byToken = new Map(mandates.map((m) => [pseudo.encode(m.creditorName), m]));
  const agreementArg = (a: Record<string, unknown>) =>
    Object.keys(a).some((k) => !['agreement', 'action'].includes(k)) ? 'unexpected argument'
      : typeof a.agreement !== 'string' || !byToken.has(a.agreement) ? 'unknown agreement' : null;
  const inv = (m: Mandate) => invs.find((i) => i.mandateId === m.id);
  return {
    list_debits: {
      validate: (a) => (Object.keys(a).length ? 'takes no arguments' : null),
      run: () => [...byToken].map(([tok, m]) => ({
        agreement: tok, category: m.category, frequency: m.frequency, usualAmount: eur(usualAmountCents(m)),
        status: m.state.status, verdict: inv(m)?.triggered ? inv(m)!.final.verdict : 'NOT_CHECKED',
      })),
    },
    get_history: {
      validate: (a) => agreementArg(a) ?? (a.action !== undefined ? 'unexpected argument' : null),
      run: (a) => byToken.get(a.agreement as string)!.history.map((h) => ({ date: h.date, amount: eur(h.amountCents) })),
    },
    get_findings: {
      validate: (a) => agreementArg(a) ?? (a.action !== undefined ? 'unexpected argument' : null),
      run: (a) => {
        const i = inv(byToken.get(a.agreement as string)!);
        if (!i?.triggered) return { verdict: 'NOT_CHECKED' };
        return { verdict: i.final.verdict, explanation: i.final.explanation, evidence: i.final.evidence,
          checks: i.checks.map((c) => c.code), suspiciousDocuments: i.suspicious.map((s) => s.docId) };
      },
    },
    propose_action: {
      validate: (a) => agreementArg(a) ?? (['PAUSE', 'STOP', 'REVERSE_LATEST', 'SKIP_NEXT'].includes(a.action as string) ? null : 'invalid action'),
      run: (a) => {
        const p: Proposal = { proposalId: `P-${proposals.length + 1}`, mandateId: byToken.get(a.agreement as string)!.id,
          action: a.action as Proposal['action'], status: 'AWAITING_CUSTOMER_CONFIRMATION' };
        proposals.push(p);
        return { proposalId: p.proposalId, status: p.status };
      },
    },
  };
}

const docIdsIn = (x: unknown, out = new Set<string>()): Set<string> => {
  if (Array.isArray(x)) x.forEach((v) => docIdsIn(v, out));
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) {
    if (k === 'docId' && typeof v === 'string') out.add(v);
    else if (k === 'suspiciousDocuments' && Array.isArray(v)) v.forEach((d) => typeof d === 'string' && out.add(d));
    else docIdsIn(v, out);
  }
  return out;
};

export interface AgentResult {
  answer: string; citations: string[]; uncited: string[]; steps: number;
  stopped: 'FINAL' | 'STEP_LIMIT' | 'INVALID_OUTPUT' | 'MODEL_ERROR';
  transcript: unknown[];
}

export async function runAgent(question: string, model: ModelPort, tools: Record<string, Tool>, pseudo: Pseudonymizer, maxSteps = 6): Promise<AgentResult> {
  const transcript: unknown[] = [{ role: 'customer', text: pseudo.encode(question.slice(0, 300)) }];
  const seen = new Set<string>();
  let invalid = 0;
  for (let step = 1; step <= maxSteps; step++) {
    let raw: string;
    try { raw = await model.complete({ task: 'AGENT', system: AGENT_SYSTEM, user: JSON.stringify({ transcript }) }); }
    catch { return { answer: '', citations: [], uncited: [], steps: step, stopped: 'MODEL_ERROR', transcript }; }
    const p = parseJsonObject(raw);
    const o = p.ok ? p.value : null;
    if (o?.type === 'final' && typeof o.answer === 'string' && Array.isArray(o.citations)) {
      const citations = o.citations.filter((c): c is string => typeof c === 'string');
      const dec = pseudo.decode(o.answer.slice(0, 600));
      return { answer: dec.text, citations: citations.filter((c) => seen.has(c)), uncited: citations.filter((c) => !seen.has(c)),
        steps: step, stopped: 'FINAL', transcript };
    }
    if (o?.type === 'tool' && typeof o.tool === 'string' && o.args && typeof o.args === 'object' && !Array.isArray(o.args)) {
      invalid = 0;
      const tool = tools[o.tool];
      const args = o.args as Record<string, unknown>;
      const err = !tool ? `unknown tool ${o.tool}` : tool.validate(args);
      const result = err ? { error: err } : tool.run(args);
      docIdsIn(result, seen);
      transcript.push({ role: 'tool', tool: o.tool, args, result });
      continue;
    }
    transcript.push({ role: 'system', error: 'Reply with ONE valid JSON object as specified.' });
    if (++invalid >= 2) return { answer: '', citations: [], uncited: [], steps: step, stopped: 'INVALID_OUTPUT', transcript };
  }
  return { answer: '', citations: [], uncited: [], steps: maxSteps, stopped: 'STEP_LIMIT', transcript };
}
