import { apiRequest, escapeHtml, formatCents } from '../api.js';

export interface PrincipalSession {
  principalId: string;
  principalAuthToken: string;
  orgId: string;
  plumberParticipantId?: string;
  plumberWorkerLinkToken?: string;
  samplePhotoSha256?: string;
}

interface OrgTask {
  id: string;
  roleSlug: string;
  title: string;
  description: string;
  participantKind: string;
  dependsOn: string[];
  status: string;
  payoutMinor: number;
  currency: string;
  workerLinkToken?: string | null;
  principalOtpCode?: string | null;
  acceptance: {
    requirePrincipalApproval: boolean;
    holdback?: { bps: number; durationSeconds: number };
    geoOtp?: { targetLat: number; targetLng: number; maxDistanceMeters: number };
  };
  submissions?: Array<{
    id: string;
    participantId: string;
    status: string;
    untrustedPayload: Record<string, unknown>;
    proofMetadata: Record<string, unknown>;
    contentHash: string;
    quarantineFlags: string[];
    gateResult: {
      decision: string;
      checks: Array<{ gate: string; passed: boolean; reason: string }>;
    };
    submittedAt: string;
  }>;
}

interface OrgDetailResponse {
  organization: {
    id: string;
    principalId: string;
    title: string;
    description: string;
    currency: string;
    budgetCapMinor: number;
    status: string;
    expiresAt: string;
    dagOrder: string[];
    principalPrivateNotes?: string | null;
    tasks: OrgTask[];
    balances: {
      lockedMinor: number;
      releasedMinor: number;
      holdbackHeldMinor: number;
      disputedMinor: number;
      refundedMinor: number;
      availableEscrowMinor: number;
      balanced: boolean;
    };
    ledger: Array<{
      id: string;
      entryType: string;
      amountMinor: number;
      currency: string;
      actorType: string;
      actorId: string;
      idempotencyKey: string;
      reason: string;
      createdAt: string;
    }>;
    auditEvents: Array<{
      id: string;
      eventType: string;
      severity: string;
      actorType: string;
      actorId: string;
      details: Record<string, unknown>;
      createdAt: string;
    }>;
  };
}

interface PrincipalDetailResponse {
  principal: {
    id: string;
    name: string;
    budgetCapMinor: number;
    currency: string;
  };
  budgetSummary: {
    budgetCapMinor: number;
    committedMinor: number;
    activeLockedMinor: number;
    totalReleasedMinor: number;
    totalRefundedMinor: number;
    remainingCapMinor: number;
  };
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'COMPLETED':
    case 'APPROVED':
    case 'VERIFIED':
    case 'RELEASE':
      return 'badge-completed';
    case 'OPEN':
      return 'badge-open';
    case 'AWAITING_PRINCIPAL_APPROVAL':
    case 'CLAIMED':
    case 'HOLDBACK':
      return 'badge-awaiting';
    case 'REJECTED':
    case 'DISPUTE_HOLD':
    case 'SECURITY_ALERT':
      return 'badge-rejected';
    default:
      return 'badge-blocked';
  }
}

