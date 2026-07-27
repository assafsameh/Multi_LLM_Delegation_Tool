import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const launcher = resolve(root, 'bin/ai-orch');

describe('bin/ai-orch end-to-end', () => {
  it('runs capabilities and returns an ok JSON envelope on stdout', () => {
    // Launcher self-bootstraps (install/build) if needed; build chatter is on stderr.
    const stdout = execFileSync('bash', [launcher, 'capabilities', '--provider', 'fake'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 600_000,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const parsed = JSON.parse(stdout) as { ok: boolean; providers: Array<{ id: string }> };
    expect(parsed.ok).toBe(true);
    expect(parsed.providers.some((p) => p.id === 'fake')).toBe(true);
  });
});
