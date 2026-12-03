import { MANDATES, DOCS, ENTITIES, LABELS, type Mandate, type SourceDoc, type KnownEntity, type Verdict } from '@mdd/core';

export interface Customer { id: string; displayName: string; }

/**
 * Port for customer data. Only a synthetic implementation exists; a real one would read mandates from the
 * core banking system, documents from a consented upload store, and payment descriptions from incoming collections.
 */
export interface DataSource {
  readonly kind: 'synthetic';
  resolveCustomer(subject: string): Customer | null;
  listMandates(customerId: string): Mandate[];
  listDocuments(customerId: string): SourceDoc[];
  knownEntities(customerId: string): KnownEntity[];
  /** Ground truth exists only for synthetic data (used by the demo scoreboard). */
  labels(customerId: string): Record<string, Verdict> | null;
}

export class SyntheticDataSource implements DataSource {
  readonly kind = 'synthetic' as const;
  private readonly customer: Customer;
  constructor(customerId: string) { this.customer = { id: customerId, displayName: 'Sanne de Vries (fictional)' }; }
  /** Synthetic mode: every authenticated user sees the same fictional customer. */
  resolveCustomer(_subject: string): Customer | null { return this.customer; }
  private own(id: string) { return id === this.customer.id; }
  listMandates(id: string) { return this.own(id) ? structuredClone(MANDATES) : []; }
  listDocuments(id: string) { return this.own(id) ? structuredClone(DOCS) : []; }
  knownEntities(id: string) { return this.own(id) ? structuredClone(ENTITIES) : []; }
  labels(id: string) { return this.own(id) ? { ...LABELS } : null; }
}
