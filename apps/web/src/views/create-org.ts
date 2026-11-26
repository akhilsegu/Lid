import { apiRequest, dollarsToMinor, escapeHtml, formatCents, showToast } from '../api.js';
import type { PrincipalSession } from '../state.js';

interface RoleDraft {
  slug: string;
  title: string;
  description: string;
  participantKind: 'AI_AGENT' | 'HUMAN_WORKER';
  capabilitiesCsv: string;
  dependsOn: string[];
  budgetDollars: number;
  claimTtlMinutes: number;
  requirePrincipalApproval: boolean;
  enableGeoOtp: boolean;
  targetLat: number;
  targetLng: number;
  maxDistanceMeters: number;
  holdbackPercent: number;
  holdbackHours: number;
  minTrustScore?: number;
  exportFieldsCsv: string;
  taskPayloadJson: string;
  jsonSchemaText: string;
}

interface OrgDraft {
  title: string;
  description: string;
  budgetCapDollars: number;
  ttlHours: number;
  autoCloseOnComplete: boolean;
  principalPrivateNotes: string;
  roles: RoleDraft[];
}

function getTemplate(kind: 'burst-pipe' | 'electrical' | 'custom'): OrgDraft {
  if (kind === 'burst-pipe') {
    return {
      title: 'Burst Pipe Fix & Insurance Claim',
      description:
        'Diagnose copper supply-line leak, dispatch licensed plumber with Geo+OTP proof, and compile insurance claim packet.',
      budgetCapDollars: 650,
      ttlHours: 48,
      autoCloseOnComplete: true,
      principalPrivateNotes: 'Homeowner private policy notes (never exposed to workers).',
      roles: [
        {
          slug: 'diagnostic-ai',
          title: 'Diagnostic AI Triage',
          description: 'Analyze leak symptoms and output shutoff valve & parts list.',
          participantKind: 'AI_AGENT',
          capabilitiesCsv: 'plumbing-diagnostics',
          dependsOn: [],
          budgetDollars: 50,
          claimTtlMinutes: 30,
          requirePrincipalApproval: false,
          enableGeoOtp: false,
          targetLat: 37.7749,
          targetLng: -122.4194,
          maxDistanceMeters: 150,
          holdbackPercent: 0,
          holdbackHours: 24,
          exportFieldsCsv: 'pipeType, severity, shutoffValveLocation, recommendedParts',
          taskPayloadJson: JSON.stringify({ propertyZone: 'Kitchen Sink Cold Line' }, null, 2),
          jsonSchemaText: JSON.stringify(
            {
              type: 'object',
              required: ['pipeType', 'severity', 'shutoffValveLocation', 'recommendedParts'],
              properties: {
                pipeType: { type: 'string', minLength: 3 },
                severity: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
                shutoffValveLocation: { type: 'string', minLength: 3 },
                recommendedParts: { type: 'array', minItems: 1, items: { type: 'string' } },
              },
            },
            null,
            2,
          ),
        },
        {
          slug: 'verified-plumber',
          title: 'Verified Licensed Plumber Repair',
          description: 'Replace ruptured copper tee, pressure-test line, submit GPS + photo + OTP.',
          participantKind: 'HUMAN_WORKER',
          capabilitiesCsv: 'licensed-plumber',
          dependsOn: ['diagnostic-ai'],
          budgetDollars: 450,
          claimTtlMinutes: 120,
          requirePrincipalApproval: true,
          enableGeoOtp: true,
          targetLat: 37.7749,
          targetLng: -122.4194,
          maxDistanceMeters: 150,
          holdbackPercent: 20,
          holdbackHours: 24,
          exportFieldsCsv: 'repairSummary, partsInstalled, invoiceNumber',
          taskPayloadJson: JSON.stringify({ serviceAddress: '742 Valencia St, San Francisco, CA' }, null, 2),
          jsonSchemaText: JSON.stringify(
            {
              type: 'object',
              required: ['repairSummary', 'partsInstalled', 'pressureTestPassed', 'invoiceNumber'],
              properties: {
                repairSummary: { type: 'string', minLength: 10 },
                partsInstalled: { type: 'array', minItems: 1, items: { type: 'string' } },
                pressureTestPassed: { type: 'boolean', const: true },
                invoiceNumber: { type: 'string', minLength: 4 },
              },
            },
            null,
            2,
          ),
        },
        {
          slug: 'claim-ai',
          title: 'Insurance Claim Packet AI',
          description: 'Compile structured insurance claim from exported diagnostic & plumber receipt.',
          participantKind: 'AI_AGENT',
          capabilitiesCsv: 'insurance-claims',
          dependsOn: ['diagnostic-ai', 'verified-plumber'],
          budgetDollars: 100,
          claimTtlMinutes: 30,
          requirePrincipalApproval: true,
          enableGeoOtp: false,
          targetLat: 37.7749,
          targetLng: -122.4194,
          maxDistanceMeters: 150,
          holdbackPercent: 0,
          holdbackHours: 24,
          exportFieldsCsv: 'incidentSummary, claimedTotalMinor, invoiceReference',
          taskPayloadJson: JSON.stringify({ carrier: 'Pacific Home Mutual' }, null, 2),
          jsonSchemaText: JSON.stringify(
            {
              type: 'object',
              required: ['incidentSummary', 'claimedTotalMinor', 'invoiceReference', 'readyToFile'],
              properties: {
                incidentSummary: { type: 'string', minLength: 10 },
                claimedTotalMinor: { type: 'integer', minimum: 1000 },
                invoiceReference: { type: 'string', minLength: 4 },
                readyToFile: { type: 'boolean', const: true },
              },
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  if (kind === 'electrical') {
    return {
      title: 'Electrical Panel Inspection & Breaker Replacement',
      description: 'Verify tripped main breaker safety on site and generate permit compliance summary.',
      budgetCapDollars: 500,
      ttlHours: 24,
      autoCloseOnComplete: true,
      principalPrivateNotes: 'Gate code #4410 — share only verbally on arrival.',
      roles: [
        {
          slug: 'licensed-electrician',
          title: 'Licensed Electrician On-Site Repair',
          description: 'Inspect 200A subpanel, replace faulty 20A AFCI breaker, verify load balance.',
          participantKind: 'HUMAN_WORKER',
          capabilitiesCsv: 'licensed-electrician',
          dependsOn: [],
          budgetDollars: 380,
          claimTtlMinutes: 90,
          requirePrincipalApproval: true,
          enableGeoOtp: true,
          targetLat: 37.7749,
          targetLng: -122.4194,
          maxDistanceMeters: 200,
          holdbackPercent: 15,
          holdbackHours: 48,
          exportFieldsCsv: 'workPerformed, breakerModel, inspectionPassed',
          taskPayloadJson: JSON.stringify({ panelLocation: 'Garage East Wall' }, null, 2),
          jsonSchemaText: JSON.stringify(
            {
              type: 'object',
              required: ['workPerformed', 'breakerModel', 'inspectionPassed'],
              properties: {
                workPerformed: { type: 'string', minLength: 10 },
                breakerModel: { type: 'string', minLength: 3 },
                inspectionPassed: { type: 'boolean', const: true },
              },
            },
            null,
            2,
          ),
        },
        {
          slug: 'compliance-ai',
          title: 'Permit & Compliance Filing AI',
          description: 'Produce homeowner compliance certificate summary from electrician report.',
          participantKind: 'AI_AGENT',
          capabilitiesCsv: 'permit-compliance',
          dependsOn: ['licensed-electrician'],
          budgetDollars: 70,
          claimTtlMinutes: 30,
          requirePrincipalApproval: false,
          enableGeoOtp: false,
          targetLat: 37.7749,
          targetLng: -122.4194,
          maxDistanceMeters: 150,
          holdbackPercent: 0,
          holdbackHours: 24,
          exportFieldsCsv: 'certificateSummary, compliant',
          taskPayloadJson: JSON.stringify({ jurisdiction: 'San Francisco DBI' }, null, 2),
          jsonSchemaText: JSON.stringify(
            {
              type: 'object',
              required: ['certificateSummary', 'compliant'],
              properties: {
                certificateSummary: { type: 'string', minLength: 10 },
                compliant: { type: 'boolean', const: true },
              },
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  return {
    title: 'Custom Verified Task Organization',
    description: 'Single-role verified delivery with deterministic schema check and Principal 1-Tap approval.',
    budgetCapDollars: 200,
    ttlHours: 24,
    autoCloseOnComplete: true,
    principalPrivateNotes: '',
    roles: [
      {
        slug: 'primary-worker',
        title: 'Primary Task Execution',
        description: 'Complete the scoped deliverable and submit structured proof.',
        participantKind: 'HUMAN_WORKER',
        capabilitiesCsv: 'general-contractor',
        dependsOn: [],
        budgetDollars: 180,
        claimTtlMinutes: 60,
        requirePrincipalApproval: true,
        enableGeoOtp: false,
        targetLat: 37.7749,
        targetLng: -122.4194,
        maxDistanceMeters: 200,
        holdbackPercent: 0,
        holdbackHours: 24,
        exportFieldsCsv: 'summary, completed',
        taskPayloadJson: JSON.stringify({ instructions: 'Complete scoped work and attach notes.' }, null, 2),
        jsonSchemaText: JSON.stringify(
          {
            type: 'object',
            required: ['summary', 'completed'],
            properties: {
              summary: { type: 'string', minLength: 5 },
              completed: { type: 'boolean', const: true },
            },
          },
          null,
          2,
        ),
      },
    ],
  };
}

let draft: OrgDraft = getTemplate('burst-pipe');

export function renderCreateOrgView(
  container: HTMLElement,
  session: PrincipalSession | null,
  callbacks: {
    onOrgCreated: (orgId: string) => void;
    onGoToPrincipal: () => void;
  },
) {
  if (!session) {
    container.innerHTML = `
      <main class="shell-narrow">
        <div class="panel" style="text-align:center;padding:38px 20px;">
          <h1 style="margin:0 0 8px;font-size:22px;">Sign In as a Principal First</h1>
          <p style="margin:0 auto 18px;max-width:440px;color:var(--ink-secondary);font-size:14px;">
            Organizations lock escrow against a Principal's hard spending cap. Create or sign in to a Principal account to build your Role-DAG.
          </p>
          <button id="btn-go-login" class="btn btn-primary" type="button">Go to Principal Console</button>
        </div>
      </main>
    `;
    container.querySelector('#btn-go-login')?.addEventListener('click', callbacks.onGoToPrincipal);
    return;
  }

  const draw = () => {
    const capMinor = Math.round((draft.budgetCapDollars || 0) * 100);
    const totalRolesMinor = draft.roles.reduce((s, r) => s + Math.round((r.budgetDollars || 0) * 100), 0);
    const contingencyMinor = capMinor - totalRolesMinor;
    const pct = capMinor > 0 ? Math.min(100, Math.round((totalRolesMinor / capMinor) * 100)) : 100;
    const overBudget = totalRolesMinor > capMinor;

    container.innerHTML = `
      <main class="shell">
        <div class="page-header">
          <div>
            <h1>Create Organization &amp; Role-DAG</h1>
            <p>Compose AI agents and verified human workers with deterministic gates and an exact escrow cap.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-sm" data-template="burst-pipe" type="button">Template: Burst Pipe (\$650)</button>
            <button class="btn btn-sm" data-template="electrical" type="button">Template: Electrical (\$500)</button>
            <button class="btn btn-sm" data-template="custom" type="button">Template: Custom (\$200)</button>
          </div>
        </div>

        <div id="create-org-feedback"></div>

        <form id="form-create-org">
          <section class="panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">1. Organization &amp; Escrow Cap</h2>
                <p class="panel-sub">Hard budget cap is locked atomically in <span class="mono">escrow_ledger</span>; unused contingency auto-refunds on completion.</p>
              </div>
            </div>

            <div class="form-grid">
              <div class="form-row-2">
                <label class="field">
                  Organization Title
                  <input id="org-title" type="text" value="${escapeHtml(draft.title)}" required />
                </label>
                <div class="form-row-2">
                  <label class="field">
                    Hard Escrow Cap (USD)
                    <input id="org-cap" type="number" min="1" step="1" value="${draft.budgetCapDollars}" required />
                  </label>
                  <label class="field">
                    Hard Org TTL (Hours)
                    <input id="org-ttl" type="number" min="1" max="2160" value="${draft.ttlHours}" required />
                  </label>
                </div>
              </div>

              <label class="field">
                Description
                <textarea id="org-desc">${escapeHtml(draft.description)}</textarea>
              </label>

              <label class="field">
                Principal Private Notes (Redacted from all workers &amp; discovery)
                <input id="org-notes" type="text" value="${escapeHtml(draft.principalPrivateNotes)}" placeholder="Alarm codes, internal policy numbers..." />
              </label>

              <label class="check-pill" style="align-self:flex-start;">
                <input id="org-autoclose" type="checkbox" ${draft.autoCloseOnComplete ? 'checked' : ''} />
                Auto-close organization &amp; refund unused contingency when all tasks settle
              </label>

              <div>
                <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:600;">
                  <span>Allocated to Roles: <span class="mono">${formatCents(totalRolesMinor)}</span> / <span class="mono">${formatCents(capMinor)}</span></span>
                  <span style="color:${overBudget ? 'var(--accent-crimson)' : 'var(--accent-emerald)'};">
                    ${
                      overBudget
                        ? `Over cap by ${formatCents(Math.abs(contingencyMinor))}!`
                        : `Contingency buffer (auto-refunded): ${formatCents(contingencyMinor)}`
                    }
                  </span>
                </div>
                <div class="budget-meter">
                  <div class="budget-meter-fill ${overBudget ? 'over' : ''}" style="width:${pct}%"></div>
                </div>
              </div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <div>
                <h2 class="panel-title">2. Role-DAG Steps (${draft.roles.length})</h2>
                <p class="panel-sub">Dependencies are verified acyclic via Kahn's topological sort at creation time.</p>
              </div>
              <button id="btn-add-role" class="btn btn-sm" type="button">+ Add Role</button>
            </div>

            ${draft.roles
              .map((role, idx) => {
                const otherSlugs = draft.roles.map((r) => r.slug).filter((s) => s !== role.slug);
                return `
                  <div class="role-card" data-role-idx="${idx}">
                    <div class="role-card-head">
                      <strong class="mono">ROLE ${idx + 1}: ${escapeHtml(role.slug)}</strong>
                      ${
                        draft.roles.length > 1
                          ? `<button class="btn btn-sm btn-danger" data-remove-role="${idx}" type="button">Remove</button>`
                          : ''
                      }
                    </div>

                    <div class="form-grid">
                      <div class="form-row-3">
                        <label class="field">
                          Role Slug (kebab-case)
                          <input data-rf="slug" data-idx="${idx}" type="text" value="${escapeHtml(role.slug)}" required />
                        </label>
                        <label class="field">
                          Role Title
                          <input data-rf="title" data-idx="${idx}" type="text" value="${escapeHtml(role.title)}" required />
                        </label>
                        <label class="field">
                          Participant Kind
                          <select data-rf="participantKind" data-idx="${idx}">
                            <option value="AI_AGENT" ${role.participantKind === 'AI_AGENT' ? 'selected' : ''}>AI_AGENT</option>
                            <option value="HUMAN_WORKER" ${role.participantKind === 'HUMAN_WORKER' ? 'selected' : ''}>HUMAN_WORKER</option>
                          </select>
                        </label>
                      </div>

                      <div class="form-row-3">
                        <label class="field">
                          Role Payout (USD)
                          <input data-rf="budgetDollars" data-idx="${idx}" type="number" min="1" step="1" value="${role.budgetDollars}" required />
                        </label>
                        <label class="field">
                          Claim TTL (Minutes)
                          <input data-rf="claimTtlMinutes" data-idx="${idx}" type="number" min="1" value="${role.claimTtlMinutes}" required />
                        </label>
                        <label class="field">
                          Required Capabilities (comma-separated)
                          <input data-rf="capabilitiesCsv" data-idx="${idx}" type="text" value="${escapeHtml(role.capabilitiesCsv)}" />
                        </label>
                      </div>

                      <label class="field">
                        Role Instructions / Description
                        <input data-rf="description" data-idx="${idx}" type="text" value="${escapeHtml(role.description)}" required />
                      </label>

                      ${
                        otherSlugs.length > 0
                          ? `
                        <div>
                          <div style="font-size:12px;font-weight:600;color:var(--ink-secondary);margin-bottom:6px;">Depends On Upstream Roles</div>
                          <div class="chip-row">
                            ${otherSlugs
                              .map(
                                (slug) => `
                              <label class="check-pill">
                                <input type="checkbox" data-dep-idx="${idx}" data-dep-slug="${escapeHtml(slug)}" ${role.dependsOn.includes(slug) ? 'checked' : ''} />
                                <span class="mono">${escapeHtml(slug)}</span>
                              </label>
                            `,
                              )
                              .join('')}
                          </div>
                        </div>
                      `
                          : ''
                      }

                      <div class="chip-row">
                        <label class="check-pill">
                          <input type="checkbox" data-rf="requirePrincipalApproval" data-idx="${idx}" ${role.requirePrincipalApproval ? 'checked' : ''} />
                          Require Principal 1-Tap Approval
                        </label>
                        <label class="check-pill">
                          <input type="checkbox" data-rf="enableGeoOtp" data-idx="${idx}" ${role.enableGeoOtp ? 'checked' : ''} />
                          Require Geo + Photo + On-Site OTP
                        </label>
                      </div>

                      ${
                        role.enableGeoOtp
                          ? `
                        <div class="form-row-3">
                          <label class="field">
                            Target Latitude
                            <input data-rf="targetLat" data-idx="${idx}" type="number" step="0.000001" value="${role.targetLat}" />
                          </label>
                          <label class="field">
                            Target Longitude
                            <input data-rf="targetLng" data-idx="${idx}" type="number" step="0.000001" value="${role.targetLng}" />
                          </label>
                          <label class="field">
                            Max Distance (Meters)
                            <input data-rf="maxDistanceMeters" data-idx="${idx}" type="number" min="10" value="${role.maxDistanceMeters}" />
                          </label>
                        </div>
                      `
                          : ''
                      }

                      <div class="form-row-3">
                        <label class="field">
                          Warranty Holdback (%)
                          <input data-rf="holdbackPercent" data-idx="${idx}" type="number" min="0" max="90" value="${role.holdbackPercent}" />
                        </label>
                        <label class="field">
                          Holdback Duration (Hours)
                          <input data-rf="holdbackHours" data-idx="${idx}" type="number" min="1" value="${role.holdbackHours}" />
                        </label>
                        <label class="field">
                          Min Trust Score (0 = any, max 100)
                          <input data-rf="minTrustScore" data-idx="${idx}" type="number" min="0" max="100" value="${role.minTrustScore ?? 0}" />
                        </label>
                      </div>

                      <label class="field">
                        Exported Fields to Downstream (CSV)
                        <input data-rf="exportFieldsCsv" data-idx="${idx}" type="text" value="${escapeHtml(role.exportFieldsCsv)}" />
                      </label>

                      <div class="form-row-2">
                        <label class="field">
                          Scoped Task Input (JSON)
                          <textarea class="mono" style="font-size:12px;" data-rf="taskPayloadJson" data-idx="${idx}">${escapeHtml(role.taskPayloadJson)}</textarea>
                        </label>
                        <label class="field">
                          Deterministic Acceptance JSON Schema
                          <textarea class="mono" style="font-size:12px;" data-rf="jsonSchemaText" data-idx="${idx}">${escapeHtml(role.jsonSchemaText)}</textarea>
                        </label>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')}

            <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px;">
              <button id="btn-cancel-create" class="btn" type="button">Cancel</button>
              <button id="btn-submit-org" class="btn btn-primary" type="submit" ${overBudget ? 'disabled' : ''}>
                Compile Role-DAG &amp; Lock ${formatCents(capMinor)} Escrow
              </button>
            </div>
          </section>
        </form>
      </main>
    `;

    // Sync org-level inputs
    const syncOrgInputs = () => {
      draft.title = (container.querySelector('#org-title') as HTMLInputElement).value;
      draft.description = (container.querySelector('#org-desc') as HTMLTextAreaElement).value;
      draft.budgetCapDollars = Number((container.querySelector('#org-cap') as HTMLInputElement).value) || 0;
      draft.ttlHours = Number((container.querySelector('#org-ttl') as HTMLInputElement).value) || 24;
      draft.principalPrivateNotes = (container.querySelector('#org-notes') as HTMLInputElement).value;
      draft.autoCloseOnComplete = (container.querySelector('#org-autoclose') as HTMLInputElement).checked;
    };

    container.querySelector('#org-cap')?.addEventListener('change', () => {
      syncOrgInputs();
      draw();
    });

    container.querySelectorAll<HTMLButtonElement>('[data-template]').forEach((btn) => {
      btn.addEventListener('click', () => {
        draft = getTemplate(btn.dataset.template as 'burst-pipe' | 'electrical' | 'custom');
        draw();
      });
    });

    container.querySelector('#btn-add-role')?.addEventListener('click', () => {
      syncOrgInputs();
      const n = draft.roles.length + 1;
      draft.roles.push({
        slug: `role-step-${n}`,
        title: `Step ${n} Task`,
        description: 'Complete scoped work and submit deterministic output.',
        participantKind: 'AI_AGENT',
        capabilitiesCsv: 'general',
        dependsOn: [],
        budgetDollars: 50,
        claimTtlMinutes: 60,
        requirePrincipalApproval: true,
        enableGeoOtp: false,
        targetLat: 37.7749,
        targetLng: -122.4194,
        maxDistanceMeters: 150,
        holdbackPercent: 0,
        holdbackHours: 24,
        exportFieldsCsv: 'summary',
        taskPayloadJson: '{}',
        jsonSchemaText: JSON.stringify(
          { type: 'object', required: ['summary'], properties: { summary: { type: 'string', minLength: 5 } } },
          null,
          2,
        ),
      });
      draw();
    });

    container.querySelectorAll<HTMLButtonElement>('[data-remove-role]').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncOrgInputs();
        const idx = Number(btn.dataset.removeRole);
        const removedSlug = draft.roles[idx]?.slug;
        draft.roles.splice(idx, 1);
        for (const r of draft.roles) {
          r.dependsOn = r.dependsOn.filter((d) => d !== removedSlug);
        }
        draw();
      });
    });

    container.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('[data-rf]').forEach((el) => {
      el.addEventListener('change', () => {
        syncOrgInputs();
        const idx = Number(el.dataset.idx);
        const field = el.dataset.rf as keyof RoleDraft;
        const role = draft.roles[idx];
        if (!role) return;

        if (el instanceof HTMLInputElement && el.type === 'checkbox') {
          (role as unknown as Record<string, unknown>)[field] = el.checked;
          if (field === 'enableGeoOtp') draw();
        } else if (el instanceof HTMLInputElement && el.type === 'number') {
          (role as unknown as Record<string, unknown>)[field] = Number(el.value);
          if (field === 'budgetDollars') draw();
        } else {
          const prevSlug = role.slug;
          (role as unknown as Record<string, unknown>)[field] = el.value;
          if (field === 'slug' && prevSlug !== el.value) {
            for (const other of draft.roles) {
              other.dependsOn = other.dependsOn.map((d) => (d === prevSlug ? el.value : d));
            }
            draw();
          }
        }
      });
    });

    container.querySelectorAll<HTMLInputElement>('[data-dep-idx]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const idx = Number(cb.dataset.depIdx);
        const slug = cb.dataset.depSlug!;
        const role = draft.roles[idx];
        if (!role) return;
        if (cb.checked) {
          if (!role.dependsOn.includes(slug)) role.dependsOn.push(slug);
        } else {
          role.dependsOn = role.dependsOn.filter((d) => d !== slug);
        }
      });
    });

    container.querySelector('#btn-cancel-create')?.addEventListener('click', callbacks.onGoToPrincipal);

    container.querySelector('#form-create-org')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      syncOrgInputs();
      const feedback = container.querySelector('#create-org-feedback');
      const setErr = (msg: string) => {
        if (feedback) feedback.innerHTML = `<div class="alert alert-error">${escapeHtml(msg)}</div>`;
      };

      try {
        const roles = draft.roles.map((r) => {
          let taskPayload: Record<string, unknown> = {};
          let jsonSchema: Record<string, unknown> | undefined;
          try {
            taskPayload = r.taskPayloadJson.trim() ? JSON.parse(r.taskPayloadJson) : {};
          } catch {
            throw new Error(`Invalid JSON in Scoped Task Input for role "${r.slug}"`);
          }
          if (r.jsonSchemaText.trim()) {
            try {
              jsonSchema = JSON.parse(r.jsonSchemaText);
            } catch {
              throw new Error(`Invalid JSON Schema for role "${r.slug}"`);
            }
          }

          return {
            slug: r.slug.trim(),
            title: r.title.trim(),
            description: r.description.trim(),
            participantKind: r.participantKind,
            requiredCapabilities: r.capabilitiesCsv
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            dependsOn: r.dependsOn,
            budgetMinor: dollarsToMinor(r.budgetDollars),
            claimTtlSeconds: Math.max(30, Math.round(r.claimTtlMinutes * 60)),
            taskPayload,
            acceptance: {
              ...(jsonSchema ? { jsonSchema } : {}),
              ...(r.enableGeoOtp
                ? {
                    geoOtp: {
                      targetLat: r.targetLat,
                      targetLng: r.targetLng,
                      maxDistanceMeters: r.maxDistanceMeters,
                      requirePhotoProof: true,
                      requireOtp: true,
                      maxLocationAgeSeconds: 1800,
                    },
                  }
                : {}),
              ...(r.holdbackPercent > 0
                ? {
                    holdback: {
                      bps: Math.round(r.holdbackPercent * 100),
                      durationSeconds: Math.max(60, Math.round(r.holdbackHours * 3600)),
                    },
                  }
                : {}),
              requirePrincipalApproval: r.requirePrincipalApproval,
              ...(r.minTrustScore && r.minTrustScore > 0 ? { minTrustScore: r.minTrustScore } : {}),
              exportFields: r.exportFieldsCsv
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            },
          };
        });

        const res = await apiRequest<{ organization: { id: string; title: string } }>('POST', '/v1/orgs', {
          principalToken: session.principalAuthToken,
          body: {
            principalId: session.principalId,
            title: draft.title.trim(),
            description: draft.description.trim(),
            currency: 'USD',
            budgetCapMinor: dollarsToMinor(draft.budgetCapDollars),
            ttlSeconds: Math.max(60, Math.round(draft.ttlHours * 3600)),
            autoCloseOnComplete: draft.autoCloseOnComplete,
            ...(draft.principalPrivateNotes.trim()
              ? { principalPrivateNotes: draft.principalPrivateNotes.trim() }
              : {}),
            roles,
          },
        });

        showToast(`Organization "${res.organization.title}" compiled & escrow locked!`, 'success');
        callbacks.onOrgCreated(res.organization.id);
      } catch (err) {
        setErr((err as Error).message);
      }
    });
  };

  draw();
}
