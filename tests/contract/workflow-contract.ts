import { describe, it, expect } from 'vitest';
import type { WorkflowEngine } from '../../src/core/workflows/workflow-engine.js';
import type { WorkflowRegistry } from '../../src/core/workflows/workflow-registry.js';
import { CAPABILITY_TYPES } from './support/constants.js';

export interface WorkflowContractSetup {
  workflows: WorkflowRegistry;
  engine: WorkflowEngine;
  /** A workflow that is runnable end-to-end with the given provider. */
  runnableWorkflowId: string;
  providerId: string;
}

const VALID_STATUS = ['completed', 'failed', 'stopped', 'timed_out', 'cancelled'];
const VALID_STEP_STATUS = ['completed', 'skipped', 'failed', 'cancelled'];

/** Shared conformance suite for the workflow layer. */
export function runWorkflowContract(name: string, setup: () => WorkflowContractSetup): void {
  describe(`WorkflowContract: ${name}`, () => {
    it('every registered workflow definition is well-formed', () => {
      for (const def of setup().workflows.list()) {
        expect(def.id.length).toBeGreaterThan(0);
        expect(def.description.length).toBeGreaterThan(0);
        expect(def.steps.length).toBeGreaterThan(0);
        const ids = def.steps.map((s) => s.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const step of def.steps) {
          expect(CAPABILITY_TYPES).toContain(step.capabilityType);
          expect(step.capabilityId.length).toBeGreaterThan(0);
        }
      }
    });

    it('produces an advisory, structured result with valid statuses', async () => {
      const { engine, runnableWorkflowId, providerId } = setup();
      const res = await engine.run({ workflowId: runnableWorkflowId, providerId, objective: 'x' });
      expect(res.metadata.advisory).toBe(true);
      expect(VALID_STATUS).toContain(res.status);
      for (const step of res.steps) expect(VALID_STEP_STATUS).toContain(step.status);
    });

    it('fails transparently with WORKFLOW_NOT_FOUND for an unknown workflow', async () => {
      const { engine, providerId } = setup();
      await expect(engine.run({ workflowId: '__nope__', providerId, objective: 'x' })).rejects.toMatchObject({
        code: 'WORKFLOW_NOT_FOUND',
      });
    });
  });
}
