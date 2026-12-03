import type { MandateState } from '@mdd/core';

export interface AuditEntry {
  at: string;              // wall-clock timestamp (ISO)
  businessDate: string;    // the business date the action applies to
  requestId: string;
  type: 'SKIP' | 'UNDO_SKIP' | 'PAUSE' | 'LIMIT' | 'STOP' | 'RESUME' | 'INVESTIGATION';
  mandateId?: string;
  detail: Record<string, string | number | boolean>;
}

export interface CustomerState {
  mandateStates: Record<string, MandateState>;
  skips: Set<string>;
  audit: AuditEntry[];
  investigation: unknown | null;       // last investigation response (already safe to return)
  investigationRunning: boolean;
  idempotency: Map<string, { status: number; body: unknown }>;
}

/** Port for state. The memory store is for demos and tests; production needs a database (state is lost on restart). */
export interface StateStore { get(customerId: string): CustomerState; reset(customerId: string): void; }

export class MemoryStore implements StateStore {
  private readonly data = new Map<string, CustomerState>();
  get(customerId: string): CustomerState {
    let s = this.data.get(customerId);
    if (!s) {
      s = { mandateStates: {}, skips: new Set(), audit: [], investigation: null, investigationRunning: false, idempotency: new Map() };
      this.data.set(customerId, s);
    }
    return s;
  }
  reset(customerId: string) { this.data.delete(customerId); }
}
