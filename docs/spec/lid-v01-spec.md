# LID v0.1 Protocol Specification

**Minimal Agent-First Organization, Role-DAG, Deterministic Verification & Escrow Protocol**

Version: `0.1.0`  
Status: `Draft / Reference Implementation`

---

## 1. Purpose & Design Philosophy

LID (Lightweight Instant Delegation) enables a **Principal** (human or business) to spin up a temporary, budget-capped **Organization** composed of heterogeneous AI agents and verified human workers organized as a **Role-DAG**, settle payouts through an **append-only integer minor-unit escrow ledger**, and automatically dissolve & refund unused escrow when work completes or TTL expires.

LID is explicitly designed around a zero-trust agent execution boundary:

> **LLMs propose work and structure; deterministic backend engines and explicit Principal approvals move money.**

---

## 2. Mandatory Safety Invariants

Every conforming LID v0.1 implementation MUST enforce five non-negotiable invariants:

| # | Invariant | Enforcement Mechanism |
|---|---|---|
| **1** | **LLMs never move money directly** | Only (a) deterministic backend verification gates (when `requirePrincipalApproval = false`), (b) matured holdback sweeper (when undisputed), or (c) explicit Principal-authenticated 1-Tap approval (`x-principal-token` verified via constant-time hash comparison) may append `RELEASE` to `escrow_ledger`. Any unauthorized approval attempt fails closed with `403 FORBIDDEN` and appends a `SECURITY_ALERT` to `audit_events`. |
| **2** | **Submissions are quarantined as untrusted input** | Every submission is stored as untrusted data with a canonical SHA-256 `content_hash`, scanned deterministically for prompt-injection phrases and smuggled control keys (`forceRelease`, `bypassGate`, `overrideApproval`, `ledgerAction`, etc.), and rejected if suspicious. Verified downstream exports are wrapped in an explicit `{ __untrustedData: true, ... }` envelope. |
| **3** | **Scoped per-task context only** | Open task discovery (`GET /v1/tasks/open`), scoped task lookup (`GET /v1/tasks/:id`), and 1-Tap Worker Links (`GET /v1/worker-links/:token`) expose ONLY that task's `scopedInput`, whitelisted `exportFields` from completed upstream tasks, `acceptance`, and payout/TTL terms. Principal private notes, secret OTPs, and sibling roles' private payloads are strictly redacted. |
| **4** | **Integer minor-unit (`BIGINT` cents) accounting with unique `idempotency_key`** | All monetary amounts are strictly positive safe integers in minor units (`BIGINT CHECK (amount_minor > 0)`). Every ledger write runs inside an ACID `BEGIN IMMEDIATE` transaction enforcing `UNIQUE(idempotency_key)` and exact conservation. SQLite triggers physically reject any `UPDATE` or `DELETE` on `escrow_ledger` and `audit_events`. |
| **5** | **Hard TTLs on claims & organizations with automatic reopen/refund** | Every claim has a bounded `expires_at <= org.expires_at`. Expired claims automatically transition to `EXPIRED` and reopen the task to `OPEN`. Expired organizations automatically transition to `EXPIRED`, cancel unfinished tasks, and append a `REFUND` entry for `availableEscrowMinor`. |

---

## 3. Canonical Protocol Schemas (`lid-protocol`)

All protocol boundaries are validated via Zod schemas in `packages/protocol/src/schemas.ts`:

- **`OrgSpec`** — Declares `principalId`, `title`, `currency` (ISO-4127), `budgetCapMinor`, `ttlSeconds`, `autoCloseOnComplete`, optional `principalPrivateNotes`, and `roles: RoleSpec[]`.
- **`RoleSpec`** — Declares `slug` (kebab-case), `participantKind` (`AI_AGENT | HUMAN_WORKER`), `requiredCapabilities`, `dependsOn` (upstream role slugs), `budgetMinor`, `claimTtlSeconds`, `taskPayload`, and `acceptance: AcceptanceSpec`.
- **`TaskSpec`** — Compiled task materialized from a `RoleSpec`, carrying strictly scoped `scopedInput` and `upstreamArtifacts` (`__untrustedData: true`).
- **`AcceptanceSpec`** — Deterministic verification specification combining:
  - `jsonSchema`: Draft-07 JSON Schema evaluated via Ajv.
  - `geoOtp`: Target coordinates, `maxDistanceMeters` (Haversine), `maxLocationAgeSeconds`, `requirePhotoProof`, `requireOtp`.
  - `holdback`: `{ bps: 1..9999, durationSeconds }` exact integer split (`holdbackMinor = floor(payoutMinor * bps / 10000)`).
  - `requirePrincipalApproval`: When `true`, funds stop at `AWAITING_PRINCIPAL_APPROVAL` until explicit Principal 1-Tap approval.
  - `exportFields`: Whitelist of top-level keys exported to downstream dependent roles.
