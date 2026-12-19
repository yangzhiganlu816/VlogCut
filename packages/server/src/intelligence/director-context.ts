import { computeNextAction, type DirectorSessionState } from '@vlogcut/core/director';
import { Vault } from './vault.js';
import { readShots } from './library.js';
import { pending } from './vision.js';
import { listEvidenceLedger } from './evidence.js';
import { project } from './plans.js';
import { usage } from './provider.js';

export function buildDirectorNextPayload(v: Vault, session: DirectorSessionState) {
  const shots = readShots(v);
  const pendingShotIds = pending(v).map((p) => p.shotId);
  const evidenceIds = listEvidenceLedger(v)
    .filter((e) => e.state !== 'UNVERIFIED')
    .map((e) => e.evidenceId);
  const currentRev = project(v).revision;
  const budget = usage(v);

  return computeNextAction({
    session,
    shots,
    pendingShotIds,
    availableEvidenceIds: evidenceIds,
    projectRevision: currentRev,
    estimatedUsd: budget.usd,
  });
}
