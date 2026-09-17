import assert from 'node:assert/strict';
import test from 'node:test';
import { INTEGRATION_HUB_DATABASE, resolveIntegrationHubMongoAuthority } from './mongo.module';

function resolve(env: Record<string, string | undefined>, readFile = () => '') {
  return resolveIntegrationHubMongoAuthority(env, readFile);
}

test('a URI pointing at another service authority refuses to start the process', () => {
  assert.throws(
    () => resolve({ INTEGRATION_HUB_MONGO_URI: 'mongodb://user:pw@mongo:27017/veyviz_alerts' }),
    (error: unknown) => {
      const message = String((error as Error).message);
      // The refusal has to name both databases or the operator cannot tell which end is wrong.
      assert.match(message, /veyviz_integration_hub/);
      assert.match(message, /veyviz_alerts/);
      assert.match(message, /Cross-database access is denied/);
      return true;
    },
  );
});

test('an explicit INTEGRATION_HUB_MONGO_DB pointing elsewhere is refused too', () => {
  assert.throws(
    () =>
      resolve({
        INTEGRATION_HUB_MONGO_URI: 'mongodb://mongo:27017/veyviz_integration_hub',
        INTEGRATION_HUB_MONGO_DB: 'veyviz_tenancy',
      }),
    /veyviz_tenancy/,
  );
});

test('a URI carrying the owned database is accepted', () => {
  assert.deepEqual(
    resolve({ INTEGRATION_HUB_MONGO_URI: 'mongodb://mongo:27017/veyviz_integration_hub' }),
    {
      uri: 'mongodb://mongo:27017/veyviz_integration_hub',
      dbName: INTEGRATION_HUB_DATABASE,
    },
  );
});

test('an explicit correct INTEGRATION_HUB_MONGO_DB is accepted alongside a path-less URI', () => {
  assert.deepEqual(
    resolve({
      INTEGRATION_HUB_MONGO_URI: 'mongodb://mongo:27017',
      INTEGRATION_HUB_MONGO_DB: INTEGRATION_HUB_DATABASE,
    }),
    { uri: 'mongodb://mongo:27017', dbName: INTEGRATION_HUB_DATABASE },
  );
});

test('a URI with no database path falls back to the owned authority', () => {
  const authority = resolve({ INTEGRATION_HUB_MONGO_URI: 'mongodb://mongo:27017/' });

  assert.equal(authority.dbName, INTEGRATION_HUB_DATABASE);
  assert.equal(typeof authority.uri, 'string');
});

test('an unconfigured non-production process defaults to the owned authority', () => {
  const authority = resolve({});

  assert.equal(authority.dbName, INTEGRATION_HUB_DATABASE);
  assert.match(authority.uri, /\/veyviz_integration_hub$/);
});

// Production is where the wrong credentials would be real. The shared resolver refuses the
// disagreement outright, before this service's own authority check ever runs.
test('production refuses a correct MONGO_DB whose URI path names another authority', () => {
  assert.throws(
    () =>
      resolve({
        NODE_ENV: 'production',
        INTEGRATION_HUB_MONGO_URI: 'mongodb://user:pw@mongo:27017/veyviz_alerts',
        INTEGRATION_HUB_MONGO_DB: INTEGRATION_HUB_DATABASE,
      }),
    /Mongo database mismatch/,
  );
});

// Non-production: the explicit variable wins, so the resolved authority IS the owned one and this
// service accepts it. Recorded as an accepted outcome, deliberately, rather than tightened here:
// mongoose connects to `dbName`, not to the URI path. What it does NOT do is protect a developer
// from a URI whose credentials belong to another authority — that is the production rule's job.
test('outside production the explicit MONGO_DB wins over a wrong URI path', () => {
  const authority = resolve({
    INTEGRATION_HUB_MONGO_URI: 'mongodb://user:pw@mongo:27017/veyviz_alerts',
    INTEGRATION_HUB_MONGO_DB: INTEGRATION_HUB_DATABASE,
  });

  assert.equal(authority.dbName, INTEGRATION_HUB_DATABASE);
  assert.equal(authority.uri, 'mongodb://user:pw@mongo:27017/veyviz_alerts');
});

test('a URI mounted from a file is checked the same way as an inline one', () => {
  assert.throws(
    () =>
      resolveIntegrationHubMongoAuthority(
        { INTEGRATION_HUB_MONGO_URI_FILE: '/run/secrets/mongo-uri' },
        () => 'mongodb://mongo:27017/veyviz_recordings',
      ),
    /veyviz_recordings/,
  );
});

test('production with no URI at all refuses, rather than defaulting to a dev host', () => {
  assert.throws(
    () => resolve({ NODE_ENV: 'production' }),
    /Generic MONGO_URI fallback is forbidden in production/,
  );
});
