# Security Policy

Security is a foundational design goal of the **LID Protocol**, particularly around escrow ledger integrity, Principal authentication, prompt-injection quarantine, and Base Mainnet USDC settlement verification.

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.1.x` (`main`) | Yes |

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues, pull requests, or public discussions.

Instead, report vulnerabilities privately using **GitHub Private Vulnerability Reporting**:

1. Go to the **Security** tab of `https://github.com/lokesh1011/Lid`.
2. Click **Report a vulnerability** to open a private Security Advisory.
3. Include:
   - Affected component (`@lid/protocol`, `@lid/db`, `@lid/api`, `@lid/mcp`, `@lid/web`, or smart contracts)
   - Clear reproduction steps or proof-of-concept test case
   - Potential security impact (especially if any of the 5 Safety Invariants in `AGENTS.md` can be violated)
   - Suggested remediation, if you have one

## Response Timeline

- **Initial acknowledgment**: Within 48 hours
- **Triage & severity assessment**: Within 5 business days
- **Fix & coordinated disclosure**: We aim to ship patches promptly with regression tests in `tests/api-invariants.test.ts` and credit reporters in release notes (unless anonymity is requested).

## High-Priority Security Scope

We especially welcome responsible reports covering:
- Unauthorized `RELEASE` or `REFUND` writes to `escrow_ledger`
- Bypassing Principal authentication (`x-principal-token` or wallet signature verification)
- Base Mainnet USDC transaction replay or spoofed receipt verification
- Bypassing `inspectUntrustedSubmission` or leaking `principalPrivateNotes` / OTP secrets
- Violating append-only ledger/audit constraints or integer minor-unit accounting
