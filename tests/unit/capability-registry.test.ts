import { describe, it, expect } from 'vitest';
import { getCommonCapability, COMMON_CAPABILITIES } from '../../src/core/capabilities/capability-registry.js';

describe('common capability registry', () => {
  it('marks review, challenge and consult as read-only', () => {
    for (const id of ['review', 'challenge', 'consult'] as const) {
      const def = getCommonCapability(id);
      expect(def.readOnly).toBe(true);
      expect(def.defaultAccessMode).toBe('read-only');
    }
  });

  it('marks delegate as not read-only but still read-only by default', () => {
    const def = getCommonCapability('delegate');
    expect(def.readOnly).toBe(false);
    expect(def.defaultAccessMode).toBe('read-only');
  });

  it('marks review, challenge and consult as asserting independence, delegate not', () => {
    for (const id of ['review', 'challenge', 'consult'] as const) {
      expect(getCommonCapability(id).assertsIndependence).toBe(true);
    }
    expect(getCommonCapability('delegate').assertsIndependence).toBe(false);
  });

  it('exposes exactly the four V1 common capabilities', () => {
    expect(COMMON_CAPABILITIES.map((c) => c.id).sort()).toEqual([
      'challenge',
      'consult',
      'delegate',
      'review',
    ]);
  });
});