- **`ProofMetadata`** — Structured verification evidence (`geo`, `otpCode`, `photos[]` with 64-char SHA-256 digests, `externalRef`).
- **`LedgerEntry`** — Immutable minor-unit escrow ledger entry (`LOCK`, `RELEASE`, `HOLDBACK`, `REFUND`, `DISPUTE_HOLD`).

---

## 4. Role-DAG Compilation Rules

On `POST /v1/orgs`, the backend compiles the Role-DAG deterministically (`compileRoleDag`):

1. Role slugs must be unique within the organization.
2. Every slug in `dependsOn` must exist in `roles`; self-dependencies are rejected.
3. Kahn's topological sort must visit all roles; any cycle fails with `400 DAG_CYCLE_DETECTED`.
4. Budget conservation: $\sum \text{role.budgetMinor} \le \text{org.budgetCapMinor} \le \text{principal.remainingCapMinor}$. Any excess buffer (`contingencyMinor`) remains locked in escrow and is automatically refunded on org completion/close.
5. Root roles (`dependsOn.length === 0`) initialize as `OPEN`; dependent roles initialize as `BLOCKED`.
6. Roles with `geoOtp.requireOtp = true` generate a 6-digit CSPRNG OTP stored as a salted SHA-256 hash (`otp_salt`, `otp_hash`) and revealed exclusively on Principal-authenticated org views.

---

### Task Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> BLOCKED : dependent role (dependsOn not all complete)
    [*] --> OPEN : root role (no dependencies)
    BLOCKED --> OPEN : upstream task completes & unlocks
    OPEN --> CLAIMED : POST /v1/tasks/:id/claim
    CLAIMED --> OPEN : claim expires (EXPIRED) / released
    CLAIMED --> AWAITING_PRINCIPAL_APPROVAL : submission passes deterministic gates, requirePrincipalApproval = true
    CLAIMED --> COMPLETED : submission passes deterministic gates, requirePrincipalApproval = false (auto-release)
    AWAITING_PRINCIPAL_APPROVAL --> COMPLETED : Principal 1-Tap approval (x-principal-token)
    AWAITING_PRINCIPAL_APPROVAL --> CANCELLED : Principal rejects submission
    OPEN --> CANCELLED : org close / task cancelled
    OPEN --> EXPIRED : org TTL expires
    CLAIMED --> EXPIRED : org TTL expires
    AWAITING_PRINCIPAL_APPROVAL --> EXPIRED : org TTL expires
    COMPLETED --> [*]
    CANCELLED --> [*]
    EXPIRED --> [*]
```

> **Note:** LLMs never write `RELEASE` directly. Only deterministic backend gates (when `requirePrincipalApproval = false`), matured holdback sweeper (when undisputed), or explicit Principal-authenticated 1-Tap approval may append `RELEASE` to `escrow_ledger`.

## 5. Relational Data Model (`@lid/db` — 9 Tables)

1. `principals` — Principal identity, hard `budget_cap_minor`, salted SHA-256 `auth_token_hash`.
2. `participants` — Registered `AI_AGENT` and `HUMAN_WORKER` actors with capability lists.
3. `organizations` — Temporary org metadata, compiled `dag_order_json`, status, hard `expires_at`.
4. `roles` — Compiled Role-DAG nodes with depth, dependencies, budgets, and acceptance specs.
5. `tasks` — Materialized executable task instances, scoped inputs, upstream artifacts, worker link token, hashed OTP.
6. `claims` — Time-bounded exclusive task locks (`ACTIVE | RELEASED | EXPIRED | COMPLETED`).
7. `submissions` — Quarantined untrusted submissions with `content_hash`, `quarantine_flags_json`, and deterministic `gate_result_json`.
8. `escrow_ledger` — Append-only minor-unit accounting log (UPDATE/DELETE blocked via DB triggers).
9. `audit_events` — Append-only protocol & security event log (UPDATE/DELETE blocked via DB triggers).

---

## 6. Minor-Unit Escrow Ledger Accounting

All balances for an organization are derived purely from summing `escrow_ledger`:

$$\text{lockedMinor} = \text{releasedMinor} + \text{holdbackHeldMinor} + \text{disputedMinor} + \text{refundedMinor} + \text{availableEscrowMinor}$$

### Entry Semantics

- **`LOCK`**: Locks `org.budgetCapMinor` at org creation.
- **`RELEASE`** (`parent_entry_id = NULL`): Pays participant from `availableEscrowMinor`.
- **`HOLDBACK`**: Moves holdback portion from `availableEscrowMinor` into `holdbackHeldMinor` with a `holdback_release_at` timestamp.
- **`RELEASE`** (`parent_entry_id = <holdbackId>`): Moves matured undisputed holdback from `holdbackHeldMinor` to `releasedMinor`.
- **`DISPUTE_HOLD`** (`parent_entry_id = <holdbackId>` or `NULL`): Freezes holdback or available escrow into `disputedMinor`, preventing automatic sweeper release.
- **`REFUND`**: Returns remaining `availableEscrowMinor` (never active holdbacks or disputed funds) back to the Principal on org close/completion/expiry.

---

### Escrow Ledger Flow

```mermaid
flowchart TD
    A[Org Created] -->|LOCK budgetCapMinor| B[availableEscrowMinor += budgetCapMinor]
    B --> C{Task Submitted}
    C -->|Deterministic gates FAIL| D[REJECTED - 0 cents moved]
    C -->|Gates pass, requirePrincipalApproval = true| E[AWAITING_PRINCIPAL_APPROVAL - 0 cents moved]
    C -->|Gates pass, requirePrincipalApproval = false| F[VERIFIED]
    F -->|RELEASE payoutMinor| G[releasedMinor += payoutMinor]
    F -->|HOLDBACK holdbackMinor| H[holdbackHeldMinor += holdbackMinor]
    E -->|Principal 1-Tap approve| F
    E -->|Principal rejects| I[CANCELLED - 0 cents moved]
    H -->|holdback matures, undisputed| J[RELEASE parent=holdbackId]
    J --> G
    H -->|DISPUTE_HOLD| K[disputedMinor += holdbackMinor]
    K -->|dispute resolved| L[RELEASE or REFUND]
    B -->|Org close / complete / expire| M[REFUND availableEscrowMinor]
    M --> N[refundedMinor += availableEscrowMinor]
    N --> O[Org CLOSED/EXPIRED]
