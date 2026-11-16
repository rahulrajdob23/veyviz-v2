import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

// Config, not code, is where this app has been silently wrong: a setting that
// reaches one build profile and not the others installs a different app on the
// owner's phone from the one every developer sees. Nothing typechecks a JSON
// file, so these assertions are the only thing standing between that mistake
// and the store. (There used to be a check here that every profile selected the
// v2 interface. The v1 shell is gone, so v2 is the only thing that can be
// built and there is no longer a wrong answer to guard against.)
const read = (name) => JSON.parse(fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'));

const eas = read('eas.json');
const app = read('app.json');
const profiles = Object.entries(eas.build);

test('a setting added to one profile is not forgotten in the others', () => {
  assert.ok(profiles.length > 0);
  const keys = profiles.map(([name, profile]) => [
    name,
    Object.keys(profile.env ?? {})
      .filter((key) => key.startsWith('EXPO_PUBLIC_'))
      .sort(),
  ]);
  const [firstName, expected] = keys[0];
  for (const [name, actual] of keys.slice(1)) {
    assert.deepEqual(actual, expected, `build profile "${name}" differs from "${firstName}"`);
  }
});

// Which server a build talks to is decided here and nowhere else, and getting it
// wrong is invisible until someone signs in: the app looks perfectly healthy and
// is simply pointed at the wrong company's data, or at a host that does not
// answer at all. The two internal profiles are the ones an owner or a tester
// installs, so they follow the environment currently being stood up - staging.
// "production" is deliberately left on the production address; changing it is a
// release decision, not a config tidy-up.
const STAGING_ORIGIN = 'https://staging.veyviz.com';
const PRODUCTION_ORIGIN = 'https://hub.veyviz.com';
const EXPECTED_ORIGIN = {
  'development-simulator': STAGING_ORIGIN,
  preview: STAGING_ORIGIN,
  'release-apk': STAGING_ORIGIN,
  'customer-apk': 'https://app.veyviz.com',
  'native-proof': STAGING_ORIGIN,
  'play-internal-test': STAGING_ORIGIN,
  production: PRODUCTION_ORIGIN,
};

test('each build profile talks to the environment it says it does', () => {
  for (const [name, profile] of profiles) {
    const origin = EXPECTED_ORIGIN[name];
    assert.ok(origin, `build profile "${name}" has no declared environment`);
    assert.equal(profile.env.EXPO_PUBLIC_API_BASE_URL, origin, `"${name}" API address`);
    // Sign-in has to be trusted against the same host that serves the API, or a
    // build accepts tokens minted by a different environment.
    assert.equal(
      profile.env.EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUER_REALM_BASE_URLS,
      `${origin}/keycloak/realms`,
      `"${name}" would trust sign-in from a different environment than it reads data from`,
    );
  }
});

test('the version the phone reports to us is the version it actually is', () => {
  for (const [name, profile] of profiles) {
    assert.equal(
      profile.env?.EXPO_PUBLIC_MOBILE_APP_VERSION,
      app.expo.version,
      `build profile "${name}" would report the wrong app version to support`,
    );
  }
});

test('push registration is explicit and enabled only in the approved Android release profiles', () => {
  for (const [name, profile] of profiles) {
    assert.equal(
      profile.env.EXPO_PUBLIC_MOBILE_PUSH_ENABLED,
      ['release-apk', 'customer-apk', 'play-internal-test'].includes(name) ? 'true' : 'false',
    );
    assert.equal(profile.env.EXPO_PUBLIC_EAS_PROJECT_ID, app.expo.extra.eas.projectId);
  }
});

test('the Play internal-test bundle preserves the approved staging APK configuration and signing', () => {
  const apk = eas.build['release-apk'];
  const bundle = eas.build['play-internal-test'];
  assert.deepEqual(bundle.env, apk.env);
  assert.equal(bundle.env.EXPO_PUBLIC_API_BASE_URL, STAGING_ORIGIN);
  assert.equal(bundle.env.EXPO_PUBLIC_MOBILE_PUSH_ENABLED, 'true');
  assert.equal(bundle.env.EXPO_PUBLIC_EAS_PROJECT_ID, app.expo.extra.eas.projectId);
  assert.equal(bundle.distribution, 'store');
  assert.equal(bundle.developmentClient, false);
  assert.equal(bundle.pnpm, apk.pnpm);
  assert.equal(bundle.autoIncrement ?? false, false);
  assert.equal(bundle.ios, undefined);
  assert.equal(bundle.credentialsSource, undefined);
  assert.deepEqual(bundle.android, { ...apk.android, buildType: 'app-bundle' });
  assert.equal(bundle.android.credentialsSource, 'local');
  assert.equal(eas.submit['play-internal-test'], undefined, 'building does not configure store submission');
});
