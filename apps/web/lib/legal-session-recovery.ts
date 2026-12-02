'use client';

import { sessionReturnPath } from './auth/session-recovery';
import { performLogout } from './logout';

export const LEGAL_SESSION_EXPIRED_REDIRECT = '/login?error=SessionExpired';

type LegalRecoverySession = {
  tenant?: string | null;
  idToken?: string | null;
  authMode?: string | null;
};

export async function recoverExpiredLegalSession(session?: LegalRecoverySession | null) {
  const isLocalE2E = session?.authMode === 'local-e2e';

  const returnPath = typeof window === 'undefined'
    ? null
    : sessionReturnPath(window.location.href, window.location.origin);
  await performLogout({
    tenant: session?.tenant ?? undefined,
    idToken: session?.idToken ?? undefined,
    redirectTo: returnPath && returnPath !== '/'
      ? LEGAL_SESSION_EXPIRED_REDIRECT + '&callbackUrl=' + encodeURIComponent(returnPath)
      : LEGAL_SESSION_EXPIRED_REDIRECT,
    useKeycloakLogout: !isLocalE2E,
    skipLocalSignOutRequest: isLocalE2E,
    preserveTaxonomyDraft: true,
  });
}
