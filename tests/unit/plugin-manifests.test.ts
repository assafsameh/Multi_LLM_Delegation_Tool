import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const readJson = (p: string): unknown => JSON.parse(readFileSync(resolve(root, p), 'utf8'));

describe('plugin manifests', () => {
  it('plugin.json declares the "ai" plugin at the package version', () => {
    const pkg = readJson('package.json') as { version: string };
    const plugin = readJson('.claude-plugin/plugin.json') as {
      name: string;
      version: string;
      description: string;
    };
    expect(plugin.name).toBe('ai');
    expect(plugin.version).toBe(pkg.version);
    expect(plugin.description.length).toBeGreaterThan(0);
  });

  it('marketplace.json lists the "ai" plugin sourced from the repo root', () => {
    const market = readJson('.claude-plugin/marketplace.json') as {
      name: string;
      plugins: Array<{ name: string; source: string }>;
    };
    const ai = market.plugins.find((p) => p.name === 'ai');
    expect(ai).toBeDefined();
    expect(ai?.source).toBe('./');
  });
});
