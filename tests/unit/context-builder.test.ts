import { describe, it, expect } from 'vitest';
import { buildContext } from '../../src/core/context/context-builder.js';

describe('buildContext', () => {
  it('assembles a focused context and redacts secret material in every field', () => {
    const ctx = buildContext('review the change', {
      diff: 'added eyJa.eyJb.sigC',
      changedFiles: ['src/app.ts'],
    });
    expect(ctx.objective).toBe('review the change');
    expect(ctx.diff).toBe('added «redacted:token»');
    expect(ctx.changedFiles).toEqual(['src/app.ts']);
  });

  it('redacts secrets in the objective itself', () => {
    const ctx = buildContext('use key sk-abcDEF012345abcDEF012345abcDEF01 now');
    expect(ctx.objective).toContain('«redacted:api_key»');
  });

  it('omits fields that were not provided (no whole-repo dump)', () => {
    const ctx = buildContext('just an objective');
    expect(Object.keys(ctx)).toEqual(['objective']);
  });
});
