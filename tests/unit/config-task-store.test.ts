import { describe, it, expect } from 'vitest';
import { loadConfig } from '../../src/core/config/config-loader.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

const base = { providers: { codex: { enabled: true } } };

describe('taskStore configuration', () => {
  it('defaults to an in-memory store with retention defaults', () => {
    const cfg = loadConfig(base);
    expect(cfg.taskStore.type).toBe('memory');
    expect(cfg.taskStore.retention.maxCompletedAgeDays).toBe(30);
    expect(cfg.taskStore.retention.maxRecords).toBe(10000);
  });

  it('accepts a sqlite store with a path', () => {
    const cfg = loadConfig({ ...base, taskStore: { type: 'sqlite', sqlite: { path: '/var/lib/orch.db' } } });
    expect(cfg.taskStore.type).toBe('sqlite');
    expect(cfg.taskStore.sqlite?.path).toBe('/var/lib/orch.db');
  });

  it('rejects a sqlite store without a path', () => {
    expect(() => loadConfig({ ...base, taskStore: { type: 'sqlite' } })).toThrow(OrchestratorError);
  });

  it('rejects an unsupported store type', () => {
    expect(() => loadConfig({ ...base, taskStore: { type: 'postgres' } })).toThrow(OrchestratorError);
  });

  it('rejects negative retention values', () => {
    expect(() =>
      loadConfig({ ...base, taskStore: { type: 'memory', retention: { maxRecords: -1 } } }),
    ).toThrow(OrchestratorError);
  });
});
