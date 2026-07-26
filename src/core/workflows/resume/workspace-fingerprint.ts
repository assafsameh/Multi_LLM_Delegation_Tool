import { isoAt } from '../../persistence/serialization.js';
import type { WorkspaceComparison, WorkspaceFingerprint } from './resume-types.js';

export interface GitProbeResult {
  available: boolean;
  head?: string;
  dirty?: boolean;
}
export type GitProbe = () => GitProbeResult;

export interface ComputeWorkspaceOptions {
  probe: GitProbe;
  now?: () => number;
}

/** Lightweight workspace fingerprint (git HEAD + dirty flag). Probe is injected. */
export function computeWorkspaceFingerprint(opts: ComputeWorkspaceOptions): WorkspaceFingerprint {
  const r = opts.probe();
  const capturedAt = isoAt((opts.now ?? Date.now)());
  if (!r.available) return { available: false, capturedAt };
  return {
    available: true,
    capturedAt,
    ...(r.head !== undefined ? { gitHead: r.head } : {}),
    ...(r.dirty !== undefined ? { gitDirty: r.dirty } : {}),
  };
}

/** Compares a persisted fingerprint against a current probe result. */
export function compareWorkspaceFingerprint(
  persisted: WorkspaceFingerprint | undefined,
  current: GitProbeResult,
): WorkspaceComparison {
  if (!persisted || !persisted.available || !current.available) return 'unknown';
  return persisted.gitHead === current.head && (persisted.gitDirty ?? false) === (current.dirty ?? false)
    ? 'unchanged'
    : 'changed';
}
