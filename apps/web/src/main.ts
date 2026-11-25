import './styles.css';
import { apiRequest } from './api.js';
import { renderPrincipalView, type PrincipalSession } from './views/principal.js';
import { renderWorkerView } from './views/worker.js';

const STORAGE_KEY = 'lid_v01_session';

type ActiveRoute = { kind: 'principal' } | { kind: 'worker'; token: string | null };

function loadSession(): PrincipalSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PrincipalSession) : null;
  } catch {
    return null;
  }
}

function saveSession(session: PrincipalSession): void {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}

function parseRoute(): ActiveRoute {
  const hash = window.location.hash;
  if (hash.startsWith('#worker')) {
    const parts = hash.split('/');
    return { kind: 'worker', token: parts[1] ? decodeURIComponent(parts[1]) : null };
  }
  const path = window.location.pathname;
  if (path.startsWith('/worker/')) {
    return { kind: 'worker', token: decodeURIComponent(path.slice('/worker/'.length)) };
  }
  return { kind: 'principal' };
}

let session = loadSession();

const root = document.querySelector<HTMLDivElement>('#app')!;

async function seedDemo(): Promise<void> {
  const seeded = await apiRequest<{
    principal: { id: string };
    principalAuthToken: string;
    organization: { id: string };
    participants: { plumber: { id: string } };
    plumberWorkerLinkToken: string | null;
    samplePhotoSha256: string;
  }>('POST', '/v1/maintenance/seed-burst-pipe');

  session = {
    principalId: seeded.principal.id,
    principalAuthToken: seeded.principalAuthToken,
    orgId: seeded.organization.id,
    plumberParticipantId: seeded.participants.plumber.id,
    plumberWorkerLinkToken: seeded.plumberWorkerLinkToken ?? undefined,
    samplePhotoSha256: seeded.samplePhotoSha256,
  };
  saveSession(session);
  window.location.hash = '#principal';
  await render();
}

async function render(): Promise<void> {
  const route = parseRoute();

  root.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand">
          <div class="brand-mark">LID</div>
          <div>
            <div class="brand-title">LID v0.1 Protocol</div>
            <div class="brand-sub">Deterministic Verification &amp; Escrow</div>
          </div>
        </div>

        <nav class="nav-tabs" aria-label="Console Views">
          <button id="tab-principal" class="nav-tab ${route.kind === 'principal' ? 'active' : ''}" type="button">
            Principal Console
          </button>
          <button id="tab-worker" class="nav-tab ${route.kind === 'worker' ? 'active' : ''}" type="button">
            1-Tap Worker Link
          </button>
        </nav>

        <div class="topbar-actions">
          <button id="btn-top-seed" class="btn btn-primary btn-sm" type="button">
            New Burst Pipe Demo
          </button>
        </div>
      </div>
    </header>
    <div id="view-outlet"></div>
  `;

  root.querySelector('#tab-principal')?.addEventListener('click', () => {
    window.location.hash = '#principal';
  });
  root.querySelector('#tab-worker')?.addEventListener('click', () => {
    const token = session?.plumberWorkerLinkToken;
    window.location.hash = token ? `#worker/${encodeURIComponent(token)}` : '#worker';
  });
  root.querySelector('#btn-top-seed')?.addEventListener('click', () => {
    void seedDemo();
  });

  const outlet = root.querySelector<HTMLElement>('#view-outlet')!;

  if (route.kind === 'worker') {
    await renderWorkerView(outlet, route.token ?? session?.plumberWorkerLinkToken ?? null, session, {
      onBackToPrincipal: () => {
        window.location.hash = '#principal';
      },
      onSetWorkerToken: (token) => {
        window.location.hash = `#worker/${encodeURIComponent(token)}`;
      },
      onSeedDemo: seedDemo,
    });
  } else {
    await renderPrincipalView(outlet, session, {
      onSeedDemo: seedDemo,
      onOpenWorkerLink: (token) => {
        window.location.hash = `#worker/${encodeURIComponent(token)}`;
      },
      onRefresh: render,
    });
  }
}

window.addEventListener('hashchange', () => {
  void render();
});

void render();
