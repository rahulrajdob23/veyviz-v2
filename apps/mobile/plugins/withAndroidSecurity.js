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
    let contents = androidConfig.modResults.contents;
    if (androidConfig.modResults.language === 'java') {
      if (!contents.includes('import android.view.WindowManager;')) {
        contents = contents.replace(/(package [^;]+;\s*)/, '$1\nimport android.view.WindowManager;\n');
      }
      const signature = 'super.onCreate(savedInstanceState);';
      if (contents.includes(signature) && !contents.includes('WindowManager.LayoutParams.FLAG_SECURE')) {
        contents = contents.replace(
          signature,
          `${signature}\n    getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);`,
        );
      }
    } else {
      if (!contents.includes('import android.view.WindowManager')) {
        contents = contents.replace(/(package [^\n]+\n)/, '$1\nimport android.view.WindowManager\n');
      }
      const signature = 'super.onCreate(savedInstanceState)';
      if (contents.includes(signature) && !contents.includes('WindowManager.LayoutParams.FLAG_SECURE')) {
        contents = contents.replace(
          signature,
          `${signature}\n    window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)`,
        );
      }
    }
    androidConfig.modResults.contents = contents;
    return androidConfig;
  });
};
