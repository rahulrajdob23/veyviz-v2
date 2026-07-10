type EnvMap = Record<string, string | undefined>;

export type MobilePushFanoutReadiness = {
  featureEnabled: boolean;
  tokenHashReady: boolean;
  tokenEncryptionReady: boolean;
  fanoutReady: boolean;
  providers: {
    fcm: {
      configured: boolean;
      projectIdConfigured: boolean;
      credentialRefConfigured: boolean;
    };
    apns: {
      configured: boolean;
      bundleIdConfigured: boolean;
      teamIdConfigured: boolean;
      keyIdConfigured: boolean;
      keyRefConfigured: boolean;
    };
  };
  blockers: string[];
};

export function getMobilePushFanoutReadiness(
  env: EnvMap = process.env,
): MobilePushFanoutReadiness {
  const featureEnabled = isEnabled(env.MOBILE_PUSH_ENABLED);
  const tokenHashReady = hasValue(env.MOBILE_PUSH_TOKEN_HASH_SECRET) || hasValue(env.INTERNAL_SERVICE_TOKEN);
  const tokenEncryptionReady = hasValue(env.MOBILE_PUSH_TOKEN_ENCRYPTION_SECRET);
  const fcmProjectIdConfigured = hasValue(env.MOBILE_FCM_PROJECT_ID);
  const fcmCredentialRefConfigured =
    hasValue(env.MOBILE_FCM_CREDENTIALS_SECRET_REF) ||
    hasValue(env.MOBILE_FCM_SERVICE_ACCOUNT_SECRET_REF);
  const fcmConfigured = fcmProjectIdConfigured && fcmCredentialRefConfigured;

  const apnsBundleIdConfigured = hasValue(env.MOBILE_APNS_BUNDLE_ID);
  const apnsTeamIdConfigured = hasValue(env.MOBILE_APNS_TEAM_ID);
  const apnsKeyIdConfigured = hasValue(env.MOBILE_APNS_KEY_ID);
  const apnsKeyRefConfigured = hasValue(env.MOBILE_APNS_KEY_SECRET_REF);
  const apnsConfigured =
    apnsBundleIdConfigured &&
    apnsTeamIdConfigured &&
    apnsKeyIdConfigured &&
    apnsKeyRefConfigured;

  const blockers: string[] = [];
  if (!featureEnabled) {
    blockers.push('mobile_push_disabled');
  }
  if (featureEnabled && !tokenHashReady) {
    blockers.push('push_token_hash_secret_not_configured');
  }
  if (featureEnabled && !tokenEncryptionReady) {
    blockers.push('push_token_encryption_secret_not_configured');
  }
  if (featureEnabled && !fcmConfigured && !apnsConfigured) {
    blockers.push('push_provider_not_configured');
  }

  return {
    featureEnabled,
    tokenHashReady,
    tokenEncryptionReady,
    fanoutReady:
      featureEnabled && tokenHashReady && tokenEncryptionReady && (fcmConfigured || apnsConfigured),
    providers: {
      fcm: {
        configured: fcmConfigured,
        projectIdConfigured: fcmProjectIdConfigured,
        credentialRefConfigured: fcmCredentialRefConfigured,
      },
      apns: {
        configured: apnsConfigured,
        bundleIdConfigured: apnsBundleIdConfigured,
        teamIdConfigured: apnsTeamIdConfigured,
        keyIdConfigured: apnsKeyIdConfigured,
        keyRefConfigured: apnsKeyRefConfigured,
      },
    },
    blockers,
  };
}

function isEnabled(value: string | undefined) {
  return value?.trim().toLowerCase() === 'true';
}

function hasValue(value: string | undefined) {
  return Boolean(value?.trim());
}
