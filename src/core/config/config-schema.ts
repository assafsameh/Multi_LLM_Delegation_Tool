import { z } from 'zod';

/** Orchestrator configuration schema (FR-031). Secrets are never inline. */
export const ConfigSchema = z.object({
  providers: z.record(
    z.string(),
    z.object({ enabled: z.boolean(), timeoutMs: z.number().int().positive().optional() }),
  ),
  defaults: z
    .object({
      review: z.string().optional(),
      challenge: z.string().optional(),
      delegate: z.string().optional(),
      consult: z.string().optional(),
    })
    .default({}),
  nativeCapabilities: z
    .record(
      z.string(),
      z.record(
        z.string(),
        z.object({ enabled: z.boolean(), timeoutMs: z.number().int().positive().optional() }),
      ),
    )
    .default({}),
  timeouts: z
    .object({
      foregroundMs: z.number().int().positive().default(5 * 60_000),
      backgroundMs: z.number().int().positive().default(30 * 60_000),
    })
    .default({ foregroundMs: 5 * 60_000, backgroundMs: 30 * 60_000 }),
  concurrency: z
    .object({
      maxConcurrent: z.number().int().positive().default(4),
      providerLimits: z.record(z.string(), z.number().int().positive()).optional(),
    })
    .default({ maxConcurrent: 4 }),
  rescueVerification: z
    .object({
      commands: z.array(z.string()).default([]),
      required: z.boolean().optional(),
    })
    .optional(),
});

export type OrchestratorConfig = z.infer<typeof ConfigSchema>;