```

> **Safety Invariant #1:** LLMs never move money directly. Only (a) deterministic backend verification gates, (b) matured holdback sweeper, or (c) explicit Principal 1-Tap approval may append `RELEASE`.

## 7. Deterministic Verification Gate Pipeline

When `POST /v1/tasks/:id/submit` executes:

1. **Quarantine Inspection**: Computes canonical SHA-256 `contentHash` and scans recursively for prompt-injection patterns and smuggled control keys. Any hit logs `SUBMISSION_INJECTION_DETECTED` (`SECURITY_ALERT`) and fails `QUARANTINE_INTEGRITY`.
2. **JSON Schema Gate** (if configured): Validates `payload` deterministically with Ajv.
3. **Geo + Photo + OTP Gate** (if configured):
   - Verifies Haversine distance $\le \text{maxDistanceMeters}$ and GPS timestamp freshness.
   - Verifies photo proof count $\ge 1$ and valid SHA-256 digests.
   - Verifies `otpCode` via constant-time `timingSafeEqual` against salted SHA-256 hash.
4. **Decision**:
   - Any deterministic failure $\rightarrow$ `REJECTED` (`0` cents moved).
   - All deterministic gates pass AND `requirePrincipalApproval = true` $\rightarrow$ `AWAITING_PRINCIPAL_APPROVAL` (`0` cents moved until explicit Principal 1-Tap approval).
   - All deterministic gates pass AND `requirePrincipalApproval = false` $\rightarrow$ `VERIFIED`, atomic `RELEASE` (+ optional `HOLDBACK`), downstream DAG tasks unlocked with whitelisted untrusted artifacts.

---

## 8. REST API & MCP Surface

### REST API (`apps/api`)
- `POST /v1/principals`, `GET /v1/principals/:id`, `PATCH /v1/principals/:id/budget`
- `POST /v1/participants`, `GET /v1/participants`, `GET /v1/participants/:id`
- `POST /v1/orgs`, `GET /v1/orgs`, `GET /v1/orgs/:id`, `GET /v1/orgs/:id/ledger`, `GET /v1/orgs/:id/audit`, `POST /v1/orgs/:id/close`
- `GET /v1/tasks/open`, `GET /v1/tasks/:id`, `GET /v1/worker-links/:token`
- `POST /v1/tasks/:id/claim`, `POST /v1/claims/:id/release`
- `POST /v1/tasks/:id/submit`
- `POST /v1/tasks/:id/approve`, `POST /v1/tasks/:id/reject`, `POST /v1/tasks/:id/dispute`
- `POST /v1/maintenance/sweep`, `POST /v1/maintenance/seed-burst-pipe`

### MCP Tools (`apps/mcp`)
- `create_org`
- `get_org`
- `list_open_tasks`
- `claim_task`
- `submit_task`
- `approve_task` *(requires Principal secret token — fails closed for untrusted agents)*
- `close_org`
