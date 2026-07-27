import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
const commands = [
  'setup', 'review', 'challenge', 'delegate', 'consult',
  'rescue', 'handoff', 'capabilities', 'native', 'workflow',
];

describe('plugin command files', () => {
  it.each(commands)('commands/%s.md exists with frontmatter and invokes the launcher', (name) => {
    const path = resolve(root, `commands/${name}.md`);
    expect(existsSync(path)).toBe(true);
    const md = readFileSync(path, 'utf8');
    expect(md.startsWith('---\n')).toBe(true);
    expect(md).toMatch(/\ndescription:\s*\S+/);
    expect(md).toContain('${CLAUDE_PLUGIN_ROOT}/bin/ai-orch');
  });

  it('execution commands never pass --background (synchronous v1)', () => {
    for (const name of commands) {
      if (!existsSync(resolve(root, `commands/${name}.md`))) continue;
      const md = readFileSync(resolve(root, `commands/${name}.md`), 'utf8');
      expect(md).not.toContain('--background');
    }
  });
});
