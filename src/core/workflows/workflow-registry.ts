import { OrchestratorError } from '../errors/orchestrator-error.js';
import type { WorkflowDefinition } from './workflow.js';

/** Central registry of workflow definitions (code-defined, like capabilities). */
export class WorkflowRegistry {
  private readonly workflows = new Map<string, WorkflowDefinition>();

  register(definition: WorkflowDefinition): void {
    if (this.workflows.has(definition.id)) {
      throw new OrchestratorError(
        'INVALID_CONFIGURATION',
        `Workflow '${definition.id}' is already registered`,
      );
    }
    if (definition.steps.length === 0) {
      throw new OrchestratorError('INVALID_CONFIGURATION', `Workflow '${definition.id}' has no steps`);
    }
    const ids = definition.steps.map((s) => s.id);
    if (new Set(ids).size !== ids.length) {
      throw new OrchestratorError(
        'INVALID_CONFIGURATION',
        `Workflow '${definition.id}' has duplicate step ids`,
      );
    }
    this.workflows.set(definition.id, definition);
  }

  get(id: string): WorkflowDefinition | undefined {
    return this.workflows.get(id);
  }

  list(): WorkflowDefinition[] {
    return [...this.workflows.values()];
  }

  require(id: string): WorkflowDefinition {
    const def = this.workflows.get(id);
    if (!def) throw new OrchestratorError('WORKFLOW_NOT_FOUND', `Unknown workflow '${id}'`);
    return def;
  }
}
