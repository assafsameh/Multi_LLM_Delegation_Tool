import { describe, it, expect } from 'vitest';
import { computeWorkspaceFingerprint, compareWorkspaceFingerprint } from '../../src/core/workflows/resume/workspace-fingerprint.js';

describe('workspace fingerprint', () => {
  it('captures git head + dirty via the injected probe', () => {
    const fp = computeWorkspaceFingerprint({ probe: () => ({ available: true, head: 'abc', dirty: false }), now: () => 0 });
    expect(fp).toMatchObject({ available: true, gitHead: 'abc', gitDirty: false });
  });

  it('marks unavailable for a non-git workspace', () => {
    const fp = computeWorkspaceFingerprint({ probe: () => ({ available: false }), now: () => 0 });
    expect(fp.available).toBe(false);
    expect(fp.gitHead).toBeUndefined();
  });

  it('compares unchanged when head + dirty match', () => {
    const a = computeWorkspaceFingerprint({ probe: () => ({ available: true, head: 'abc', dirty: false }), now: () => 0 });
    expect(compareWorkspaceFingerprint(a, { available: true, head: 'abc', dirty: false })).toBe('unchanged');
  });

  it('compares changed when head differs', () => {
    const a = computeWorkspaceFingerprint({ probe: () => ({ available: true, head: 'abc', dirty: false }), now: () => 0 });
    expect(compareWorkspaceFingerprint(a, { available: true, head: 'def', dirty: false })).toBe('changed');
  });

  it('compares changed when dirty state differs', () => {
    const a = computeWorkspaceFingerprint({ probe: () => ({ available: true, head: 'abc', dirty: false }), now: () => 0 });
    expect(compareWorkspaceFingerprint(a, { available: true, head: 'abc', dirty: true })).toBe('changed');
  });

  it('is unknown when either side is unavailable', () => {
    const a = computeWorkspaceFingerprint({ probe: () => ({ available: false }), now: () => 0 });
    expect(compareWorkspaceFingerprint(a, { available: true, head: 'abc', dirty: false })).toBe('unknown');
  });
});
