/** Core enumerations shared across the orchestrator (data-model.md). */

export type CapabilityType = 'common' | 'native';

export const COMMON_CAPABILITY_IDS = ['review', 'challenge', 'delegate', 'consult'] as const;
export type CommonCapabilityId = (typeof COMMON_CAPABILITY_IDS)[number];

export const ACCESS_MODES = ['read-only', 'propose-changes', 'workspace-write'] as const;
export type AccessMode = (typeof ACCESS_MODES)[number];

export type ExecutionMode = 'foreground' | 'background';

export const TASK_STATUSES = [
  'created',
  'validated',
  'queued',
  'running',
  'completed',
  'failed',
  'timed_out',
  'cancelled',
  // Recovery-only: set by durable startup recovery, never by the live TaskManager.
  'interrupted',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const STABILITIES = ['stable', 'experimental', 'deprecated'] as const;
export type Stability = (typeof STABILITIES)[number];

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const FINDING_CATEGORIES = [
  'correctness',
  'security',
  'architecture',
  'design',
  'maintainability',
  'performance',
  'testing',
  'regression',
  'configuration',
  'unknown',
] as const;
export type FindingCategory = (typeof FINDING_CATEGORIES)[number];
