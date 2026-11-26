import {
  apiRequest,
  copyToClipboard,
  dollarsToMinor,
  escapeHtml,
  formatCents,
  formatTimeRemaining,
  showToast,
} from '../api.js';
import type { PrincipalSession } from '../state.js';

interface TrustSummary {
  trustScore: number;
  tier: 'TRUSTED' | 'VERIFIED' | 'NEW' | 'FLAGGED';
  completedTasks: number;
  injectionIncidents: number;
  averageRating: number | null;
  ratingCount: number;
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
  approvedParticipantId?: string | null;
  principalRating?: {
    rating: number;
    comment: string;
    participantId: string;
    createdAt: string;
  } | null;
  expiresAt: string;
  acceptance: {
    requirePrincipalApproval: boolean;
    minTrustScore?: number;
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
    participantReputation?: TrustSummary;
    gateResult: {
      decision: string;
      checks: Array<{ gate: string; passed: boolean; reason: string }>;
    };
    submittedAt: string;
  }>;
}

interface OrgSummary {
  id: string;
  title: string;
  status: string;
  budgetCapMinor: number;
  currency: string;
  createdAt: string;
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
      taskId: string | null;
      entryType: string;
      amountMinor: number;
      currency: string;
      actorType: string;
      actorId: string;
      idempotencyKey: string;
      reason: string;
      parentEntryId?: string | null;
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
  organizations: OrgSummary[];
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
    onSetSession: (session: PrincipalSession | null) => void;
    onSeedDemo: () => Promise<void>;
    onOpenWorkerLink: (token: string) => void;
    onNavigateCreateOrg: () => void;
    onRefresh: () => Promise<void>;
  },
) {
  if (!session) {
    renderPrincipalOnboarding(container, callbacks);
    return;
  }

  try {
    const principalRes = await apiRequest<PrincipalDetailResponse>(
      'GET',
      `/v1/principals/${encodeURIComponent(session.principalId)}`,
    );

    const { principal, budgetSummary, organizations } = principalRes;
    const activeOrgId =
      session.activeOrgId && organizations.some((o) => o.id === session.activeOrgId)
        ? session.activeOrgId
        : organizations[0]?.id;

    if (activeOrgId !== session.activeOrgId) {
      callbacks.onSetSession({ ...session, principalName: principal.name, activeOrgId });
    }

    const orgRes = activeOrgId
      ? await apiRequest<OrgDetailResponse>(
          'GET',
          `/v1/orgs/${encodeURIComponent(activeOrgId)}`,
          { principalToken: session.principalAuthToken },
        )
      : null;

    const org = orgRes?.organization ?? null;
    const pendingTasks = org ? org.tasks.filter((t) => t.status === 'AWAITING_PRINCIPAL_APPROVAL') : [];

    // Identify tasks with active unresolved DISPUTE_HOLD entries
    const disputedTaskIds = new Set<string>();
    if (org) {
      const disputeEntries = org.ledger.filter((e) => e.entryType === 'DISPUTE_HOLD');
      for (const d of disputeEntries) {
        const settled = org.ledger
          .filter((c) => c.parentEntryId === d.id)
          .reduce((sum, c) => sum + c.amountMinor, 0);
        if (d.amountMinor - settled > 0 && d.taskId) {
          disputedTaskIds.add(d.taskId);
        }
      }
    }

    container.innerHTML = `
      <main class="shell">
        <div class="account-bar">
          <div class="account-meta">
            <span><strong>${escapeHtml(principal.name)}</strong></span>
            <span class="mono" style="color:var(--ink-muted);font-size:12px;">${escapeHtml(principal.id)}</span>
            <span class="badge badge-completed">Cap: ${formatCents(budgetSummary.budgetCapMinor, principal.currency)}</span>
            <span style="color:var(--ink-secondary);font-size:12px;">
              Remaining: <strong class="mono">${formatCents(budgetSummary.remainingCapMinor, principal.currency)}</strong>
            </span>
          </div>
          <div class="account-controls">
            <button id="btn-edit-cap" class="btn btn-sm" type="button">Edit Cap</button>
            <button id="btn-copy-creds" class="btn btn-sm" type="button">Copy Token</button>
            <button id="btn-new-org" class="btn btn-sm btn-primary" type="button">+ New Organization</button>
            <button id="btn-sign-out" class="btn btn-sm btn-ghost" type="button">Sign Out</button>
          </div>
        </div>

        ${
          session.justCreated
            ? `
          <div class="alert alert-warn" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
            <div>
              <strong>Save your Principal Secret Token now.</strong>
              It authorizes 1-Tap approvals and escrow releases and is stored hashed on the server.
              <div class="mono" style="margin-top:4px;font-size:12px;">ID: ${escapeHtml(session.principalId)} &middot; Token: ${escapeHtml(session.principalAuthToken)}</div>
            </div>
            <div style="display:flex;gap:8px;">
              <button id="btn-banner-copy-token" class="btn btn-sm btn-primary" type="button">Copy Credentials</button>
              <button id="btn-dismiss-token-banner" class="btn btn-sm" type="button">Dismiss</button>
            </div>
          </div>
        `
            : ''
        }

        <div id="edit-cap-box" style="display:none;" class="panel">
          <div class="panel-header" style="margin-bottom:10px;">
            <h2 class="panel-title">Update Principal Budget Cap</h2>
          </div>
          <form id="form-edit-cap" style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;">
            <label class="field" style="max-width:220px;">
              New Budget Cap (${escapeHtml(principal.currency)})
              <input id="input-new-cap" type="number" min="1" step="0.01" value="${(budgetSummary.budgetCapMinor / 100).toFixed(2)}" required />
            </label>
            <button class="btn btn-primary" type="submit">Save Cap</button>
            <button id="btn-cancel-cap" class="btn" type="button">Cancel</button>
          </form>
        </div>

        <div id="console-feedback"></div>

        ${
          organizations.length === 0
            ? `
          <section class="panel" style="text-align:center;padding:44px 20px;">
            <h2 style="margin:0 0 8px;">No Organizations Yet</h2>
            <p style="margin:0 auto 20px;max-width:500px;color:var(--ink-secondary);font-size:14px;">
              Create your first Role-DAG Organization from a template or custom roles, lock your
              escrow cap, and dispatch AI agents or verified human workers.
            </p>
            <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">
              <button id="btn-first-org" class="btn btn-primary" type="button">+ Create Organization</button>
              <button id="btn-seed-empty-acct" class="btn" type="button">Launch Burst Pipe Demo ($650)</button>
            </div>
          </section>
        `
            : org
              ? `
          <div class="page-header">
            <div>
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px;">
                <select id="select-org" aria-label="Select Organization" style="width:auto;min-width:260px;font-weight:600;">
                  ${organizations
                    .map(
                      (o) => `
                    <option value="${escapeHtml(o.id)}" ${o.id === org.id ? 'selected' : ''}>
                      ${escapeHtml(o.title)} (${escapeHtml(o.status)} &middot; ${formatCents(o.budgetCapMinor, o.currency)})
                    </option>
                  `,
                    )
                    .join('')}
                </select>
                <span class="badge ${statusBadgeClass(org.status)}">${escapeHtml(org.status)}</span>
                <span class="mono" style="font-size:12px;color:var(--ink-muted);">
                  TTL: ${escapeHtml(formatTimeRemaining(org.expiresAt))}
                </span>
              </div>
              <h1>${escapeHtml(org.title)}</h1>
              <p>${escapeHtml(org.description || `Organization ${org.id}`)}</p>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button id="btn-refresh-console" class="btn" type="button">Refresh</button>
              <button id="btn-run-sweep" class="btn" type="button">Run TTL / Holdback Sweep</button>
              ${
                org.status === 'ACTIVE'
                  ? `<button id="btn-close-org" class="btn btn-danger" type="button">Close &amp; Refund</button>`
                  : ''
              }
            </div>
          </div>

          <section class="metrics-grid" aria-label="Organization Escrow Metrics">
            <div class="metric-card">
              <div class="metric-label">Escrow Locked</div>
              <div class="metric-value">${formatCents(org.balances.lockedMinor, org.currency)}</div>
              <div class="metric-note">Ledger: <span class="mono">${org.balances.balanced ? 'EXACT' : 'ERR'}</span></div>
            </div>
            <div class="metric-card">
              <div class="metric-label">Released</div>
              <div class="metric-value" style="color:var(--accent-emerald)">${formatCents(org.balances.releasedMinor, org.currency)}</div>
              <div class="metric-note">Verified &amp; paid</div>
            </div>
            <div class="metric-card">
              <div class="metric-label">Holdback Held</div>
              <div class="metric-value" style="color:var(--accent-amber)">${formatCents(org.balances.holdbackHeldMinor, org.currency)}</div>
              <div class="metric-note">Warranty reserve</div>
            </div>
            <div class="metric-card">
              <div class="metric-label">Disputed</div>
              <div class="metric-value" style="color:${org.balances.disputedMinor > 0 ? 'var(--accent-crimson)' : 'var(--ink-primary)'}">${formatCents(org.balances.disputedMinor, org.currency)}</div>
              <div class="metric-note">Frozen pending review</div>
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
                  <p class="panel-sub">Deterministic verification gates passed. Funds stay locked until you explicitly tap Approve.</p>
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
                          <div style="font-size:13px;color:var(--ink-secondary);display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                            <span>Release now: <strong class="mono">${formatCents(immediateMinor, org.currency)}</strong></span>
                            ${
                              holdbackMinor > 0
                                ? `<span>&middot; Holdback (${holdbackBps / 100}%): <strong class="mono">${formatCents(holdbackMinor, org.currency)}</strong></span>`
                                : ''
                            }
                            ${
                              sub.participantReputation
                                ? `<span class="badge ${
                                    sub.participantReputation.tier === 'FLAGGED'
                                      ? 'badge-rejected'
                                      : sub.participantReputation.tier === 'TRUSTED' ||
                                          sub.participantReputation.tier === 'VERIFIED'
                                        ? 'badge-completed'
                                        : 'badge-open'
                                  }">
                                    ${escapeHtml(sub.participantReputation.tier)} ${sub.participantReputation.trustScore}/100${
                                      sub.participantReputation.averageRating !== null
                                        ? ` &middot; &#9733; ${sub.participantReputation.averageRating.toFixed(1)}`
                                        : ''
                                    }${
                                      sub.participantReputation.injectionIncidents > 0
                                        ? ` &middot; ${sub.participantReputation.injectionIncidents} ALERT`
                                        : ''
                                    }
                                  </span>`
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
                .map((task, idx) => {
                  const hasDispute = disputedTaskIds.has(task.id);
                  const shareUrl = task.workerLinkToken
                    ? `${window.location.origin}/worker/${encodeURIComponent(task.workerLinkToken)}`
                    : '';
                  return `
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
                    ${
                      task.acceptance.minTrustScore !== undefined
                        ? `<span>Min Trust: <strong class="mono">${task.acceptance.minTrustScore}/100</strong></span>`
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
                      <button class="btn btn-sm" data-copy-text="${escapeHtml(task.principalOtpCode)}" data-copy-label="OTP copied" type="button">Copy OTP</button>
                    </div>
                  `
                      : ''
                  }

                  ${
                    task.workerLinkToken
                      ? `
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      <button class="btn btn-sm btn-primary" data-worker-token="${escapeHtml(task.workerLinkToken)}" type="button">
                        ${task.participantKind === 'AI_AGENT' ? 'Open Agent Task View' : 'Open 1-Tap Worker Link'}
                      </button>
                      <button class="btn btn-sm" data-copy-text="${escapeHtml(shareUrl)}" data-copy-label="Shareable link copied" type="button">
                        Copy Share Link
                      </button>
                    </div>
                  `
                      : ''
                  }

                  ${
                    task.status === 'COMPLETED' && task.approvedParticipantId
                      ? task.principalRating
                        ? `
                      <div style="border-top:1px solid var(--border-hairline);padding-top:9px;font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                        <span class="badge badge-completed">
                          ${'&#9733;'.repeat(task.principalRating.rating)}${'&#9734;'.repeat(5 - task.principalRating.rating)} Verified Rating
                        </span>
                        ${
                          task.principalRating.comment
                            ? `<span style="color:var(--ink-secondary);">&ldquo;${escapeHtml(task.principalRating.comment)}&rdquo;</span>`
                            : ''
                        }
                      </div>
                    `
                        : `
                      <div style="border-top:1px solid var(--border-hairline);padding-top:9px;display:flex;flex-direction:column;gap:6px;">
                        <div style="font-size:11px;font-weight:700;color:var(--ink-secondary);text-transform:uppercase;">Rate Completed ${escapeHtml(task.participantKind === 'AI_AGENT' ? 'AI Agent' : 'Worker')}</div>
                        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                          <select data-rate-score="${escapeHtml(task.id)}" aria-label="Star rating" style="width:auto;padding:5px 8px;font-size:12px;">
                            <option value="5">&#9733;&#9733;&#9733;&#9733;&#9733; (5 - Excellent)</option>
                            <option value="4">&#9733;&#9733;&#9733;&#9733; (4 - Good)</option>
                            <option value="3">&#9733;&#9733;&#9733; (3 - Acceptable)</option>
                            <option value="2">&#9733;&#9733; (2 - Poor)</option>
                            <option value="1">&#9733; (1 - Unacceptable)</option>
                          </select>
                          <input data-rate-comment="${escapeHtml(task.id)}" type="text" placeholder="Optional review note..." style="flex:1;min-width:120px;padding:5px 8px;font-size:12px;" />
                          <button class="btn btn-sm btn-primary" data-rate-task="${escapeHtml(task.id)}" type="button">Submit Rating</button>
                        </div>
                      </div>
                    `
                      : ''
                  }

                  ${
                    task.status === 'COMPLETED' && task.acceptance.holdback && org.balances.holdbackHeldMinor > 0 && !hasDispute
                      ? `
                    <div>
                      <button class="btn btn-sm btn-danger" data-dispute-task="${escapeHtml(task.id)}" type="button">
                        Place Dispute Hold on Holdback
                      </button>
                    </div>
                  `
                      : ''
                  }

                  ${
                    hasDispute
                      ? `
                    <div style="border-top:1px solid var(--border-hairline);padding-top:10px;display:flex;flex-direction:column;gap:8px;">
                      <div class="badge badge-dispute" style="align-self:flex-start;">DISPUTE HOLD ACTIVE</div>
                      <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        <button class="btn btn-sm btn-danger" data-resolve-task="${escapeHtml(task.id)}" data-resolution="REFUND_PRINCIPAL" type="button">
                          Resolve: Refund Principal
                        </button>
                        <button class="btn btn-sm btn-approve" data-resolve-task="${escapeHtml(task.id)}" data-resolution="RELEASE_WORKER" type="button">
                          Resolve: Release to Worker
                        </button>
                      </div>
                    </div>
                  `
                      : ''
                  }
                </article>
              `;
                })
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
                  <p class="panel-sub">Tracks quarantined injection detections, blocked unauthorized calls, and approvals.</p>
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
                          <div style="font-size:11px;color:var(--ink-muted);">${escapeHtml(JSON.stringify(ev.details).slice(0, 120))}</div>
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
        `
              : ''
        }
      </main>
    `;

    const setFeedback = (type: 'success' | 'error' | 'info', msg: string) => {
      const box = container.querySelector('#console-feedback');
      if (box) {
        box.innerHTML = `<div class="alert alert-${type}">${escapeHtml(msg)}</div>`;
      }
    };

    container.querySelector('#btn-new-org')?.addEventListener('click', callbacks.onNavigateCreateOrg);
    container.querySelector('#btn-first-org')?.addEventListener('click', callbacks.onNavigateCreateOrg);
    container.querySelector('#btn-seed-empty-acct')?.addEventListener('click', () => void callbacks.onSeedDemo());

    container.querySelector('#btn-sign-out')?.addEventListener('click', () => {
      callbacks.onSetSession(null);
      showToast('Signed out of Principal Console', 'info');
      void callbacks.onRefresh();
    });

    container.querySelector('#btn-copy-creds')?.addEventListener('click', async () => {
      await copyToClipboard(`Principal ID: ${session.principalId}\nAuth Token: ${session.principalAuthToken}`);
      showToast('Principal ID & Auth Token copied to clipboard', 'success');
    });

    container.querySelector('#btn-banner-copy-token')?.addEventListener('click', async () => {
      await copyToClipboard(`Principal ID: ${session.principalId}\nAuth Token: ${session.principalAuthToken}`);
      showToast('Credentials copied — keep this token private!', 'success');
    });

    container.querySelector('#btn-dismiss-token-banner')?.addEventListener('click', () => {
      callbacks.onSetSession({ ...session, justCreated: false });
      void callbacks.onRefresh();
    });

    // Edit budget cap
    const editCapBox = container.querySelector<HTMLElement>('#edit-cap-box');
    container.querySelector('#btn-edit-cap')?.addEventListener('click', () => {
      if (editCapBox) editCapBox.style.display = editCapBox.style.display === 'none' ? 'block' : 'none';
    });
    container.querySelector('#btn-cancel-cap')?.addEventListener('click', () => {
      if (editCapBox) editCapBox.style.display = 'none';
    });
    container.querySelector('#form-edit-cap')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const val = Number((container.querySelector('#input-new-cap') as HTMLInputElement).value);
        const budgetCapMinor = dollarsToMinor(val);
        await apiRequest('PATCH', `/v1/principals/${encodeURIComponent(session.principalId)}/budget`, {
          principalToken: session.principalAuthToken,
          body: { budgetCapMinor },
        });
        showToast(`Budget cap updated to ${formatCents(budgetCapMinor, principal.currency)}`, 'success');
        await callbacks.onRefresh();
      } catch (err) {
        setFeedback('error', (err as Error).message);
      }
    });

    // Org switcher
    container.querySelector<HTMLSelectElement>('#select-org')?.addEventListener('change', (e) => {
      const nextOrgId = (e.target as HTMLSelectElement).value;
      callbacks.onSetSession({ ...session, activeOrgId: nextOrgId });
      void callbacks.onRefresh();
    });

    container.querySelector('#btn-refresh-console')?.addEventListener('click', () => void callbacks.onRefresh());

    container.querySelector('#btn-run-sweep')?.addEventListener('click', async () => {
      try {
        const res = await apiRequest<{ report: Record<string, unknown> }>('POST', '/v1/maintenance/sweep');
        showToast(`Sweep done: ${JSON.stringify(res.report)}`, 'info');
        await callbacks.onRefresh();
      } catch (err) {
        setFeedback('error', (err as Error).message);
      }
    });

    if (org) {
      container.querySelector('#btn-close-org')?.addEventListener('click', async () => {
        try {
          await apiRequest('POST', `/v1/orgs/${encodeURIComponent(org.id)}/close`, {
            principalToken: session.principalAuthToken,
            body: { reason: 'Closed from Principal Console' },
          });
          showToast('Organization closed & unused escrow refunded', 'success');
          await callbacks.onRefresh();
        } catch (err) {
          setFeedback('error', (err as Error).message);
        }
      });
    }

    container.querySelectorAll<HTMLButtonElement>('[data-copy-text]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const text = btn.dataset.copyText ?? '';
        const label = btn.dataset.copyLabel ?? 'Copied';
        await copyToClipboard(text);
        showToast(label, 'success');
      });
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
          showToast('Task approved & escrow released!', 'success');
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
          showToast('Submission rejected & task reopened', 'info');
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
            body: { reason: 'Dispute placed during warranty holdback window' },
          });
          showToast('DISPUTE_HOLD placed — auto-release paused', 'info');
          await callbacks.onRefresh();
        } catch (err) {
          btn.disabled = false;
          setFeedback('error', (err as Error).message);
        }
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-resolve-task]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const taskId = btn.dataset.resolveTask!;
        const resolution = btn.dataset.resolution as 'REFUND_PRINCIPAL' | 'RELEASE_WORKER';
        btn.disabled = true;
        try {
          await apiRequest('POST', `/v1/tasks/${encodeURIComponent(taskId)}/dispute/resolve`, {
            principalToken: session.principalAuthToken,
            body: {
              resolution,
              reason:
                resolution === 'REFUND_PRINCIPAL'
                  ? 'Dispute upheld — refunded to Principal'
                  : 'Dispute cleared — released to worker',
            },
          });
          showToast(`Dispute resolved (${resolution})`, 'success');
          await callbacks.onRefresh();
        } catch (err) {
          btn.disabled = false;
          setFeedback('error', (err as Error).message);
        }
      });
    });

    container.querySelectorAll<HTMLButtonElement>('[data-rate-task]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const taskId = btn.dataset.rateTask!;
        const scoreEl = container.querySelector<HTMLSelectElement>(`[data-rate-score="${taskId}"]`);
        const commentEl = container.querySelector<HTMLInputElement>(`[data-rate-comment="${taskId}"]`);
        const rating = Number(scoreEl?.value ?? 5);
        const comment = commentEl?.value.trim() ?? '';
        btn.disabled = true;
        try {
          const res = await apiRequest<{ reputation: { trustScore: number; tier: string } }>(
            'POST',
            `/v1/tasks/${encodeURIComponent(taskId)}/rate`,
            {
              principalToken: session.principalAuthToken,
              body: { rating, comment },
            },
          );
          showToast(
            `Rated ${rating}★ — Participant Trust Score is now ${res.reputation.trustScore}/100 (${res.reputation.tier})`,
            'success',
          );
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
        <div class="alert alert-error">
          Session could not be loaded (${escapeHtml((err as Error).message)}). The server database may have been reset.
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <button id="btn-clear-stale" class="btn btn-primary" type="button">Sign In / Create Principal</button>
          <button id="btn-retry-seed" class="btn" type="button">Launch Fresh Burst Pipe Demo</button>
        </div>
      </main>
    `;
    container.querySelector('#btn-clear-stale')?.addEventListener('click', () => {
      callbacks.onSetSession(null);
      void callbacks.onRefresh();
    });
    container.querySelector('#btn-retry-seed')?.addEventListener('click', () => {
      void callbacks.onSeedDemo();
    });
  }
}

function renderPrincipalOnboarding(
  container: HTMLElement,
  callbacks: {
    onSetSession: (session: PrincipalSession | null) => void;
    onSeedDemo: () => Promise<void>;
    onRefresh: () => Promise<void>;
  },
) {
  container.innerHTML = `
    <main class="shell">
      <div class="onboarding-hero">
        <h1>Delegate with Hard Caps &amp; Deterministic Escrow</h1>
        <p>
          Create a Principal account to spin up temporary AI + human Role-DAG organizations,
          enforce deterministic Geo/OTP &amp; JSON Schema gates, and release funds only on verified
          proof or your explicit 1-Tap approval.
        </p>
      </div>

      <div id="onboarding-feedback"></div>

      <div class="onboarding-grid">
        <section class="panel">
          <h2 class="panel-title">Create Principal Account</h2>
          <p class="panel-sub" style="margin-bottom:14px;">Set your hard spending cap in USD. You will receive a private 1-Tap approval token.</p>
          <form id="form-create-principal" class="form-grid">
            <label class="field">
              Your Name / Organization
              <input id="reg-name" type="text" placeholder="e.g. Elena Vance" required />
            </label>
            <label class="field">
              Hard Budget Cap (USD)
              <input id="reg-cap" type="number" min="10" step="1" value="1500" required />
            </label>
            <button class="btn btn-primary" type="submit">Create Principal Account</button>
          </form>
        </section>

        <section class="panel">
          <h2 class="panel-title">Sign In as Existing Principal</h2>
          <p class="panel-sub" style="margin-bottom:14px;">Restore your console using your Principal ID and secret authorization token.</p>
          <form id="form-signin-principal" class="form-grid">
            <label class="field">
              Principal ID
              <input id="login-id" type="text" placeholder="pri_..." required />
            </label>
            <label class="field">
              Principal Secret Token
              <input id="login-token" type="password" placeholder="lid_ptok_..." required />
            </label>
            <button class="btn" type="submit">Verify &amp; Sign In</button>
          </form>
        </section>

        <section class="panel" style="display:flex;flex-direction:column;justify-content:space-between;">
          <div>
            <h2 class="panel-title">Interactive Sandbox: Burst Pipe (\$650)</h2>
            <p class="panel-sub" style="margin-bottom:14px;">
              Instantly spin up a pre-seeded 3-role DAG (Diagnostic AI &rarr; Verified Plumber &rarr; Claim AI)
              with a blocked prompt-injection + missing-OTP attack already recorded in the audit log.
            </p>
            <ul style="margin:0 0 18px;padding-left:18px;font-size:13px;color:var(--ink-secondary);line-height:1.7;">
              <li>Diagnostic AI auto-verified (\$50 released)</li>
              <li>Rogue injection + missing OTP attack blocked (\$0)</li>
              <li>Verified Plumber ready via 1-Tap Worker Link + OTP</li>
            </ul>
          </div>
          <button id="btn-onboarding-demo" class="btn btn-approve" type="button">
            Launch Burst Pipe Demo (\$650 Cap)
          </button>
        </section>
      </div>
    </main>
  `;

  const setError = (msg: string) => {
    const box = container.querySelector('#onboarding-feedback');
    if (box) box.innerHTML = `<div class="alert alert-error">${escapeHtml(msg)}</div>`;
  };

  container.querySelector('#form-create-principal')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const name = (container.querySelector('#reg-name') as HTMLInputElement).value.trim();
      const capDollars = Number((container.querySelector('#reg-cap') as HTMLInputElement).value);
      const budgetCapMinor = dollarsToMinor(capDollars);

      const res = await apiRequest<{
        principal: { id: string; name: string };
        authToken: string;
      }>('POST', '/v1/principals', {
        body: { name, budgetCapMinor, currency: 'USD' },
      });

      callbacks.onSetSession({
        principalId: res.principal.id,
        principalAuthToken: res.authToken,
        principalName: res.principal.name,
        justCreated: true,
      });
      showToast(`Principal "${res.principal.name}" created!`, 'success');
      await callbacks.onRefresh();
    } catch (err) {
      setError((err as Error).message);
    }
  });

  container.querySelector('#form-signin-principal')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const principalId = (container.querySelector('#login-id') as HTMLInputElement).value.trim();
      const token = (container.querySelector('#login-token') as HTMLInputElement).value.trim();

      const res = await apiRequest<{
        principal: { id: string; name: string };
        organizations: OrgSummary[];
      }>('POST', `/v1/principals/${encodeURIComponent(principalId)}/verify`, {
        principalToken: token,
      });

      callbacks.onSetSession({
        principalId: res.principal.id,
        principalAuthToken: token,
        principalName: res.principal.name,
        activeOrgId: res.organizations[0]?.id,
      });
      showToast(`Signed in as ${res.principal.name}`, 'success');
      await callbacks.onRefresh();
    } catch (err) {
      setError((err as Error).message);
    }
  });

  container.querySelector('#btn-onboarding-demo')?.addEventListener('click', () => {
    void callbacks.onSeedDemo();
  });
}
