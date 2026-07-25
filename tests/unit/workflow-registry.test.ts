import { describe, it, expect } from 'vitest';
import { WorkflowRegistry } from '../../src/core/workflows/workflow-registry.js';
import type { WorkflowDefinition } from '../../src/core/workflows/workflow.js';
import { OrchestratorError } from '../../src/core/errors/orchestrator-error.js';

const demo: WorkflowDefinition = {
  id: 'demo',
  description: 'demo workflow',
  steps: [
    { id: 's1', capabilityType: 'common', capabilityId: 'review', prepare: (ctx) => ({ objective: ctx.objective }) },
  ],
};

describe('WorkflowRegistry', () => {
  it('registers and retrieves a workflow by id', () => {
    const reg = new WorkflowRegistry();
    reg.register(demo);
    expect(reg.get('demo')?.id).toBe('demo');
    expect(reg.list().map((w) => w.id)).toEqual(['demo']);
  });

  it('rejects duplicate workflow ids', () => {
    const reg = new WorkflowRegistry();
    reg.register(demo);
    expect(() => reg.register(demo)).toThrow(OrchestratorError);
  });

  it('rejects a workflow with no steps or duplicate step ids', () => {
    const reg = new WorkflowRegistry();
    expect(() => reg.register({ id: 'empty', description: 'x', steps: [] })).toThrow(OrchestratorError);
    expect(() =>
      reg.register({
        id: 'dup',
        description: 'x',
        steps: [
          { id: 'a', capabilityType: 'common', capabilityId: 'review', prepare: () => ({}) },
          { id: 'a', capabilityType: 'common', capabilityId: 'challenge', prepare: () => ({}) },
        ],
      }),
    ).toThrow(OrchestratorError);
  });

  it('require() throws WORKFLOW_NOT_FOUND for an unknown workflow', () => {
    const reg = new WorkflowRegistry();
    try {
      reg.require('nope');
      throw new Error('should throw');
    } catch (e) {
      expect((e as OrchestratorError).code).toBe('WORKFLOW_NOT_FOUND');
    }
  });
});
