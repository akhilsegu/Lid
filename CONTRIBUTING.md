# Contributing to LID

Thank you for your interest in contributing to **LID** (`lokesh1011/Lid`) — the minimal, safety-first protocol for AI + human Role-DAG organizations, deterministic verification gates, and escrow accounting.

## 5-Minute Local Setup

### Prerequisites
- **Node.js** `>= 22.0.0`
- **pnpm** `>= 9.0.0` (CI uses `12.21.0`)

### Install, Build, and Test
```bash
git clone https://github.com/lokesh1011/Lid.git
cd Lid
pnpm install
pnpm build
pnpm typecheck
pnpm test
pnpm demo
```

### Run Locally
```bash
pnpm dev:api   # Hono REST API + Remote MCP (/mcp) on http://localhost:3001
pnpm dev:web   # Thin Web UI on http://localhost:5173
pnpm dev:mcp   # Stdio MCP server pointing at LID_API_URL
```

## Monorepo Architecture

| Workspace | Package | Responsibility |
| --- | --- | --- |
| `packages/protocol` | `@lid/protocol` | Zod schemas, Role-DAG compiler, integer minor-unit money math, quarantine/prompt-injection scanner |
| `packages/db` | `@lid/db` | Canonical 9-table SQLite & PostgreSQL schema, append-only triggers, transactional escrow ledger helpers |
| `packages/contracts` | `@lid/contracts` | Optional Solidity escrow contracts and Base Mainnet USDC helpers |
| `apps/api` | `@lid/api` | Hono REST API, deterministic verification gates, TTL/holdback sweeper, Remote HTTP `/mcp`, discovery endpoints |
| `apps/mcp` | `@lid/mcp` | Native MCP server exposing all 10 LID tools with full JSON Schemas and MCP `ToolAnnotations` |
| `apps/web` | `@lid/web` | Principal Budget & 1-Tap Approval Console, 1-Tap Worker Link, Wallet Connect |

## Non-Negotiable Safety Invariants

Every pull request **must** uphold all five invariants (see [`AGENTS.md`](./AGENTS.md) and [`docs/spec/lid-v01-spec.md`](./docs/spec/lid-v01-spec.md)):

1. **No LLM Money Movement**: Unauthenticated callers, worker agents, and LLM evaluations may never directly write `RELEASE` to `escrow_ledger`. Only deterministic backend gates (`requirePrincipalApproval === false`), matured undisputed holdbacks, or authenticated Principal 1-Tap approvals (`x-principal-token`, plus verified Base Mainnet `onChainTxHash` for `USDC`) may write `RELEASE`.
2. **Quarantined Submissions**: Never bypass `inspectUntrustedSubmission`. Downstream tasks may only receive whitelisted `exportFields` wrapped in `{ __untrustedData: true, ... }`.
3. **Scoped Per-Task Context**: Never leak `principalPrivateNotes`, `otp_hash`, `otp_salt`, `otp_principal_plaintext`, or sibling task payloads.
4. **Integer Minor-Unit Accounting**: Never introduce floating-point currency math. All monetary amounts are safe integer minor units (`BIGINT` cents) written inside ACID transactions with unique `idempotency_key` enforcement. Never remove append-only triggers on `escrow_ledger` or `audit_events`.
5. **Hard TTLs**: Claims and organizations must enforce hard `expires_at` bounds with automatic claim reopening and org auto-close/refund.

## Pull Request Workflow

1. Check open issues — look for [`good first issue`](https://github.com/lokesh1011/Lid/labels/good%20first%20issue) or [`help wanted`](https://github.com/lokesh1011/Lid/labels/help%20wanted).
2. Fork the repository and create a descriptive branch (`feat/...`, `fix/...`, `docs/...`, `test/...`).
3. Keep changes focused and add/update Vitest tests under `tests/`.
4. Verify all checks pass before opening your PR:
   ```bash
   pnpm build && pnpm typecheck && pnpm test && pnpm demo
   ```
5. Open a Pull Request filling out the PR template checklist.

## Great Areas for First Contributions

- **New deterministic verification gates** (e.g., regex/checksum/webhook/git-commit proof verifiers)
- **Additional client SDKs & examples** (Python, Go, LangChain, CrewAI, Claude Code / Cursor walkthroughs)
- **Prompt-injection & quarantine test vectors** in `tests/protocol.test.ts` and `tests/api-invariants.test.ts`
- **Role-DAG templates** (code review, security audit, field inspection, data labeling)
- **Documentation & protocol spec clarifications**

## Security Vulnerabilities

Please do **not** open a public GitHub issue for security bugs (especially escrow accounting, auth bypass, or prompt-injection escape vulnerabilities). Follow [`SECURITY.md`](./SECURITY.md) instead.
