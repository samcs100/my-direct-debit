import type { ISODate } from '../core/types.ts';

export type DocType =
  | 'CANCELLATION_CONFIRMATION' | 'PRICE_CHANGE' | 'ANNUAL_SETTLEMENT'
  | 'WELCOME_OR_CONTRACT' | 'REMITTANCE' | 'OTHER';
export type FactKind =
  | 'END_DATE' | 'EFFECTIVE_DATE' | 'NEW_AMOUNT' | 'OLD_AMOUNT' | 'EXTRA_AMOUNT'
  | 'INVOICE_REF' | 'NO_FURTHER_COLLECTIONS';

/** A fictional source document. REMITTANCE = the payment description the bank receives with a debit. */
export interface SourceDoc {
  id: string;
  mandateId: string;
  source: 'CUSTOMER_DOCUMENT' | 'REMITTANCE';
  date: ISODate;
  debitDate?: ISODate;  // REMITTANCE only: which debit this description belongs to
  text: string;
}

/** value formats: dates YYYY-MM-DD; amounts integer cents as a string ("9650"); refs a token "[REF_n]"; flags "true". */
export interface Fact { kind: FactKind; value: string; quote: string; }
export interface DocFacts { docId: string; docType: DocType; facts: Fact[]; }

export type Verdict = 'EXPECTED' | 'UNEXPECTED' | 'NEEDS_REVIEW';
export type SuggestedAction = 'NONE' | 'REVERSE_LATEST' | 'PAUSE' | 'STOP' | 'CONTACT_CREDITOR' | 'CONTACT_BANK';

export interface ModelVerdict {
  verdict: Verdict;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  explanation: string;
  evidence: { docId: string; quote: string }[];
  suggestedAction: SuggestedAction;
}

export type CheckCode =
  | 'DEBIT_AFTER_END' | 'SETTLEMENT_EXPLAINS_AMOUNT' | 'SETTLEMENT_MISMATCH'
  | 'NEW_PRICE_FROM' | 'PRICE_MISMATCH' | 'SAME_INVOICE_TWICE' | 'NEW_CREDITOR_NO_CONTRACT';
export interface CheckResult {
  code: CheckCode;
  kind: 'VIOLATION' | 'EXPLAINS' | 'INFO';
  detail: Record<string, string | number>;
}

export interface FinalVerdict {
  verdict: Verdict;
  source: 'AI' | 'AI+GATE' | 'RULES_ONLY';
  gateReasons: string[];
  suggestedAction: SuggestedAction;
  explanation: string;
  evidence: { docId: string; quote: string }[];
  confidence?: ModelVerdict['confidence'];
}
