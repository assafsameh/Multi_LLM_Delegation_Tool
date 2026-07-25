import { describe, it, expect } from 'vitest';
import { loadConfig } from '../../src/core/config/config-loader.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

describe('loadConfig', () => {
  it('applies sensible defaults (timeouts 5min/30min, concurrency 4)', () => {
    const cfg = loadConfig({ providers: { fake: { enabled: true } } });
    expect(cfg.timeouts.foregroundMs).toBe(5 * 60_000);
    expect(cfg.timeouts.backgroundMs).toBe(30 * 60_000);
    expect(cfg.concurrency.maxConcurrent).toBe(4);
    expect(cfg.providers.fake.enabled).toBe(true);
  });

  it('honors explicit overrides', () => {
    const cfg = loadConfig({
      providers: { codex: { enabled: true } },
      concurrency: { maxConcurrent: 8 },
      timeouts: { foregroundMs: 1000, backgroundMs: 2000 },
      defaults: { review: 'codex' },
    });
    expect(cfg.concurrency.maxConcurrent).toBe(8);
    expect(cfg.defaults.review).toBe('codex');
  });

  it('throws INVALID_CONFIGURATION on a malformed config', () => {
    try {
      loadConfig({ providers: { fake: { enabled: 'yes' } } });
      throw new Error('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(OrchestratorError);
      expect((e as OrchestratorError).code).toBe('INVALID_CONFIGURATION');
    }
  });
});
