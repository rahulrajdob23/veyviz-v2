import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const MOBILE_ROOT = path.resolve(HERE, '..');
const OWN_PATH = 'tools/pushCredentials.contract.test.mjs';

// What Expo hands app.config.js: the static config from app.json, already
// unwrapped from its `expo` key.
const staticConfig = JSON.parse(fs.readFileSync(path.join(MOBILE_ROOT, 'app.json'), 'utf8')).expo;

// What a real Firebase android config looks like, to the depth app.config.js
// checks. Written to a temp file: the credential never exists in this tree.
function writeCredential(payload = { project_info: { project_id: 'veyviz-test' }, client: [] }) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-push-')), 'fb.json');
  fs.writeFileSync(file, typeof payload === 'string' ? payload : JSON.stringify(payload));
  return file;
}

function resolveConfig(env) {
  const saved = {};
  for (const key of [
    'GOOGLE_SERVICES_JSON',
    'EXPO_PUBLIC_MOBILE_PUSH_ENABLED',
    'EXPO_PUBLIC_EAS_PROJECT_ID',
  ]) {
    saved[key] = process.env[key];
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  try {
    delete require.cache[require.resolve(path.join(MOBILE_ROOT, 'app.config.js'))];
    return require(path.join(MOBILE_ROOT, 'app.config.js'))({
      config: JSON.parse(JSON.stringify(staticConfig)),
    });
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('the app config carries the Firebase credential the build machine was given', () => {
  const supplied = writeCredential();
  const resolved = resolveConfig({ GOOGLE_SERVICES_JSON: supplied });
  assert.equal(resolved.android.googleServicesFile, supplied);
  // Literals, not `staticConfig.slug`: comparing the resolved value to the clone
  // it was made from passes when app.json loses the field entirely.
  assert.equal(resolved.android.package, 'ai.veyviz.mobile.v1');
  assert.equal(resolved.slug, 'veyviz-mobile-app-v1');
  // Same reason, for the one plugin that is a privacy control rather than a
  // feature: the deep-equal below proves this file did not drop it, not that
  // app.json still declares it.
  assert.ok(
    resolved.plugins.includes('./plugins/withAndroidSecurity.js'),
    'app.json no longer registers the FLAG_SECURE recent-apps shield',
  );
  // The credential is the ONLY thing this file may add. Sampling three fields
  // misses a dynamic config that quietly rewrites the version every other gate
  // reads from app.json, or returns `plugins: []` and drops withAndroidSecurity
  // - the FLAG_SECURE recent-apps shield. Pin the whole surface instead.
  delete resolved.android.googleServicesFile;
  assert.deepEqual(resolved, staticConfig);
});

// There is no Apple developer account and no APNs credential. An iOS push
// credential appearing here would be a claim the product cannot honour, so the
// iOS half of the config must come out exactly as it went in.
test('nothing configures an iOS push credential', () => {
  const supplied = writeCredential();
  const resolved = resolveConfig({ GOOGLE_SERVICES_JSON: supplied });
  assert.deepEqual(resolved.ios, staticConfig.ios);
  assert.equal(resolved.ios.googleServicesFile, undefined);
});

// Absent must read as absent, not as an empty setting somebody later mistakes
// for a configured one.
test('no credential leaves the android config untouched rather than half-set', () => {
  const resolved = resolveConfig({});
  assert.equal('googleServicesFile' in resolved.android, false);
  assert.deepEqual(resolved.android, staticConfig.android);
});

// The whole point of the guard: a build that switches push on without the
// credential installs happily, asks the owner for notification permission, and
// then never delivers anything - with nothing on the phone or in the build log
// saying why.
test('push switched on without a credential refuses to configure', () => {
  assert.throws(
    () =>
      resolveConfig({
        EXPO_PUBLIC_MOBILE_PUSH_ENABLED: 'true',
        EXPO_PUBLIC_EAS_PROJECT_ID: 'a-project-id',
      }),
    /GOOGLE_SERVICES_JSON is not set/,
  );
});

// The flag alone is not what turns push on. pushRegistrationEnabled() in
// src/redesign-v2/push/registerDeviceForPush.ts also requires the project id, so
// a build with the flag set and no project id embeds the Firebase config and
// still registers nothing.
test('push switched on without an EAS project id refuses to configure', () => {
  assert.throws(
    () =>
      resolveConfig({
        EXPO_PUBLIC_MOBILE_PUSH_ENABLED: 'true',
        GOOGLE_SERVICES_JSON: writeCredential(),
      }),
    /EXPO_PUBLIC_EAS_PROJECT_ID is not set/,
  );
});

test('a credential path that is not there refuses to configure', () => {
  assert.throws(
    () => resolveConfig({ GOOGLE_SERVICES_JSON: path.join(os.tmpdir(), 'veyviz-absent-fb.json') }),
    /points at a file that is not there/,
  );
});

// prebuild copies whatever this names into android/app/google-services.json
// byte-for-byte and gradle packages it. The two Android credentials are both
// .json files from the same Firebase console page, so a mixup here does not fail
// loudly - it ships the FCM V1 private key inside every installed app.
test('the FCM service-account key is refused rather than packaged into the app', () => {
  assert.throws(
    () =>
      resolveConfig({
        GOOGLE_SERVICES_JSON: writeCredential({
          type: 'service_account',
          private_key: '-----BEGIN PRIVATE KEY-----',
        }),
      }),
    /service-account key/,
  );
});

test('a file that is not a Firebase android config refuses to configure', () => {
  for (const payload of ['{}', 'not json at all', JSON.stringify({ client: [] })]) {
    assert.throws(
      () => resolveConfig({ GOOGLE_SERVICES_JSON: writeCredential(payload) }),
      /no project_info block/,
      `accepted ${payload}`,
    );
  }
});

// ---------------------------------------------------------------------------
// The leak gate.
//
// Both Android push credentials live outside this repository. The way they get
// in is not a dramatic one - somebody pastes the absolute path into app.json or
// eas.json to make a build work on their own machine, and the commit both breaks
// every other machine and publishes where the key is kept. This fails on that,
// and on the credential's own contents, before it can be committed.
//
// ponytail: the content scan covers tracked files under apps/mobile only. That
// is where an app or build config can legitimately name these credentials, and a
// repo-wide scan is red on arrival - the deploy runbooks and the archived task
// log quote operator paths of exactly this shape by design, and measured today
// the credential-filename pattern below also hits four files repo-wide, all of
// them the internal-HTTP truststore (`internal-http-truststore.jks`), which is
// not a push or signing credential. Widen it by moving this scan up a level if a
// second consumer of these credentials ever appears; it needs those carve-outs
// first. Under apps/mobile it is clean.
const FORBIDDEN_CONTENT = [
  {
    // The credential's own filename reached through any separator. This is the
    // one that does not care whose machine or which OS: EAS Build workers are
    // Linux and the development-simulator profile is macOS, so a drive letter is
    // the LEAST likely shape a leaked path takes. A bare mention with no
    // separator in front of it is not a path - which is why .gitignore's own
    // lines and the comments above do not fire.
    what: 'a path to a push or signing credential',
    pattern:
      /[\\/][^\s"'`,;)\]]*(?:google-services\.json|googleservice-info\.plist|\.(?:keystore|jks|p8|p12))\b/i,
  },
  {
    what: 'an absolute path on somebody’s machine to a .json credential',
    pattern: /(?:^|[^A-Za-z0-9_])[A-Za-z]:[\\/][^\s"'`,;)\]]*\.json/,
  },
  {
    what: 'a path through a "secure" directory to a .json credential',
    pattern: /secure[\\/][^\s"'`,;)\]]*\.json/i,
  },
  {
    what: 'the contents of a Google service-account key',
    pattern: /"type"\s*:\s*"service_account"|BEGIN PRIVATE KEY/,
  },
  {
    what: 'the contents of a Firebase android config',
    pattern: /"mobilesdk_app_id"|"project_info"|"current_key"/,
  },
];

// Extensions, not a list of three literal names. The four signing extensions
// .gitignore names have no fixed filename at all - an Android keystore is
// whatever it was called when it was generated - and a three-name allowlist
// misses every one of them. `git add -f` walks past .gitignore in one step, so
// this is the only thing left standing between the app's signing key and the
// repository.
const FORBIDDEN_NAME =
  /^(?:google-services\.json|googleservice-info\.plist|credentials\.json)$|\.(?:keystore|jks|p8|p12)$/i;

function trackedFiles(cwd) {
  return execFileSync('git', ['ls-files', '-z'], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean);
}

test('no push credential path or payload is committed under apps/mobile', () => {
  const offences = [];
  for (const relative of trackedFiles(MOBILE_ROOT)) {
    // This file names the shapes it forbids, so it cannot be one of its own
    // subjects. Nothing else is exempt.
    if (relative === OWN_PATH) continue;
    const absolute = path.join(MOBILE_ROOT, relative);
    let stat;
    try {
      stat = fs.statSync(absolute);
    } catch {
      continue; // tracked but not on disk (a sparse or partial checkout)
    }
    if (stat.size > 2 * 1024 * 1024) continue;
    const buffer = fs.readFileSync(absolute);
    if (buffer.subarray(0, 8000).includes(0)) continue; // binary asset
    const source = buffer.toString('utf8');
    for (const { what, pattern } of FORBIDDEN_CONTENT) {
      const match = source.match(pattern);
      if (match) offences.push(`${relative} contains ${what}: ${match[0].trim()}`);
    }
  }
  assert.deepEqual(offences, [], offences.join('\n'));
});

// A path can be argued about; the credential file itself being tracked cannot.
// This one is cheap enough to run over the whole repository index, and it runs
// on the filename alone - the content scan above skips binaries, and a keystore
// is binary.
test('no credential file is tracked anywhere in the repository', () => {
  const tracked = trackedFiles(MOBILE_ROOT).map((relative) => path.join('apps/mobile', relative));
  const repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: MOBILE_ROOT,
    encoding: 'utf8',
  }).trim();
  const everything = trackedFiles(repoRoot).concat(tracked);
  const offences = everything.filter((relative) => FORBIDDEN_NAME.test(path.basename(relative)));
  assert.deepEqual(offences, [], offences.join('\n'));
});

// The only build path anybody in this repo has actually used copies this app to
// a short path by hand, from a list written down in the README. A file missing
// from that list is not a documentation defect: `expo prebuild` resolves app.json
// alone when app.config.js is absent, so the copy silently loses both the
// credential wiring and every refusal above, builds green, installs, and
// registers nothing.
test('the documented copy-to-short-path build list names every config file', () => {
  const readme = fs.readFileSync(path.join(MOBILE_ROOT, 'README.md'), 'utf8');
  const copyList = /Copy ([\s\S]*?jest configs)\./.exec(readme);
  assert.ok(copyList, 'README.md no longer contains the copy list this asserts against');
  for (const name of ['App.tsx', 'app.json', 'app.config.js', 'eas.json', 'package.json']) {
    assert.ok(copyList[1].includes(name), `the README build copy list omits ${name}`);
    assert.ok(fs.existsSync(path.join(MOBILE_ROOT, name)), `${name} is named but does not exist`);
  }
});

// eas.json is measured here rather than remembered, because the obvious place to
// put an FCM key path is a field that does not exist. The eas.json schema
// (@expo/eas-json build/submit types, eas-cli 21.8.0) has exactly one
// service-account-key path - `submit.<profile>.android.serviceAccountKeyPath` -
// and that is the Google Play Developer API key used to upload a build to the
// store, not the FCM V1 key. Store submission is not authorised, and the FCM key
// belongs on EAS's servers via `eas credentials`, never in a file here.
test('no credential path is declared in eas.json', () => {
  const eas = JSON.parse(fs.readFileSync(path.join(MOBILE_ROOT, 'eas.json'), 'utf8'));
  const serialised = JSON.stringify(eas);
  assert.equal(
    /serviceAccountKeyPath|ascApiKeyPath|keystorePath/.test(serialised),
    false,
    'eas.json names a credential file path; credentials are managed by EAS, not committed here',
  );
  // The first customer release uses the owner's approved key supplied out of band.
  for (const [name, profile] of Object.entries(eas.build)) {
    if (['release-apk', 'play-internal-test', 'native-proof'].includes(name)) {
      assert.equal(profile.android?.credentialsSource, 'local', `${name} uses the approved release key`);
      assert.notEqual(profile.credentialsSource, 'local', 'release signing is Android only');
      continue;
    }
    assert.notEqual(profile.credentialsSource, 'local', `build profile "${name}"`);
    assert.notEqual(profile.android?.credentialsSource, 'local', `build profile "${name}" android`);
  }
});
