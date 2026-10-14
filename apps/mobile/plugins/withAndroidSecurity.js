const { withAndroidManifest, withMainActivity } = require('expo/config-plugins');

const alwaysBlockedPermissions = [
  'android.permission.BLUETOOTH',
  'android.permission.CAMERA',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.RECORD_AUDIO',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.WRITE_EXTERNAL_STORAGE',
];

const pushPermissions = [
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.READ_APP_BADGE',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.VIBRATE',
  'com.anddoes.launcher.permission.UPDATE_COUNT',
  'com.google.android.c2dm.permission.RECEIVE',
  'com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE',
  'com.htc.launcher.permission.READ_SETTINGS',
  'com.htc.launcher.permission.UPDATE_SHORTCUT',
  'com.huawei.android.launcher.permission.CHANGE_BADGE',
  'com.huawei.android.launcher.permission.READ_SETTINGS',
  'com.huawei.android.launcher.permission.WRITE_SETTINGS',
  'com.majeur.launcher.permission.UPDATE_BADGE',
  'com.oppo.launcher.permission.READ_SETTINGS',
  'com.oppo.launcher.permission.WRITE_SETTINGS',
  'com.sec.android.provider.badge.permission.READ',
  'com.sec.android.provider.badge.permission.WRITE',
  'com.sonyericsson.home.permission.BROADCAST_BADGE',
  'com.sonymobile.home.permission.PROVIDER_INSERT_BADGE',
  'me.everything.badger.permission.BADGE_COUNT_READ',
  'me.everything.badger.permission.BADGE_COUNT_WRITE',
];

// Expo's generated MainActivity does not spell this call the same way every
// time: the current Kotlin template passes `null` (it restores no saved state,
// so expo-splash-screen behaves), older and Java templates pass
// savedInstanceState. The plugin used to match one exact spelling, found
// nothing, and inserted nothing - silently - which left every build of a
// surveillance app with live camera feeds and number plates on screen with no
// screenshot protection at all. Match the call, not one spelling of it.
const SUPER_ON_CREATE = /super\.onCreate\([^)]*\);?/;

// Exported so a test can run it against the real MainActivity.kt on disk. The
// previous test only grepped this file's own source for the string FLAG_SECURE,
// which passed happily while the insertion never fired.
function applyScreenCaptureProtection(contents, language) {
  const java = language === 'java';
  const importLine = java
    ? 'import android.view.WindowManager;'
    : 'import android.view.WindowManager';
  if (!contents.includes(importLine)) {
    contents = contents.replace(
      java ? /(package [^;]+;\s*)/ : /(package [^\n]+\n)/,
      `$1\n${importLine}\n`,
    );
  }

  // Already applied by an earlier prebuild. Inserting again would call
  // setFlags twice.
  if (contents.includes('WindowManager.LayoutParams.FLAG_SECURE')) {
    return contents;
  }

  if (!SUPER_ON_CREATE.test(contents)) {
    throw new Error(
      'withAndroidSecurity could not find the super.onCreate call in MainActivity, so screen-capture protection was not applied. Fix the anchor in apps/mobile/plugins/withAndroidSecurity.js before building - failing the build is the point, because the alternative is shipping camera feeds and number plates that any screenshot can capture.',
    );
  }

  const setFlags = java
    ? 'getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);'
    : 'window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)';
  return contents.replace(SUPER_ON_CREATE, (call) => `${call}\n    ${setFlags}`);
}

function applyFontScaleConfig(application, packageName) {
  const activities = (application.activity || []).filter((activity) => {
    const name = activity.$ && activity.$['android:name'];
    return name === '.MainActivity' || (packageName && name === packageName + '.MainActivity');
  });
  if (activities.length !== 1) {
    throw new Error('withAndroidSecurity requires exactly one MainActivity to handle fontScale; found ' + activities.length + '.');
  }
  const attributes = activities[0].$;
  const current = attributes['android:configChanges'] || '';
  if (!current.split('|').some((flag) => flag.trim() === 'fontScale')) {
    attributes['android:configChanges'] = current ? current + '|fontScale' : 'fontScale';
  }
}

module.exports = function withAndroidSecurity(config, options = {}) {
  const pushEnabled =
    options.enablePushNotifications === true ||
    process.env.EXPO_PUBLIC_MOBILE_PUSH_ENABLED === 'true';
  const blockedPermissions = [...alwaysBlockedPermissions, ...(pushEnabled ? [] : pushPermissions)];

  config = withAndroidManifest(config, (androidConfig) => {
    const manifest = androidConfig.modResults.manifest;
    const application = manifest.application && manifest.application[0];
    if (!application || !application.$) {
      throw new Error('Android application manifest entry is missing.');
    }

    // Let ReactActivity handle OS text-size changes without recreating the activity.
    applyFontScaleConfig(application, androidConfig.android && androidConfig.android.package);

    application.$['android:allowBackup'] = 'false';
    application.$['android:fullBackupContent'] = 'false';
    application.$['android:usesCleartextTraffic'] = 'false';
    manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';

    const permissions = manifest['uses-permission'] || [];
    if (pushEnabled) {
      for (const permission of permissions) {
        if (pushPermissions.includes(permission.$ && permission.$['android:name'])) {
          delete permission.$['tools:node'];
        }
      }
    }
    for (const permissionName of blockedPermissions) {
      const existing = permissions.find(
        (permission) => permission.$ && permission.$['android:name'] === permissionName,
      );
      if (existing) {
        existing.$['tools:node'] = 'remove';
      } else {
        permissions.push({
          $: {
            'android:name': permissionName,
            'tools:node': 'remove',
          },
        });
      }
    }
    manifest['uses-permission'] = permissions;
    return androidConfig;
  });

  return withMainActivity(config, (androidConfig) => {
    androidConfig.modResults.contents = applyScreenCaptureProtection(
      androidConfig.modResults.contents,
      androidConfig.modResults.language,
    );
    return androidConfig;
  });
};

module.exports.applyScreenCaptureProtection = applyScreenCaptureProtection;

module.exports.applyFontScaleConfig = applyFontScaleConfig;
