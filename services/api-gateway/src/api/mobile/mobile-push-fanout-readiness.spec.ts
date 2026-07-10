import { getMobilePushFanoutReadiness } from './mobile-push-fanout-readiness';

describe('mobile push fanout readiness', () => {
  it('reports disabled fanout without requiring provider secrets', () => {
    const readiness = getMobilePushFanoutReadiness({
      INTERNAL_SERVICE_TOKEN: 'internal-token-for-hash-fallback',
    });

    expect(readiness).toEqual({
      featureEnabled: false,
      tokenHashReady: true,
      tokenEncryptionReady: false,
      fanoutReady: false,
      providers: {
        fcm: {
          configured: false,
          projectIdConfigured: false,
          credentialRefConfigured: false,
        },
        apns: {
          configured: false,
          bundleIdConfigured: false,
          teamIdConfigured: false,
          keyIdConfigured: false,
          keyRefConfigured: false,
        },
      },
      blockers: ['mobile_push_disabled'],
    });
  });

  it('blocks fanout when push is enabled but no provider reference is configured', () => {
    const readiness = getMobilePushFanoutReadiness({
      MOBILE_PUSH_ENABLED: 'true',
      MOBILE_PUSH_TOKEN_HASH_SECRET: 'hash-secret',
      MOBILE_PUSH_TOKEN_ENCRYPTION_SECRET: 'encryption-secret',
    });

    expect(readiness.featureEnabled).toBe(true);
    expect(readiness.tokenHashReady).toBe(true);
    expect(readiness.fanoutReady).toBe(false);
    expect(readiness.blockers).toEqual(['push_provider_not_configured']);
  });

  it('blocks fanout when push token encryption is not configured', () => {
    const readiness = getMobilePushFanoutReadiness({
      MOBILE_PUSH_ENABLED: 'true',
      MOBILE_PUSH_TOKEN_HASH_SECRET: 'hash-secret',
      MOBILE_FCM_PROJECT_ID: 'veyviz-mobile-test',
      MOBILE_FCM_CREDENTIALS_SECRET_REF: 'projects/test/secrets/mobile-fcm',
    });

    expect(readiness.tokenHashReady).toBe(true);
    expect(readiness.tokenEncryptionReady).toBe(false);
    expect(readiness.fanoutReady).toBe(false);
    expect(readiness.blockers).toEqual(['push_token_encryption_secret_not_configured']);
  });

  it('requires secret references and never echoes raw FCM or APNs secret values', () => {
    const readiness = getMobilePushFanoutReadiness({
      MOBILE_PUSH_ENABLED: 'true',
      MOBILE_PUSH_TOKEN_HASH_SECRET: 'hash-secret',
      MOBILE_PUSH_TOKEN_ENCRYPTION_SECRET: 'encryption-secret',
      MOBILE_FCM_PROJECT_ID: 'veyviz-mobile-test',
      MOBILE_FCM_CREDENTIALS_SECRET_REF: 'projects/test/secrets/mobile-fcm',
      MOBILE_APNS_BUNDLE_ID: 'com.veyviz.mobile',
      MOBILE_APNS_TEAM_ID: 'TEAM123456',
      MOBILE_APNS_KEY_ID: 'KEY1234567',
      MOBILE_APNS_KEY_SECRET_REF: 'projects/test/secrets/mobile-apns',
      MOBILE_FCM_PRIVATE_KEY: 'raw-fcm-secret-must-not-appear',
      MOBILE_APNS_PRIVATE_KEY: 'raw-apns-secret-must-not-appear',
    });

    expect(readiness).toEqual({
      featureEnabled: true,
      tokenHashReady: true,
      tokenEncryptionReady: true,
      fanoutReady: true,
      providers: {
        fcm: {
          configured: true,
          projectIdConfigured: true,
          credentialRefConfigured: true,
        },
        apns: {
          configured: true,
          bundleIdConfigured: true,
          teamIdConfigured: true,
          keyIdConfigured: true,
          keyRefConfigured: true,
        },
      },
      blockers: [],
    });
    expect(JSON.stringify(readiness)).not.toMatch(
      /raw-fcm-secret|raw-apns-secret|projects\/test\/secrets/i,
    );
  });
});
