// Android push credentials, and nothing else. Everything static about this app
// still lives in app.json - Expo reads that first and hands it here as `config`,
// so this file only adds the one field that cannot be written down.
//
// Two separate credentials make an Android notification possible, and only one
// of them is an app config field at all:
//
//   * Firebase's `google-services.json` carries the sender identity the app is
//     built with. It has to reach `expo prebuild`, so it is named here.
//   * The Google service-account key that lets Expo's push service call FCM V1
//     never touches the app bundle. It is uploaded to EAS once with
//     `eas credentials`; eas.json has no field for it (see
//     tools/pushCredentials.contract.test.mjs for the measurement).
//
// The path arrives in GOOGLE_SERVICES_JSON, which is the name EAS Build gives a
// file-type environment variable: EAS materialises the file on the build machine
// and sets the variable to wherever it landed. Locally an operator exports the
// same variable pointing at their own copy. Either way the path is a value at
// build time and never a string in this repository - the credential lives
// outside it, and tools/pushCredentials.contract.test.mjs fails if a path to it
// is ever pasted into a tracked file.
//
// Android only, deliberately. There is no Apple developer account and no APNs
// credential, so `config.ios` is passed through untouched and nothing here
// configures an iOS push path.
const fs = require('node:fs');

module.exports = ({ config }) => {
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON?.trim();
  const pushEnabled = process.env.EXPO_PUBLIC_MOBILE_PUSH_ENABLED === 'true';

  // Both switches, because both are what the running app checks:
  // pushRegistrationEnabled() in src/redesign-v2/push/registerDeviceForPush.ts
  // requires the flag AND a non-empty EXPO_PUBLIC_EAS_PROJECT_ID. Checking only
  // the flag accepts a build that declares push on, embeds the Firebase config,
  // and then registers no handset at all - and it also makes the refusal below
  // say the wrong thing, because without a project id the app never asks for
  // notification permission in the first place.
  if (pushEnabled && !process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim()) {
    throw new Error(
      'Push is switched on (EXPO_PUBLIC_MOBILE_PUSH_ENABLED=true) but EXPO_PUBLIC_EAS_PROJECT_ID is not set. ' +
        'The app never asks for a push token without it, so this build would register no handset at all. ' +
        'Create the EAS project and set it, or turn push off.',
    );
  }

  // A build with push switched on but no Firebase config is the failure this
  // program keeps finding elsewhere in its own deploys: it succeeds, installs,
  // asks the owner for notification permission, and then never receives a single
  // notification, with nothing anywhere saying why. Refuse it here, while the
  // operator is still standing at a terminal.
  if (pushEnabled && !googleServicesFile) {
    throw new Error(
      'Push is switched on (EXPO_PUBLIC_MOBILE_PUSH_ENABLED=true) but GOOGLE_SERVICES_JSON is not set. ' +
        'This build would ask for notification permission and could never receive one. ' +
        'Point GOOGLE_SERVICES_JSON at the Firebase android config supplied out of band, or turn push off.',
    );
  }

  if (googleServicesFile) {
    if (!fs.existsSync(googleServicesFile)) {
      throw new Error(
        'GOOGLE_SERVICES_JSON points at a file that is not there, so the Android build would carry no FCM ' +
          'sender identity. Check the path on this machine; it is never read from the repository.',
      );
    }

    // Whatever this names is copied byte-for-byte into android/app/ by
    // `expo prebuild` and packaged into the APK, unread and unchecked. The two
    // Android push credentials are both .json files handed out by the same
    // Firebase console page, so the likeliest mistake here ships the FCM V1
    // private key to every handset. Fail on the shape instead.
    let parsed = null;
    try {
      parsed = JSON.parse(fs.readFileSync(googleServicesFile, 'utf8'));
    } catch {
      parsed = null;
    }
    if (parsed?.type === 'service_account') {
      throw new Error(
        'GOOGLE_SERVICES_JSON points at a Google service-account key, not the Firebase android config. ' +
          'That is the FCM V1 credential: this build would copy its private key into the app bundle and ' +
          'ship it to every handset. Upload it to EAS once with `eas credentials` instead, and point this ' +
          'variable at google-services.json.',
      );
    }
    if (!parsed?.project_info) {
      throw new Error(
        // Naming the key without quoting it, because the leak gate forbids the
        // quoted form: that is what a real Firebase payload looks like.
        'GOOGLE_SERVICES_JSON does not point at a Firebase android config - it has no project_info block. ' +
          'Whatever it names would be copied into the app bundle unread. Download google-services.json for ' +
          'ai.veyviz.mobile.v1 from the Firebase console.',
      );
    }
  }

  return {
    ...config,
    android: {
      ...config.android,
      // Omitted rather than set to undefined when there is no credential: a
      // present-but-empty key reads as "configured" to anyone inspecting the
      // resolved config.
      ...(googleServicesFile ? { googleServicesFile } : {}),
    },
  };
};