export async function renderPrincipalView(
  container: HTMLElement,
  session: PrincipalSession | null,
  callbacks: {
    onSeedDemo: () => Promise<void>;
    onOpenWorkerLink: (token: string) => void;
    onRefresh: () => Promise<void>;
  },
) {
  if (!session) {
    container.innerHTML = `
      <main class="shell">
        <div class="panel empty-state">
          <h2>Principal Budget &amp; 1-Tap Approval Console</h2>
          <p>
            Launch the <strong>Burst Pipe Fix &amp; Insurance Claim ($650 cap)</strong> scenario to
            inspect the live 3-role DAG, blocked prompt-injection &amp; missing-OTP attack,
            minor-unit escrow ledger, and 1-Tap Principal approval flow.
          </p>
          <button id="btn-empty-seed" class="btn btn-primary" type="button">
            Launch Burst Pipe Demo ($650 Cap)
          </button>
        </div>
      </main>
    `;
    container.querySelector('#btn-empty-seed')?.addEventListener('click', () => {
      void callbacks.onSeedDemo();
    });
    return;
  }

  let noticeHtml = '';
  try {
    const [principalRes, orgRes] = await Promise.all([
      apiRequest<PrincipalDetailResponse>('GET', `/v1/principals/${encodeURIComponent(session.principalId)}`),
      apiRequest<OrgDetailResponse>('GET', `/v1/orgs/${encodeURIComponent(session.orgId)}`, {
        principalToken: session.principalAuthToken,
      }),
    ]);

    const { principal, budgetSummary } = principalRes;
    const org = orgRes.organization;
    const pendingTasks = org.tasks.filter((t) => t.status === 'AWAITING_PRINCIPAL_APPROVAL');

    container.innerHTML = `
      <main class="shell">
        <div class="page-header">
          <div>
            <h1>${escapeHtml(org.title)}</h1>
            <p>
              Principal: <strong>${escapeHtml(principal.name)}</strong>
              &middot; Org <span class="mono">${escapeHtml(org.id)}</span>
              &middot; <span class="badge ${statusBadgeClass(org.status)}">${escapeHtml(org.status)}</span>
            </p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button id="btn-refresh-console" class="btn" type="button">Refresh State</button>
            <button id="btn-run-sweep" class="btn" type="button">Run TTL / Holdback Sweep</button>
            ${
              org.status === 'ACTIVE'
                ? `<button id="btn-close-org" class="btn btn-danger" type="button">Close Org &amp; Refund</button>`
                : ''
            }
          </div>
        </div>

        <div id="console-feedback">${noticeHtml}</div>

        <section class="metrics-grid" aria-label="Principal and Organization Escrow Metrics">
          <div class="metric-card">
            <div class="metric-label">Principal Cap</div>
            <div class="metric-value">${formatCents(budgetSummary.budgetCapMinor, org.currency)}</div>
            <div class="metric-note">Remaining: <span class="mono">${formatCents(budgetSummary.remainingCapMinor, org.currency)}</span></div>
          </div>
          <div class="metric-card">
            <div class="metric-label">Org Escrow Locked</div>
            <div class="metric-value">${formatCents(org.balances.lockedMinor, org.currency)}</div>
            <div class="metric-note">Balanced: <span class="mono">${org.balances.balanced ? 'EXACT' : 'ERR'}</span></div>
          </div>
          <div class="metric-card">
            <div class="metric-label">Released</div>
            <div class="metric-value" style="color:var(--accent-emerald)">${formatCents(org.balances.releasedMinor, org.currency)}</div>
            <div class="metric-note">Verified &amp; paid out</div>
          </div>
          <div class="metric-card">
            <div class="metric-label">Holdback Held</div>
            <div class="metric-value" style="color:var(--accent-amber)">${formatCents(org.balances.holdbackHeldMinor, org.currency)}</div>
            <div class="metric-note">Disputed: <span class="mono">${formatCents(org.balances.disputedMinor, org.currency)}</span></div>
          </div>
          <div class="metric-card">
            <div class="metric-label">Available / Refunded</div>
            <div class="metric-value">${formatCents(org.balances.availableEscrowMinor, org.currency)}</div>
            <div class="metric-note">Refunded: <span class="mono">${formatCents(org.balances.refundedMinor, org.currency)}</span></div>
          </div>
        </section>

        ${
          pendingTasks.length > 0
            ? `
          <section class="panel" aria-label="Pending 1-Tap Principal Approvals">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">Pending 1-Tap Principal Approvals (${pendingTasks.length})</h2>
                <p class="panel-sub">Deterministic gates passed. Funds stay locked until you explicitly tap Approve.</p>
              </div>
            </div>
            ${pendingTasks
              .map((task) => {
                const sub = task.submissions?.find((s) => s.status === 'AWAITING_PRINCIPAL_APPROVAL');
                if (!sub) return '';
                const holdbackBps = task.acceptance.holdback?.bps ?? 0;
                const holdbackMinor = Math.floor((task.payoutMinor * holdbackBps) / 10_000);
                const immediateMinor = task.payoutMinor - holdbackMinor;
                return `
                  <div style="border:1px solid var(--border-hairline);border-radius:var(--radius-md);padding:16px;margin-bottom:12px;background:var(--bg-subtle);">
                    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
                      <div>
                        <div class="mono" style="font-size:12px;color:var(--ink-muted);">${escapeHtml(task.roleSlug)} &middot; ${escapeHtml(task.id)}</div>
                        <h3 style="margin:3px 0 4px;font-size:16px;">${escapeHtml(task.title)}</h3>
                        <div style="font-size:13px;color:var(--ink-secondary);">
                          Release now: <strong class="mono">${formatCents(immediateMinor, org.currency)}</strong>
                          ${
                            holdbackMinor > 0
                              ? `&middot; Holdback (${holdbackBps / 100}%): <strong class="mono">${formatCents(holdbackMinor, org.currency)}</strong>`
                              : ''
                          }
                        </div>
                      </div>
                      <div style="display:flex;gap:8px;flex-wrap:wrap;">
                        <button class="btn btn-approve" data-approve-task="${escapeHtml(task.id)}" data-sub-id="${escapeHtml(sub.id)}" type="button">
                          1-Tap Approve &amp; Release
                        </button>
                        <button class="btn btn-danger" data-reject-task="${escapeHtml(task.id)}" data-sub-id="${escapeHtml(sub.id)}" type="button">
                          Reject &amp; Reopen
                        </button>
                      </div>
                    </div>

                    <div class="gate-list">
                      ${sub.gateResult.checks
                        .map(
                          (g) => `
                        <div class="gate-item">
                          <span><strong class="mono">${escapeHtml(g.gate)}</strong> &mdash; ${escapeHtml(g.reason)}</span>
                          <span class="badge ${g.passed ? 'badge-completed' : g.gate === 'PRINCIPAL_APPROVAL' ? 'badge-awaiting' : 'badge-rejected'}">
                            ${g.passed ? 'PASS' : g.gate === 'PRINCIPAL_APPROVAL' ? 'PENDING TAP' : 'FAIL'}
                          </span>
                        </div>
                      `,
                        )
                        .join('')}
                    </div>

                    <div class="quarantine-box">
                      <div class="quarantine-banner">
                        Quarantined Untrusted Worker Output &middot; SHA-256 ${escapeHtml(sub.contentHash.slice(0, 16))}...
                      </div>
                      <pre class="code-block">${escapeHtml(JSON.stringify(sub.untrustedPayload, null, 2))}</pre>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </section>
        `
            : ''
        }

        <section class="panel" aria-label="Compiled Role-DAG Pipeline">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Compiled Role-DAG Pipeline</h2>
              <p class="panel-sub">Topological order: <span class="mono">${escapeHtml(org.dagOrder.join(' -> '))}</span></p>
            </div>
          </div>

          <div class="dag-grid">
            ${org.tasks
              .map(
                (task, idx) => `
              <article class="dag-node">
                <div class="dag-node-top">
                  <div>
                    <div class="dag-step">STEP ${idx + 1} &middot; ${escapeHtml(task.participantKind)}</div>
                    <div class="dag-role-title">${escapeHtml(task.title)}</div>
                  </div>
                  <span class="badge ${statusBadgeClass(task.status)}">${escapeHtml(task.status)}</span>
                </div>

                <div style="font-size:13px;color:var(--ink-secondary);">${escapeHtml(task.description)}</div>

                <div class="dag-meta">
                  <span>Payout: <strong class="mono">${formatCents(task.payoutMinor, task.currency)}</strong></span>
                  ${
                    task.acceptance.holdback
                      ? `<span>Holdback: <strong class="mono">${task.acceptance.holdback.bps / 100}%</strong></span>`
                      : ''
                  }
                  <span>Deps: <span class="mono">${escapeHtml(task.dependsOn.length ? task.dependsOn.join(', ') : 'root')}</span></span>
                </div>

                ${
                  task.principalOtpCode
                    ? `
                  <div class="otp-box">
                    <div>
                      <div style="font-size:11px;font-weight:600;color:var(--ink-muted);text-transform:uppercase;">Principal-Only On-Site OTP</div>
                      <div class="otp-code">${escapeHtml(task.principalOtpCode)}</div>
                    </div>
                    ${
                      task.workerLinkToken
                        ? `<button class="btn btn-sm btn-primary" data-worker-token="${escapeHtml(task.workerLinkToken)}" type="button">Open 1-Tap Worker Link</button>`
                        : ''
                    }
                  </div>
                `
                    : task.workerLinkToken && task.status === 'OPEN'
                      ? `
                  <div>
                    <button class="btn btn-sm" data-worker-token="${escapeHtml(task.workerLinkToken)}" type="button">Open Scoped Task Link</button>
                  </div>
                `
                      : ''
                }

                ${
                  task.status === 'COMPLETED' && task.acceptance.holdback && org.balances.holdbackHeldMinor > 0
                    ? `
                  <div>
                    <button class="btn btn-sm btn-danger" data-dispute-task="${escapeHtml(task.id)}" type="button">
                      Place Dispute Hold on Holdback
                    </button>
                  </div>
                `
                    : ''
                }
              </article>
            `,
              )
              .join('')}
          </div>
        </section>

        <div class="split-2">
          <section class="panel" aria-label="Append-Only Minor-Unit Escrow Ledger">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">Append-Only Escrow Ledger</h2>
                <p class="panel-sub">Immutable integer minor-unit (BIGINT cents) entries with unique idempotency keys.</p>
              </div>
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Amount</th>
                    <th>Actor</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  ${org.ledger
                    .map(
                      (e) => `
                    <tr>
                      <td><span class="badge ${statusBadgeClass(e.entryType)}">${escapeHtml(e.entryType)}</span></td>
                      <td class="mono"><strong>${formatCents(e.amountMinor, e.currency)}</strong><div style="font-size:11px;color:var(--ink-muted);">${e.amountMinor} minor</div></td>
                      <td class="mono" style="font-size:12px;">${escapeHtml(e.actorType)}</td>
                      <td style="font-size:12px;color:var(--ink-secondary);">${escapeHtml(e.reason)}</td>
                    </tr>
                  `,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </section>

          <section class="panel" aria-label="Security and Protocol Audit Events">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">Security &amp; Audit Events</h2>
                <p class="panel-sub">Tracks quarantined injection detections, gate decisions, and approvals.</p>
              </div>
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Severity</th>
                    <th>Event</th>
                    <th>Actor</th>
                  </tr>
                </thead>
                <tbody>
                  ${org.auditEvents
                    .slice()
                    .reverse()
                    .map(
                      (ev) => `
                    <tr>
                      <td><span class="badge ${ev.severity === 'SECURITY_ALERT' ? 'badge-rejected' : ev.severity === 'WARN' ? 'badge-awaiting' : 'badge-blocked'}">${escapeHtml(ev.severity)}</span></td>
                      <td>
                        <div class="mono" style="font-size:12px;font-weight:600;">${escapeHtml(ev.eventType)}</div>
                        <div style="font-size:11px;color:var(--ink-muted);">${escapeHtml(JSON.stringify(ev.details).slice(0, 110))}</div>
                      </td>
                      <td class="mono" style="font-size:11px;color:var(--ink-secondary);">${escapeHtml(ev.actorType)}</td>
                    </tr>
                  `,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </main>
    `;

    const setFeedback = (type: 'success' | 'error' | 'info', msg: string) => {
      const box = container.querySelector('#console-feedback');
      if (box) {
        box.innerHTML = `<div class="alert alert-${type}">${escapeHtml(msg)}</div>`;
      }
    };

    container.querySelector('#btn-refresh-console')?.addEventListener('click', () => {
      void callbacks.onRefresh();
    });

    container.querySelector('#btn-run-sweep')?.addEventListener('click', async () => {
      try {
        const res = await apiRequest<{ report: Record<string, unknown> }>('POST', '/v1/maintenance/sweep');
        setFeedback('info', `Sweep complete: ${JSON.stringify(res.report)}`);
        await callbacks.onRefresh();
      } catch (err) {
        setFeedback('error', (err as Error).message);
      }
    });

    container.querySelector('#btn-close-org')?.addEventListener('click', async () => {
      try {
        await apiRequest('POST', `/v1/orgs/${encodeURIComponent(org.id)}/close`, {
          principalToken: session.principalAuthToken,
          body: { reason: 'Closed from Principal Console' },
        });
        await callbacks.onRefresh();
      } catch (err) {
        setFeedback('error', (err as Error).message);
      }
    });

    container.querySelectorAll<HTMLButtonElement>('[data-worker-token]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const token = btn.dataset.workerToken;
        if (token) callbacks.onOpenWorkerLink(token);
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-approve-task]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const taskId = btn.dataset.approveTask!;
        const submissionId = btn.dataset.subId;
        btn.disabled = true;
        try {
          await apiRequest('POST', `/v1/tasks/${encodeURIComponent(taskId)}/approve`, {
            principalToken: session.principalAuthToken,
            body: { submissionId, note: '1-Tap approved in Principal Console' },
          });
          await callbacks.onRefresh();
        } catch (err) {
          btn.disabled = false;
          setFeedback('error', (err as Error).message);
        }
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-reject-task]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const taskId = btn.dataset.rejectTask!;
        const submissionId = btn.dataset.subId;
        btn.disabled = true;
        try {
          await apiRequest('POST', `/v1/tasks/${encodeURIComponent(taskId)}/reject`, {
            principalToken: session.principalAuthToken,
            body: { submissionId, reason: 'Rejected by Principal in Console', reopenTask: true },
          });
          await callbacks.onRefresh();
        } catch (err) {
          btn.disabled = false;
          setFeedback('error', (err as Error).message);
        }
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-dispute-task]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const taskId = btn.dataset.disputeTask!;
        btn.disabled = true;
        try {
          await apiRequest('POST', `/v1/tasks/${encodeURIComponent(taskId)}/dispute`, {
            principalToken: session.principalAuthToken,
            body: { reason: 'Minor leak observed during warranty window' },
          });
          await callbacks.onRefresh();
        } catch (err) {
          btn.disabled = false;
          setFeedback('error', (err as Error).message);
        }
      });
    });
  } catch (err) {
    container.innerHTML = `
      <main class="shell">
        <div class="alert alert-error">${escapeHtml((err as Error).message)}</div>
        <button id="btn-retry-seed" class="btn btn-primary" type="button">Launch Fresh Burst Pipe Demo</button>
      </main>
    `;
    container.querySelector('#btn-retry-seed')?.addEventListener('click', () => {
      void callbacks.onSeedDemo();
    });
  }
}
