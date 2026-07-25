import type { Severity, FindingCategory } from '../capabilities/types.js';

/** A single normalized review finding (FR-022). Native metadata preserved separately. */
export interface Finding {
  severity: Severity;
  category: FindingCategory;
  message: string;
  location?: string;
  nativeMetadata?: unknown;
}
