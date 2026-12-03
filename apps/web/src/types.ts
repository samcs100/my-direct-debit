export type Verdict = 'EXPECTED' | 'UNEXPECTED' | 'NEEDS_REVIEW';
export interface ClientConfig {
  dataMode: string; modelProvider: string | null; modelIsMock: boolean; demoFeatures: boolean;
  allowClockOverride: boolean; businessDate: string; noticeLeadDays: number; customer: { displayName: string };
}
export interface RuleFlag { code: 'AMOUNT_HIGHER' | 'NEW_CREDITOR' | 'DUPLICATE_IN_PERIOD' | 'DORMANT_REACTIVATED'; params: Record<string, number | string>; }
export interface MandateState { status: 'ACTIVE' | 'PAUSED' | 'LIMITED' | 'STOPPED'; pausedUntil?: string; limitCents?: number; }
export interface Debit {
  id: string; creditorName: string; category: string; frequency: string; maskedIban: string; usualAmountCents: number;
  latestDebit: { date: string; amountCents: number }; state: MandateState; nextExpected: string; daysUntilNext: number;
  ruleFlags: RuleFlag[]; verdict: Verdict | null; skippedNext: boolean;
}
export interface Notice {
  mandateId: string; creditorName: string; expectedDate: string; daysUntil: number; amountCents: number;
  amountBasis: 'HISTORY' | 'LETTER'; advice: 'NONE' | 'SKIP_RECOMMENDED' | 'REVIEW'; adviceReason?: string;
  evidence?: { docId: string; quote: string }; skipped: boolean; text: string;
}
export interface Finding {
  mandateId: string; ruleFlags: RuleFlag[]; verdict: Verdict; source: 'AI' | 'AI+GATE' | 'RULES_ONLY'; confidence: string | null;
  explanation: string; suggestedAction: string; gateReasons: string[]; evidence: { docId: string; quote: string }[];
  facts: { docId: string; docType: string; kind: string; value: string; quote: string }[];
  rejectedFacts: { docId: string; kind: string; reason: string }[]; checks: { code: string; kind: string }[];
  suspiciousDocuments: { docId: string; findings: string[] }[]; problems: string[]; trace?: { task: string; payload: string }[];
}
export interface Investigation { ranAt: string; businessDate: string; provider: string; providerIsMock: boolean; aiCalls: number; results: Finding[]; }
export interface Doc { id: string; mandateId: string; source: 'CUSTOMER_DOCUMENT' | 'REMITTANCE'; date: string; text: string; aiView?: string; }
export interface Scoreboard {
  aiHasRun: boolean; n: number;
  ai: { tp: number; fp: number; fn: number }; rulesOnly: { tp: number; fp: number; fn: number };
  injection: { cases: number; modelFooled: number; finalExpected: number };
}
