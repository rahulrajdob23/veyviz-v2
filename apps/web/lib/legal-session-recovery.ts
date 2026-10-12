'use client';

import { performLogout } from './logout';

export const LEGAL_SESSION_EXPIRED_REDIRECT = '/login?error=SessionExpired';

type LegalRecoverySession = {
  tenant?: string | null;
  idToken?: string | null;
  authMode?: string | null;
};

export async function recoverExpiredLegalSession(session?: LegalRecoverySession | null) {
  const isLocalE2E = session?.authMode === 'local-e2e';

  await performLogout({
    tenant: session?.tenant ?? undefined,
    idToken: session?.idToken ?? undefined,
    redirectTo: LEGAL_SESSION_EXPIRED_REDIRECT,
    useKeycloakLogout: !isLocalE2E,
    skipLocalSignOutRequest: isLocalE2E,
    preserveTaxonomyDraft: true,
  });
}
