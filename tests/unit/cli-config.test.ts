import { describe, it, expect } from 'vitest';
import { resolveCliConfig } from '../../src/cli/cli-config.js';

describe('resolveCliConfig', () => {
  it('returns undefined (in-memory default preserved) when AI_ORCH_DB is unset', () => {
    expect(resolveCliConfig({})).toBeUndefined();
  });

  it('selects durable sqlite persistence when AI_ORCH_DB is an absolute path', () => {
    const cfg = resolveCliConfig({ AI_ORCH_DB: '/tmp/orch/live.db' });
    expect(cfg?.taskStore.type).toBe('sqlite');
    expect(cfg?.taskStore.sqlite?.path).toBe('/tmp/orch/live.db');
    // Empty providers map must not disable providers (registry owns enablement).
    expect(cfg?.providers).toEqual({});
  });

  it('ignores an empty or whitespace-only AI_ORCH_DB', () => {
    expect(resolveCliConfig({ AI_ORCH_DB: '' })).toBeUndefined();
    expect(resolveCliConfig({ AI_ORCH_DB: '   ' })).toBeUndefined();
  });
});
