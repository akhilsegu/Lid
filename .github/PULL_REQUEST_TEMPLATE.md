## Summary

<!-- Describe what this PR changes and why. Link related issues (e.g. Fixes #123). -->

## Type of Change

- [ ] Bug fix
- [ ] New feature
- [ ] Documentation / spec update
- [ ] Tests / security hardening
- [ ] Refactor / chore

## Safety Invariants Checklist

Confirm this PR preserves all 5 LID safety invariants (`AGENTS.md`):

- [ ] **No LLM Money Movement**: No unauthenticated caller or worker agent can directly write `RELEASE` to `escrow_ledger`.
- [ ] **Quarantined Submissions**: `inspectUntrustedSubmission` is never bypassed; downstream exports remain whitelisted and tagged `{ __untrustedData: true }`.
- [ ] **Scoped Per-Task Context**: No leaks of `principalPrivateNotes`, OTP secrets, or sibling task payloads.
- [ ] **Integer Minor-Unit Accounting**: No floating-point currency math; append-only triggers on `escrow_ledger` and `audit_events` remain intact.
- [ ] **Hard TTLs**: Claim and organization expiration invariants remain enforced.

## Verification

- [ ] `pnpm build` passes
- [ ] `pnpm typecheck` passes
- [ ] `pnpm test` passes (and new/updated tests cover this change)
- [ ] `pnpm demo` passes
