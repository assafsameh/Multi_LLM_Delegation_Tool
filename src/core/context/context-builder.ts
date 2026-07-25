import type { TaskContext } from '../providers/provider.js';
import { redactDeep } from './context-redactor.js';

export type RawContext = Omit<Partial<TaskContext>, 'objective'>;

/**
 * Assembles a focused common-capability context (FR-007) and redacts every field
 * before it can leave the orchestrator (FR-026). Only provided fields are included —
 * the whole repository is never sent.
 */
export function buildContext(objective: string, raw: RawContext = {}): TaskContext {
  const assembled: Record<string, unknown> = { objective };
  for (const [key, value] of Object.entries(raw)) {
    if (value !== undefined) assembled[key] = value;
  }
  return redactDeep(assembled) as TaskContext;
}
