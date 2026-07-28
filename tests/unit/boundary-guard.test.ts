import { describe, it, expect, afterEach } from 'vitest';
import { execa } from 'execa';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/**
 * T076 — Guard the boundary guard (SC-006, Constitution II). Proves `lint:boundaries`
 * actually FAILS on a deliberate `src/core/` → `src/providers/` import, so the
 * core-independence rule can never silently rot. The probe file is written into
 * src/core, dependency-cruiser is run, and the file is always removed afterwards.
 */

const root = process.cwd();
const PROBE = join(root, 'src', 'core', '__boundary_probe__.ts');
const depcruise = join(root, 'node_modules', '.bin', 'depcruise');

afterEach(() => {
  rmSync(PROBE, { force: true });
});

describe('architecture boundary enforcement', () => {
  it('lint:boundaries fails on a core → providers import', async () => {
    writeFileSync(
      PROBE,
      [
        '// TEMP probe (auto-removed): deliberate architecture violation for the boundary guard test.',
        "import { FakeProvider } from '../providers/fake/fake-provider.js';",
        'export const probe = FakeProvider;',
        '',
      ].join('\n'),
    );

    const run = await execa(depcruise, ['src', '--config', '.dependency-cruiser.cjs'], {
      cwd: root,
      reject: false,
    });

    expect(run.exitCode).not.toBe(0);
    expect(`${run.stdout}${run.stderr}`).toContain('core-independent');
  }, 60_000);

  it('lint:boundaries passes for the real tree (no violations)', async () => {
    // Sanity companion: without the probe, the core is genuinely independent.
    const run = await execa(depcruise, ['src', '--config', '.dependency-cruiser.cjs'], {
      cwd: root,
      reject: false,
    });
    expect(run.exitCode).toBe(0);
  }, 60_000);
});
