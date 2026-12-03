import type { Flag } from '../core/types.ts';
import type { ModelVerdict, FinalVerdict, CheckResult, SuggestedAction, Verdict } from './types.ts';

export interface GateInput {
  model: ModelVerdict | null;        // null = model unavailable or its output was invalid
  unverifiedEvidence: number;        // evidence quotes not found in the cited document
  suspiciousDocIds: string[];        // documents with instruction-like text aimed at AI
  checks: CheckResult[];
  ruleFlags: Flag[];
}

const ALLOWED_ACTIONS: Record<Verdict, SuggestedAction[]> = {
  EXPECTED: ['NONE'],
  NEEDS_REVIEW: ['NONE', 'PAUSE', 'CONTACT_CREDITOR', 'CONTACT_BANK'],
  UNEXPECTED: ['NONE', 'REVERSE_LATEST', 'PAUSE', 'STOP', 'CONTACT_CREDITOR', 'CONTACT_BANK'],
};

/**
 * Deterministic policy gate. It never makes a verdict MORE trusting than the model's;
 * it can only move a verdict towards human review.
 */
export function gate(g: GateInput): FinalVerdict {
  const violations = g.checks.filter((c) => c.kind === 'VIOLATION');
  if (!g.model) {
    const attention = g.ruleFlags.length > 0 || violations.length > 0;
    return {
      verdict: attention ? 'NEEDS_REVIEW' : 'EXPECTED', source: 'RULES_ONLY', gateReasons: ['AI_UNAVAILABLE'],
      suggestedAction: 'NONE', explanation: '', evidence: [],
    };
  }
  const reasons: string[] = [];
  let verdict: Verdict = g.model.verdict;
  if (g.unverifiedEvidence > 0) { verdict = 'NEEDS_REVIEW'; reasons.push('EVIDENCE_NOT_FOUND'); }
  if (g.suspiciousDocIds.length) {
    reasons.push('SUSPICIOUS_DOCUMENT');
    if (verdict === 'EXPECTED') verdict = 'NEEDS_REVIEW';
  }
  // judged against the model's own verdict, so every reason that applies is recorded
  if (g.model.verdict === 'EXPECTED' && violations.length) { verdict = 'NEEDS_REVIEW'; reasons.push('MODEL_CHECK_DISAGREE'); }
  if (verdict === 'UNEXPECTED' && !violations.length && !g.ruleFlags.length && !g.model.evidence.length) {
    verdict = 'NEEDS_REVIEW'; reasons.push('UNSUPPORTED');
  }
  let action = g.model.suggestedAction;
  if (!ALLOWED_ACTIONS[verdict].includes(action)) {
    reasons.push(`ACTION_CHANGED:${action}`);
    action = verdict === 'EXPECTED' ? 'NONE' : 'CONTACT_BANK';
  }
  const changed = verdict !== g.model.verdict || action !== g.model.suggestedAction || reasons.includes('EVIDENCE_NOT_FOUND');
  return {
    verdict, source: changed ? 'AI+GATE' : 'AI', gateReasons: reasons, suggestedAction: action,
    explanation: g.model.explanation, evidence: g.model.evidence, confidence: g.model.confidence,
  };
}
