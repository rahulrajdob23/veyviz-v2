import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

// Config, not code, is where this app has been silently wrong: no build profile
// set EXPO_PUBLIC_MOBILE_DESIGN_VERSION, so a store or preview build would have
// installed the old interface on the owner's phone while every developer saw
// the new one. Nothing typechecks a JSON file, so these assertions are the only
// thing standing between that mistake and the store.
const read = (name) => JSON.parse(fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'));

const eas = read('eas.json');
const app = read('app.json');
const profiles = Object.entries(eas.build);

test('every build profile ships the interface the owner is actually being shown', () => {
  assert.ok(profiles.length > 0);
  for (const [name, profile] of profiles) {
    assert.equal(
      profile.env?.EXPO_PUBLIC_MOBILE_DESIGN_VERSION,
      'v2',
      `build profile "${name}" would install the old interface`,
    );
  }
});

test('a setting added to one profile is not forgotten in the others', () => {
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

test('the version the phone reports to us is the version it actually is', () => {
  for (const [name, profile] of profiles) {
    assert.equal(
      profile.env?.EXPO_PUBLIC_MOBILE_APP_VERSION,
      app.expo.version,
      `build profile "${name}" would report the wrong app version to support`,
    );
  }
});
