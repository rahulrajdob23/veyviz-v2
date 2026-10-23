jest.mock('./logout', () => ({
  performLogout: jest.fn().mockResolvedValue(undefined),
}));

import { performLogout } from './logout';
import { recoverExpiredLegalSession } from './legal-session-recovery';

describe('legal session recovery', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('logs out stale OIDC legal status sessions through session-expired login recovery', async () => {
    await recoverExpiredLegalSession({
      tenant: 'demo',
      idToken: 'id-token',
      authMode: 'oidc',
    });

    expect(performLogout).toHaveBeenCalledWith({
      tenant: 'demo',
      idToken: 'id-token',
      redirectTo: '/login?error=SessionExpired',
      useKeycloakLogout: true,
      skipLocalSignOutRequest: false,
      preserveTaxonomyDraft: true,
    });
  });

  it('keeps local E2E recovery local-only while still returning to login', async () => {
    await recoverExpiredLegalSession({
      tenant: 'demo',
      idToken: 'local-id-token',
      authMode: 'local-e2e',
    });

    expect(performLogout).toHaveBeenCalledWith({
      tenant: 'demo',
      idToken: 'local-id-token',
      redirectTo: '/login?error=SessionExpired',
      useKeycloakLogout: false,
      skipLocalSignOutRequest: true,
      preserveTaxonomyDraft: true,
    });
  });
});
