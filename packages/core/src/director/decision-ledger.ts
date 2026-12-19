import type { DecisionLedgerEntry, DirectorStage } from './director-contracts.js';

export function makeLedgerEntry(input: {
  entryId: string;
  actor: string;
  stage: DirectorStage;
  taskId?: string;
  action: string;
  idempotencyKey?: string;
  projectRevision: string;
  libraryRevision: string;
  summary: string;
  refs?: string[];
  payloadHash: string;
  timestamp?: number;
}): DecisionLedgerEntry {
  return {
    ...input,
    timestamp: input.timestamp ?? Date.now(),
  };
}

export function findIdempotentSubmission<T extends { idempotencyKey?: string }>(
  ledger: T[],
  key?: string,
): T | undefined {
  if (!key) return undefined;
  return ledger.find((e) => e.idempotencyKey === key);
}
