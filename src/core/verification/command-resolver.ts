import fs from 'node:fs';
import path from 'node:path';
import type { CommandSource } from './evidence.js';

export interface DetectionResult {
  detected: boolean;
  confidence: 'high' | 'low' | 'none';
  reason: string;
  command?: string;
}

/** Minimal read-only view of the workspace, injected for deterministic tests. */
export interface WorkspaceFs {
  exists(relativePath: string): boolean;
  readText(relativePath: string): string | undefined;
}

export interface ResolvedCommands {
  source: CommandSource;
  commands: string[];
  detection?: DetectionResult;
}

function dedupe(commands: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of commands) {
    const norm = c.trim().replace(/\s+/g, ' ');
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

/** A read-only WorkspaceFs backed by the real filesystem, rooted at `workspaceRoot`. */
export function nodeWorkspaceFs(workspaceRoot: string): WorkspaceFs {
  return {
    exists: (rel) => fs.existsSync(path.join(workspaceRoot, rel)),
    readText: (rel) => {
      try {
        return fs.readFileSync(path.join(workspaceRoot, rel), 'utf8');
      } catch {
        return undefined;
      }
    },
  };
}

/** Detects only HIGH-confidence project verification commands (never low-confidence guesses). */
export function detectProjectCommand(fs: WorkspaceFs): DetectionResult {
  if (fs.exists('package.json')) {
    try {
      const pkg = JSON.parse(fs.readText('package.json') ?? '{}') as {
        scripts?: Record<string, string>;
      };
      if (pkg.scripts?.test) {
        return { detected: true, confidence: 'high', reason: 'package.json defines a test script', command: 'npm test' };
      }
    } catch {
      /* ignore malformed package.json */
    }
  }
  if (fs.exists('pom.xml') && fs.exists('mvnw')) {
    return { detected: true, confidence: 'high', reason: 'Maven wrapper present', command: './mvnw test' };
  }
  if (fs.exists('pyproject.toml') && (fs.readText('pyproject.toml') ?? '').includes('[tool.pytest')) {
    return { detected: true, confidence: 'high', reason: 'pyproject.toml configures pytest', command: 'pytest' };
  }
  return { detected: false, confidence: 'none', reason: 'no high-confidence verification command detected' };
}

/**
 * Resolves verification commands by precedence: explicit → project config → high-confidence
 * detection → none. Provider-suggested commands are NEVER auto-resolved here.
 */
export function resolveVerificationCommands(params: {
  explicit?: string[];
  configCommands?: string[];
  detect?: () => DetectionResult;
}): ResolvedCommands {
  const explicit = dedupe(params.explicit ?? []);
  if (explicit.length > 0) return { source: 'explicit', commands: explicit };

  const config = dedupe(params.configCommands ?? []);
  if (config.length > 0) return { source: 'project-config', commands: config };

  if (params.detect) {
    const detection = params.detect();
    if (detection.confidence === 'high' && detection.command) {
      return { source: 'detected', commands: [detection.command], detection };
    }
    return { source: 'none', commands: [], detection };
  }
  return { source: 'none', commands: [] };
}
