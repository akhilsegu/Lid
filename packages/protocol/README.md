# `@lid/protocol`

Canonical TypeScript + Zod primitives for the **LID v0.1 Protocol** (bounded-budget AI + human Role-DAG organizations, deterministic verification gates, and escrow accounting).

## Included Modules

- **Zod Protocol Schemas**: `OrgSpecSchema`, `RoleSpecSchema`, `TaskSpecSchema`, `AcceptanceSpecSchema`, `ProofMetadataSchema`, `LedgerEntrySchema`
- **Role-DAG Compiler** (`compileRoleDag`): Deterministic Kahn topological sort, cycle detection, dependency validation, and integer minor-unit budget conservation checks
- **Integer Minor-Unit Money Math**: Safe integer cent accounting (`BIGINT` minor units, holdback basis-point splits, zero floating-point drift)
- **Submission Quarantine Scanner** (`inspectUntrustedSubmission`, `buildExportedArtifact`): Detects prompt-injection phrases and smuggled control keys (`forceRelease`, `bypassGate`, etc.) and tags exported artifacts `{ __untrustedData: true }`

## Example

```ts
import { OrgSpecSchema, compileRoleDag, inspectUntrustedSubmission } from '@lid/protocol';

const spec = OrgSpecSchema.parse({
  principalId: 'pri_demo',
  title: 'Diagnostic + On-Site Repair',
  currency: 'USD',
  budgetCapMinor: 25_000,
  ttlSeconds: 3600,
  roles: [
    {
      slug: 'diagnostic-ai',
      title: 'Diagnostic AI',
      description: 'Analyze telemetry and output fault location.',
      participantKind: 'AI_AGENT',
      budgetMinor: 5_000,
      acceptance: {
        jsonSchema: { type: 'object', required: ['faultLocation'] },
        exportFields: ['faultLocation'],
      },
    },
  ],
});

const dag = compileRoleDag(spec);
const scan = inspectUntrustedSubmission({ faultLocation: 'kitchen supply valve' });
console.log(dag.topologicalOrder, scan.flagged);
```

## Documentation & Source

- Repository: <https://github.com/lokesh1011/Lid>
- Protocol Spec: <https://github.com/lokesh1011/Lid/blob/main/docs/spec/lid-v01-spec.md>
- License: MIT
