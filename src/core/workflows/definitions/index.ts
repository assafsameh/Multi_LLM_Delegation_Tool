import type { WorkflowRegistry } from '../workflow-registry.js';
import { rescueWorkflow } from './rescue.js';

/**
 * Registers the built-in generic workflow definitions. `handoff` is not a
 * WorkflowDefinition — it has specialized achieved-mode semantics and is handled by the
 * HandoffEngine — so it is not registered here.
 */
export function registerBuiltinWorkflows(registry: WorkflowRegistry): void {
  registry.register(rescueWorkflow);
}
