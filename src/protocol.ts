import type { AiFeaturePrimitive } from '@tradejs/types';

// Structural subset until provider API v1 ships in @tradejs/types.
// The integration test checks the emitted declarations against a built host.
export type Values = Readonly<Record<string, AiFeaturePrimitive>>;
export type Range = { from: number; to: number };
export type DataRequest = Range & {
  operation: 'sync' | 'backfill';
  params: Values;
  subjects: readonly string[];
  cursor: string | null;
  maxRequests: number;
  signal: AbortSignal;
};
export interface CollectorIO {
  read(request: {
    resource: string;
    query: Readonly<Record<string, string>>;
    dateRange?: Range;
  }): AsyncIterable<Uint8Array>;
}
type Evidence = {
  provenance: 'observed' | 'verified' | 'reconstructed';
  proof?: string;
  availableAt?: number;
  subject: string;
};
export type Row = Evidence & {
  kind: 'event';
  key: string;
  scheduledAt: number;
  state: 'scheduled' | 'cancelled' | 'published';
  publishedAt: number | null;
  value: Values;
};
type Coverage = Range & Evidence & { confirmedKeys?: readonly string[] };
export type Page = {
  rows: Row[];
  coverage: Coverage[];
  complete: boolean;
  cursor: string | null;
};
type Observation = (
  | (Omit<Row, 'scheduledAt'> & { scheduledAt: number | null })
  | { kind: 'tick' | 'period' }
) & { availableAt: number; revision: number };
export type Reader = {
  asOf: number;
  subject: string;
  rows: readonly Observation[];
  coverage?: readonly (Coverage & { availableAt: number })[];
};
