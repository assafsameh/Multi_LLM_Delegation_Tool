import { describe, it, expect } from 'vitest';
import {
  detectProjectCommand,
  resolveVerificationCommands,
  type WorkspaceFs,
} from '../../src/core/verification/command-resolver.js';

function fs(files: Record<string, string>): WorkspaceFs {
  return {
    exists: (p) => p in files,
    readText: (p) => files[p],
  };
}

describe('resolveVerificationCommands (precedence)', () => {
  it('explicit takes precedence over config and detection', () => {
    const r = resolveVerificationCommands({
      explicit: ['npm test'],
      configCommands: ['npm run lint'],
      detect: () => ({ detected: true, confidence: 'high', reason: 'x', command: 'pytest' }),
    });
    expect(r.source).toBe('explicit');
    expect(r.commands).toEqual(['npm test']);
  });

  it('config used when no explicit commands', () => {
    const r = resolveVerificationCommands({ configCommands: ['npm test', 'npm run lint'] });
    expect(r.source).toBe('project-config');
    expect(r.commands).toEqual(['npm test', 'npm run lint']);
  });

  it('detected command used only with high confidence', () => {
    const high = resolveVerificationCommands({
      detect: () => ({ detected: true, confidence: 'high', reason: 'x', command: 'npm test' }),
    });
    expect(high.source).toBe('detected');
    const low = resolveVerificationCommands({
      detect: () => ({ detected: true, confidence: 'low', reason: 'x', command: 'guess' }),
    });
    expect(low.source).toBe('none');
    expect(low.commands).toEqual([]);
  });

  it('normalizes/dedupes duplicate commands', () => {
    const r = resolveVerificationCommands({ explicit: ['npm test', 'npm  test', 'npm run lint'] });
    expect(r.commands).toEqual(['npm test', 'npm run lint']);
  });

  it('returns source none when nothing resolves', () => {
    expect(resolveVerificationCommands({}).source).toBe('none');
  });
});

describe('detectProjectCommand', () => {
  it('detects npm test from a package.json test script', () => {
    const d = detectProjectCommand(fs({ 'package.json': JSON.stringify({ scripts: { test: 'vitest' } }) }));
    expect(d).toMatchObject({ confidence: 'high', command: 'npm test' });
  });
  it('detects Maven wrapper', () => {
    const d = detectProjectCommand(fs({ 'pom.xml': '<project/>', mvnw: '#!/bin/sh' }));
    expect(d).toMatchObject({ confidence: 'high', command: './mvnw test' });
  });
  it('does not detect without a high-confidence signal', () => {
    expect(detectProjectCommand(fs({ 'package.json': '{}' })).confidence).toBe('none');
    expect(detectProjectCommand(fs({})).detected).toBe(false);
  });
});
