# Contract: Orchestrator Result Envelope

All capabilities — common and native — return the same envelope. Common fields are normalized; native
richness is preserved alongside, never destroyed (FR-021).

```ts
interface OrchestratorResult {
  taskId: string;
  provider: string;
  capabilityType: 'common' | 'native';
  capabilityId: string;
  status: TaskStatus;
  summary?: string;
  findings?: Finding[];                 // common capabilities normalize into these
  nativeResult?: unknown;              // native payload preserved verbatim
  metadata?: {
    execution: ExecutionIdentity;      // host, primaryAgent, provider, independent
    durationMs: number;
    providerStatus?: unknown;          // richer native status preserved separately
    retries?: number;
    advisory: true;                    // always advisory (FR-028)
  };
}

interface Finding {
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  category:
    | 'correctness' | 'security' | 'architecture' | 'design' | 'maintainability'
    | 'performance' | 'testing' | 'regression' | 'configuration' | 'unknown';
  message: string;
  location?: string;
  nativeMetadata?: unknown;            // provider-native review metadata, preserved
}
```

## Rules

- Common capabilities (`review`/`challenge`/`delegate`/`consult`) → populate `summary` + `findings`.
- Native capabilities → populate `summary` + `nativeResult`; `findings` optional.
- `metadata.advisory` is always `true`; consumers Accept / Reject / Verify (FR-028, SC-009).
- Provider-native status/metadata is preserved under `providerStatus` / `nativeMetadata`, never
  destructively normalized (FR-024).
