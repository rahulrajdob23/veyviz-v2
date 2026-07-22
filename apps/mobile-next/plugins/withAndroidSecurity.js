const { withAndroidManifest, withMainActivity } = require('expo/config-plugins');

const blockedPermissions = [
  'android.permission.BLUETOOTH',
  'android.permission.CAMERA',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.RECORD_AUDIO',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.WRITE_EXTERNAL_STORAGE',
];

module.exports = function withAndroidSecurity(config) {
  config = withAndroidManifest(config, (androidConfig) => {
    const manifest = androidConfig.modResults.manifest;
    const application = manifest.application?.[0];
    if (!application?.$) {
      throw new Error('Android application manifest entry is missing.');
    }

    application.$['android:allowBackup'] = 'false';
    application.$['android:fullBackupContent'] = 'false';
    application.$['android:usesCleartextTraffic'] = 'false';
    manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';

    const permissions = manifest['uses-permission'] ?? [];
    for (const permissionName of blockedPermissions) {
      const existing = permissions.find(
        (permission) => permission.$?.['android:name'] === permissionName,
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
        contents = contents.replace(
          /(package [^;]+;\s*)/,
          '$1\nimport android.view.WindowManager;\n',
        );
      }
      const signature = 'super.onCreate(savedInstanceState);';
      if (
        contents.includes(signature) &&
        !contents.includes('WindowManager.LayoutParams.FLAG_SECURE')
      ) {
        contents = contents.replace(
          signature,
          `${signature}\n    getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);`,
        );
      }
    } else {
      if (!contents.includes('import android.view.WindowManager')) {
        contents = contents.replace(
          /(package [^\n]+\n)/,
          '$1\nimport android.view.WindowManager\n',
        );
      }
      const signature = 'super.onCreate(savedInstanceState)';
      if (
        contents.includes(signature) &&
        !contents.includes('WindowManager.LayoutParams.FLAG_SECURE')
      ) {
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
