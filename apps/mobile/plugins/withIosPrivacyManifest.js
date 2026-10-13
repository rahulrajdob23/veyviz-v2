const { IOSConfig, withInfoPlist } = require('expo/config-plugins');

// These reasons are the aggregate required by the React Native runtime and the
// Expo/AsyncStorage packages currently used by this app. Do not add speculative APIs.
const VEYVIZ_IOS_PRIVACY_MANIFEST = Object.freeze({
  NSPrivacyAccessedAPITypes: [
    {
      NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp',
      NSPrivacyAccessedAPITypeReasons: ['0A2A.1', '3B52.1', 'C617.1'],
    },
    {
      NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace',
      NSPrivacyAccessedAPITypeReasons: ['85F4.1', 'E174.1'],
    },
    {
      NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults',
      NSPrivacyAccessedAPITypeReasons: ['CA92.1'],
    },
    {
      NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime',
      NSPrivacyAccessedAPITypeReasons: ['35F9.1'],
    },
  ],
  NSPrivacyCollectedDataTypes: [],
  NSPrivacyTracking: false,
  NSPrivacyTrackingDomains: [],
});

function resolveUsesNonExemptEncryption(env = process.env) {
  const raw = env.VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION;
  if (raw === undefined || raw.trim() === '') return false;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new Error(
    'VEYVIZ_IOS_USES_NON_EXEMPT_ENCRYPTION must be exactly "true" or "false".',
  );
}

function withIosPrivacyManifest(config) {
  const currentManifest = config.ios?.privacyManifests ?? {};
  config.ios = {
    ...config.ios,
    privacyManifests: IOSConfig.PrivacyInfo.mergePrivacyInfo(
      currentManifest,
      VEYVIZ_IOS_PRIVACY_MANIFEST,
    ),
  };

  config = IOSConfig.PrivacyInfo.withPrivacyInfo(config);
  return withInfoPlist(config, (infoConfig) => {
    infoConfig.modResults.ITSAppUsesNonExemptEncryption = resolveUsesNonExemptEncryption();
    return infoConfig;
  });
}

module.exports = withIosPrivacyManifest;
module.exports.VEYVIZ_IOS_PRIVACY_MANIFEST = VEYVIZ_IOS_PRIVACY_MANIFEST;
module.exports.resolveUsesNonExemptEncryption = resolveUsesNonExemptEncryption;
