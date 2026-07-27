import { describe, it, expect } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const launcher = resolve(__dirname, '../../bin/ai-orch');

describe('bin/ai-orch launcher', () => {
  const src = (): string => readFileSync(launcher, 'utf8');

  it('is an executable bash script', () => {
    const mode = statSync(launcher).mode;
    expect(mode & 0o111).not.toBe(0); // at least one execute bit
    expect(src().startsWith('#!/usr/bin/env bash')).toBe(true);
  });

  it('resolves the plugin root and execs the built CLI', () => {
    const s = src();
    expect(s).toContain('CLAUDE_PLUGIN_ROOT');
    expect(s).toContain('dist/cli/bin.js');
    expect(s).toContain('exec node');
  });

  it('bootstraps deps/build with output routed to stderr', () => {
    const s = src();
    expect(s).toContain('npm install');
    expect(s).toContain('npm run build');
    expect(s).toContain('>&2');
  });

  it('defaults AI_ORCH_DB to a per-plugin data dir only when unset', () => {
    const s = src();
    expect(s).toContain('AI_ORCH_DB');
    expect(s).toContain('.ai-orch');
  });

  it('requires Node >= 20 with a clear message', () => {
    const s = src();
    expect(s).toContain('node_major');
    expect(s).toContain('-lt 20');
  });
});
