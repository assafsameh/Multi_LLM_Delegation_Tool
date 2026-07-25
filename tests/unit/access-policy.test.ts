import { describe, it, expect } from 'vitest';
import { resolveAccessMode, assertAccessAllowed } from '../../src/core/capabilities/access-policy.js';
import { getCommonCapability } from '../../src/core/capabilities/capability-registry.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

describe('access policy', () => {
  it('defaults delegate to read-only when no access mode is given', () => {
    expect(resolveAccessMode(getCommonCapability('delegate'))).toBe('read-only');
  });

  it('honors an explicit write access mode', () => {
    expect(resolveAccessMode(getCommonCapability('delegate'), 'workspace-write')).toBe(
      'workspace-write',
    );
  });

  it('rejects write access on a read-only capability', () => {
    try {
      assertAccessAllowed(getCommonCapability('review'), 'workspace-write');
      throw new Error('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(OrchestratorError);
      expect((e as OrchestratorError).code).toBe('INVALID_TASK');
    }
  });

  it('permits write access on a non-read-only capability', () => {
    expect(() =>
      assertAccessAllowed(getCommonCapability('delegate'), 'workspace-write'),
    ).not.toThrow();
  });
});
