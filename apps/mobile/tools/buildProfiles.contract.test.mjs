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

test('the version the phone reports to us is the version it actually is', () => {
  for (const [name, profile] of profiles) {
    assert.equal(
      profile.env?.EXPO_PUBLIC_MOBILE_APP_VERSION,
      app.expo.version,
      `build profile "${name}" would report the wrong app version to support`,
    );
  }
});
