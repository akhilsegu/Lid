export interface PrincipalSession {
  principalId: string;
  principalAuthToken: string;
  principalName?: string;
  walletAddress?: string;
  activeOrgId?: string;
  plumberParticipantId?: string;
  plumberWorkerLinkToken?: string;
  samplePhotoSha256?: string;
  justCreated?: boolean;
}

const STORAGE_KEY = 'lid_v01_principal_session';

export function loadSession(): PrincipalSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? sessionStorage.getItem('lid_v01_session');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PrincipalSession> & { orgId?: string };
    if (!parsed.principalId || !parsed.principalAuthToken) return null;
    return {
      principalId: parsed.principalId,
      principalAuthToken: parsed.principalAuthToken,
      principalName: parsed.principalName,
      walletAddress: parsed.walletAddress,
      activeOrgId: parsed.activeOrgId ?? parsed.orgId,
      plumberParticipantId: parsed.plumberParticipantId,
      plumberWorkerLinkToken: parsed.plumberWorkerLinkToken,
      samplePhotoSha256: parsed.samplePhotoSha256,
      justCreated: parsed.justCreated,
    };
  } catch {
    return null;
  }
}

export function saveSession(session: PrincipalSession | null): void {
  if (!session) {
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem('lid_v01_session');
    return;
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
}
