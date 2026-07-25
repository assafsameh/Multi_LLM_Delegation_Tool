import { describe, it, expect } from 'vitest';
import {
  parseSafeCommand,
  assertWithinWorkspace,
} from '../../src/core/verification/command-safety.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

describe('parseSafeCommand', () => {
  it('parses a simple command into argv (no shell)', () => {
    expect(parseSafeCommand('npm test')).toEqual(['npm', 'test']);
    expect(parseSafeCommand('npm run lint')).toEqual(['npm', 'run', 'lint']);
  });

  it('rejects an empty command', () => {
    expect(() => parseSafeCommand('   ')).toThrow(OrchestratorError);
  });

  it('rejects destructive commands', () => {
    for (const c of ['rm -rf /', 'git reset --hard', 'git clean -fd', 'shutdown now', 'reboot', 'del /s x']) {
      expect(() => parseSafeCommand(c), c).toThrow(OrchestratorError);
    }
  });

  it('rejects shell metacharacters (no chaining/interpolation)', () => {
    for (const c of ['npm test && rm x', 'echo `whoami`', 'a | b', 'a > f', 'x $(id)', 'a; b']) {
      expect(() => parseSafeCommand(c), c).toThrow(OrchestratorError);
    }
  });
});

describe('assertWithinWorkspace', () => {
  it('accepts a cwd inside the workspace', () => {
    expect(() => assertWithinWorkspace('/ws', '/ws/pkg')).not.toThrow();
    expect(() => assertWithinWorkspace('/ws', '/ws')).not.toThrow();
  });
  it('rejects a cwd outside the workspace', () => {
    try {
      assertWithinWorkspace('/ws', '/etc');
      throw new Error('should throw');
    } catch (e) {
      expect((e as OrchestratorError).code).toBe('INVALID_TASK');
    }
  });
});
