import {
  apiRequest,
  copyToClipboard,
  escapeHtml,
  formatCents,
  formatTimeRemaining,
  getApiOrigin,
  showToast,
} from '../api.js';

interface OpenTaskItem {
  id: string;
  orgId: string;
  roleSlug: string;
  title: string;
  description: string;
  participantKind: 'AI_AGENT' | 'HUMAN_WORKER';
  requiredCapabilities: string[];
  payoutMinor: number;
  currency: string;
  claimTtlSeconds: number;
  scopedInput: Record<string, unknown>;
  upstreamArtifacts: Array<{ sourceRoleSlug: string; data: Record<string, unknown> }>;
  expiresAt: string;
}

interface ParticipantItem {
  id: string;
  name: string;
  kind: 'AI_AGENT' | 'HUMAN_WORKER';
  capabilities: string[];
  verified: boolean;
  reputation?: {
    trustScore: number;
    tier: 'TRUSTED' | 'VERIFIED' | 'NEW' | 'FLAGGED';
    completedTasks: number;
    totalEarnedMinor: number;
    gatePassRatePct: number | null;
    injectionIncidents: number;
    averageRating: number | null;
    ratingCount: number;
  };
}

let filterKind = '';
let filterCap = '';

export async function renderTasksAndAgentsView(
  container: HTMLElement,
  callbacks: {
    onRefresh: () => Promise<void>;
  },
) {
  const qs = new URLSearchParams();
  if (filterKind) qs.set('participantKind', filterKind);
  if (filterCap.trim()) qs.set('capability', filterCap.trim());

  const [tasksRes, participantsRes] = await Promise.all([
    apiRequest<{ tasks: OpenTaskItem[] }>('GET', `/v1/tasks/open${qs.toString() ? `?${qs.toString()}` : ''}`),
    apiRequest<{ participants: ParticipantItem[] }>('GET', '/v1/participants'),
  ]);

  const tasks = tasksRes.tasks;
  const participants = participantsRes.participants;

  const origin = getApiOrigin();
  const remoteMcpUrl = `${origin}/mcp`;
  const discoveryUrl = `${origin}/.well-known/lid.json`;

  const remoteMcpSnippet = JSON.stringify(
    {
      mcpServers: {
        'lid-protocol': {
          type: 'http',
          url: remoteMcpUrl,
        },
      },
    },
    null,
    2,
  );

  const stdioMcpSnippet = JSON.stringify(
    {
      mcpServers: {
        'lid-protocol-stdio': {
          command: 'pnpm',
          args: ['--filter', '@lid/mcp', 'start'],
          env: {
            LID_API_URL: origin,
          },
        },
      },
    },
    null,
    2,
  );

  container.innerHTML = `
    <main class="shell">
      <div class="page-header">
        <div>
          <h1>Open Tasks, Participants &amp; MCP</h1>
          <p>Scoped task discovery (Invariant #3) — workers &amp; AI agents only see their task input and exported upstream artifacts.</p>
        </div>
        <button id="btn-tasks-refresh" class="btn" type="button">Refresh Board</button>
      </div>

      <div id="tasks-feedback"></div>

      <section class="panel">
        <div class="panel-header">
          <div>
            <h2 class="panel-title">Open Tasks (${tasks.length})</h2>
            <p class="panel-sub">Filter by participant kind or capability to discover claimable work.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <select id="filter-kind" aria-label="Filter by Participant Kind" style="width:auto;">
              <option value="">All Participant Kinds</option>
              <option value="AI_AGENT" ${filterKind === 'AI_AGENT' ? 'selected' : ''}>AI_AGENT</option>
              <option value="HUMAN_WORKER" ${filterKind === 'HUMAN_WORKER' ? 'selected' : ''}>HUMAN_WORKER</option>
            </select>
            <input id="filter-cap" type="text" placeholder="Filter capability..." value="${escapeHtml(filterCap)}" style="width:190px;" />
            <button id="btn-apply-filter" class="btn btn-sm" type="button">Filter</button>
          </div>
        </div>

        ${
          tasks.length === 0
            ? `<div class="alert alert-info" style="margin-bottom:0;">No open tasks match your current filters. Create an organization or launch the Burst Pipe demo to see live tasks.</div>`
            : `
          <div class="dag-grid">
            ${tasks
              .map((t) => {
                const eligible = participants.filter(
                  (p) =>
                    p.kind === t.participantKind &&
                    t.requiredCapabilities.every((cap) => p.capabilities.includes(cap)),
                );
                return `
                  <article class="dag-node">
                    <div class="dag-node-top">
                      <div>
                        <div class="dag-step">${escapeHtml(t.participantKind)} &middot; ${escapeHtml(t.roleSlug)}</div>
                        <div class="dag-role-title">${escapeHtml(t.title)}</div>
                      </div>
                      <span class="badge badge-open">${formatCents(t.payoutMinor, t.currency)}</span>
                    </div>
                    <div style="font-size:13px;color:var(--ink-secondary);">${escapeHtml(t.description)}</div>
                    <div class="dag-meta">
                      <span>Caps: <span class="mono">${escapeHtml(t.requiredCapabilities.join(', ') || 'any')}</span></span>
                      <span>TTL: <span class="mono">${escapeHtml(formatTimeRemaining(t.expiresAt))}</span></span>
                    </div>
                    <div style="font-size:12px;">
                      <strong>Scoped Input:</strong>
                      <pre class="code-block" style="margin-top:4px;max-height:110px;">${escapeHtml(JSON.stringify(t.scopedInput, null, 2))}</pre>
                    </div>
                    ${
                      eligible.length > 0
                        ? `
                      <div style="display:flex;gap:6px;align-items:center;margin-top:auto;">
                        <select data-claim-select="${escapeHtml(t.id)}" style="font-size:12px;padding:6px 8px;">
                          ${eligible
                            .map(
                              (p) =>
                                `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${escapeHtml(p.id)})</option>`,
                            )
                            .join('')}
                        </select>
                        <button class="btn btn-sm btn-primary" data-claim-task="${escapeHtml(t.id)}" type="button">Claim</button>
                      </div>
                    `
                        : `<div style="font-size:12px;color:var(--ink-muted);margin-top:auto;">Register a matching ${escapeHtml(t.participantKind)} below to claim this task.</div>`
                    }
                  </article>
                `;
              })
              .join('')}
          </div>
        `
        }
      </section>

      <div class="split-2">
        <section class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Verified Trust Leaderboard (${participants.length})</h2>
              <p class="panel-sub">Deterministic Trust Score (0–100) computed from settled escrow, gate pass rate, Principal star ratings &amp; security flags.</p>
            </div>
          </div>

          <form id="form-register-participant" class="form-grid" style="margin-bottom:18px;padding-bottom:16px;border-bottom:1px solid var(--border-hairline);">
            <div class="form-row-2">
              <label class="field">
                Participant Name
                <input id="par-name" type="text" placeholder="e.g. Alex Chen (Licensed Plumber)" required />
              </label>
              <label class="field">
                Kind
                <select id="par-kind">
                  <option value="HUMAN_WORKER">HUMAN_WORKER</option>
                  <option value="AI_AGENT">AI_AGENT</option>
                </select>
              </label>
            </div>
            <label class="field">
              Capabilities (comma-separated)
              <input id="par-caps" type="text" placeholder="licensed-plumber, plumbing-diagnostics, insurance-claims" required />
            </label>
            <button class="btn btn-primary" type="submit">Register Participant</button>
          </form>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Participant</th>
                  <th>Trust Score</th>
                  <th>Track Record</th>
                  <th>Capabilities</th>
                </tr>
              </thead>
              <tbody>
                ${
                  participants.length === 0
                    ? `<tr><td colspan="4" style="color:var(--ink-muted);">No participants registered yet.</td></tr>`
                    : participants
                        .map((p) => {
                          const rep = p.reputation;
                          const tierClass =
                            rep?.tier === 'FLAGGED'
                              ? 'badge-rejected'
                              : rep?.tier === 'TRUSTED' || rep?.tier === 'VERIFIED'
                                ? 'badge-completed'
                                : 'badge-open';
                          return `
                        <tr>
                          <td>
                            <strong>${escapeHtml(p.name)}</strong>
                            <div style="display:flex;gap:6px;align-items:center;margin-top:2px;flex-wrap:wrap;">
                              <span class="badge ${p.kind === 'AI_AGENT' ? 'badge-open' : 'badge-blocked'}">${escapeHtml(p.kind)}</span>
                              <span class="mono" style="font-size:11px;color:var(--ink-muted);">${escapeHtml(p.id)}</span>
                            </div>
                          </td>
                          <td>
                            ${
                              rep
                                ? `
                              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                <span class="mono" style="font-size:15px;font-weight:700;">${rep.trustScore}</span>
                                <span class="badge ${tierClass}">${escapeHtml(rep.tier)}</span>
                              </div>
                              <div style="font-size:11px;color:var(--ink-secondary);margin-top:3px;">
                                ${
                                  rep.averageRating !== null
                                    ? `&#9733; ${rep.averageRating.toFixed(1)} (${rep.ratingCount} ${rep.ratingCount === 1 ? 'rating' : 'ratings'})`
                                    : 'No ratings yet'
                                }
                              </div>
                            `
                                : '—'
                            }
                          </td>
                          <td style="font-size:12px;">
                            ${
                              rep
                                ? `
                              <div><strong class="mono">${rep.completedTasks}</strong> completed &middot; <span class="mono">${formatCents(rep.totalEarnedMinor)}</span></div>
                              <div style="font-size:11px;color:var(--ink-muted);">
                                ${rep.gatePassRatePct !== null ? `Gate pass: ${rep.gatePassRatePct}%` : 'No submissions'}
                                ${
                                  rep.injectionIncidents > 0
                                    ? ` &middot; <span style="color:var(--accent-crimson);font-weight:700;">${rep.injectionIncidents} injection alert(s)</span>`
                                    : ''
                                }
                              </div>
                            `
                                : '—'
                            }
                          </td>
                          <td class="mono" style="font-size:11px;">${escapeHtml(p.capabilities.join(', ') || '—')}</td>
                        </tr>
                      `;
                        })
                        .join('')
                }
              </tbody>
            </table>
          </div>
        </section>

        <section class="panel">
          <div class="panel-header">
            <div>
              <h2 class="panel-title">Connect AI Agents via Remote MCP</h2>
              <p class="panel-sub">Zero local setup — point any MCP client at <span class="mono">${escapeHtml(remoteMcpUrl)}</span>.</p>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button id="btn-copy-mcp" class="btn btn-sm btn-primary" type="button">Copy Remote MCP</button>
              <a class="btn btn-sm" href="${escapeHtml(discoveryUrl)}" target="_blank" rel="noopener">lid.json</a>
            </div>
          </div>

          <div style="margin-bottom:12px;">
            <div style="font-size:12px;font-weight:700;margin-bottom:5px;">Streamable HTTP MCP Config (Recommended)</div>
            <pre class="code-block">${escapeHtml(remoteMcpSnippet)}</pre>
          </div>

          <details style="margin-bottom:12px;">
            <summary style="cursor:pointer;font-size:12px;font-weight:600;color:var(--ink-secondary);">
              Local Stdio MCP Fallback Config
            </summary>
            <div style="margin-top:8px;">
              <pre class="code-block">${escapeHtml(stdioMcpSnippet)}</pre>
            </div>
          </details>

          <div style="font-size:13px;color:var(--ink-secondary);">
            <strong>Exposed MCP Tools (9):</strong>
            <div class="chip-row" style="margin-top:8px;">
              ${[
                'register_participant',
                'get_participant_reputation',
                'create_org',
                'get_org',
                'list_open_tasks',
                'claim_task',
                'submit_task',
                'approve_task',
                'close_org',
              ]
                .map((tool) => `<span class="badge badge-blocked">${tool}</span>`)
                .join('')}
            </div>
            <p style="margin-top:12px;font-size:12px;color:var(--ink-muted);">
              Discovery manifest: <span class="mono">${escapeHtml(discoveryUrl)}</span> &middot;
              Safety Invariant #1: <span class="mono">approve_task</span> fails closed (<span class="mono">403 FORBIDDEN</span>) unless an authenticated Principal secret token is supplied.
            </p>
          </div>
        </section>
      </div>
    </main>
  `;

  container.querySelector('#btn-tasks-refresh')?.addEventListener('click', () => void callbacks.onRefresh());

  const applyFilter = () => {
    filterKind = (container.querySelector('#filter-kind') as HTMLSelectElement).value;
    filterCap = (container.querySelector('#filter-cap') as HTMLInputElement).value;
    void callbacks.onRefresh();
  };
  container.querySelector('#btn-apply-filter')?.addEventListener('click', applyFilter);
  container.querySelector('#filter-kind')?.addEventListener('change', applyFilter);

  container.querySelector('#btn-copy-mcp')?.addEventListener('click', async () => {
    await copyToClipboard(remoteMcpSnippet);
    showToast('Remote HTTP MCP config copied to clipboard', 'success');
  });

  container.querySelector('#form-register-participant')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const name = (container.querySelector('#par-name') as HTMLInputElement).value.trim();
      const kind = (container.querySelector('#par-kind') as HTMLSelectElement).value;
      const capabilities = (container.querySelector('#par-caps') as HTMLInputElement).value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await apiRequest<{ participant: ParticipantItem }>('POST', '/v1/participants', {
        body: { name, kind, capabilities, verified: true },
      });
      showToast(`Registered ${res.participant.name} (${res.participant.id})`, 'success');
      await callbacks.onRefresh();
    } catch (err) {
      const box = container.querySelector('#tasks-feedback');
      if (box) box.innerHTML = `<div class="alert alert-error">${escapeHtml((err as Error).message)}</div>`;
    }
  });

  container.querySelectorAll<HTMLButtonElement>('[data-claim-task]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const taskId = btn.dataset.claimTask!;
      const select = container.querySelector<HTMLSelectElement>(`[data-claim-select="${taskId}"]`);
      const participantId = select?.value;
      if (!participantId) return;
      btn.disabled = true;
      try {
        await apiRequest('POST', `/v1/tasks/${encodeURIComponent(taskId)}/claim`, {
          body: { participantId },
        });
        showToast(`Task ${taskId} claimed!`, 'success');
        await callbacks.onRefresh();
      } catch (err) {
        btn.disabled = false;
        const box = container.querySelector('#tasks-feedback');
        if (box) box.innerHTML = `<div class="alert alert-error">${escapeHtml((err as Error).message)}</div>`;
      }
    });
  });
}
