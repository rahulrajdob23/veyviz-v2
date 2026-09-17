import assert from 'node:assert/strict';
import test from 'node:test';
import { TENANCY_DATABASE, resolveTenancyMongoAuthority } from './mongo.module';

function resolve(env: Record<string, string | undefined>, readFile = () => '') {
  return resolveTenancyMongoAuthority(env, readFile);
}

test('a URI pointing at another service authority refuses to start the process', () => {
  assert.throws(
    () => resolve({ TENANCY_MONGO_URI: 'mongodb://user:pw@mongo:27017/veyviz_alerts' }),
    (error: unknown) => {
      const message = String((error as Error).message);
      // The refusal has to name both databases or the operator cannot tell which end is wrong.
      assert.match(message, /veyviz_tenancy/);
      assert.match(message, /veyviz_alerts/);
      assert.match(message, /Cross-database access is denied/);
      return true;
    },
  );
});

test('an explicit TENANCY_MONGO_DB pointing elsewhere is refused too', () => {
  assert.throws(
    () =>
      resolve({
        TENANCY_MONGO_URI: 'mongodb://mongo:27017/veyviz_tenancy',
        TENANCY_MONGO_DB: 'veyviz_iam',
      }),
    /veyviz_iam/,
  );
});

test('a URI carrying the owned database is accepted', () => {
  assert.deepEqual(resolve({ TENANCY_MONGO_URI: 'mongodb://mongo:27017/veyviz_tenancy' }), {
    uri: 'mongodb://mongo:27017/veyviz_tenancy',
    dbName: TENANCY_DATABASE,
  });
});

test('an explicit correct TENANCY_MONGO_DB is accepted alongside a path-less URI', () => {
  assert.deepEqual(
    resolve({
      TENANCY_MONGO_URI: 'mongodb://mongo:27017',
      TENANCY_MONGO_DB: TENANCY_DATABASE,
    }),
    { uri: 'mongodb://mongo:27017', dbName: TENANCY_DATABASE },
  );
});

// A URI with no database path is not an error: the shared resolver falls back to the default
// database this service passes in, which IS the owned authority. Asserted rather than assumed,
// because the fallback is what decides where a half-configured pod writes.
test('a URI with no database path falls back to the owned authority', () => {
  const authority = resolve({ TENANCY_MONGO_URI: 'mongodb://mongo:27017/' });

  assert.equal(authority.dbName, TENANCY_DATABASE);
  assert.equal(typeof authority.uri, 'string');
});

test('an unconfigured non-production process defaults to the owned authority', () => {
  const authority = resolve({});

  assert.equal(authority.dbName, TENANCY_DATABASE);
  assert.match(authority.uri, /\/veyviz_tenancy$/);
});

// Codex round 2: the one combination with no spec. `TENANCY_MONGO_DB` naming the OWNED database
// while the URI path names another owner's is half-configured either way, and which half wins
// decides where this pod writes. The shared resolver's production rule is the deciding one, so
// both sides of it are pinned rather than left to be discovered in an incident.
//
// Production: the resolver refuses the disagreement outright, before tenancy's own authority
// check ever runs. That refusal is the one that matters, because production is where the wrong
// credentials would be real.
test('production refuses a correct TENANCY_MONGO_DB whose URI path names another authority', () => {
  assert.throws(
    () =>
      resolve({
        NODE_ENV: 'production',
        TENANCY_MONGO_URI: 'mongodb://user:pw@mongo:27017/veyviz_alerts',
        TENANCY_MONGO_DB: TENANCY_DATABASE,
      }),
    /Mongo database mismatch/,
  );
});

// Non-production: the explicit variable wins, so the resolved authority IS veyviz_tenancy and
// tenancy accepts it. Recorded as an accepted outcome, deliberately, rather than tightened here:
// mongoose connects to `dbName`, not to the URI path, so this pod reads and writes its own
// database. What it does NOT do is protect a developer from a URI whose credentials belong to
// another authority — that is the production rule's job, above.
test('outside production the explicit TENANCY_MONGO_DB wins over a wrong URI path', () => {
  const authority = resolve({
    TENANCY_MONGO_URI: 'mongodb://user:pw@mongo:27017/veyviz_alerts',
    TENANCY_MONGO_DB: TENANCY_DATABASE,
  });

  assert.equal(authority.dbName, TENANCY_DATABASE);
  assert.equal(authority.uri, 'mongodb://user:pw@mongo:27017/veyviz_alerts');
});

test('a URI mounted from a file is checked the same way as an inline one', () => {
  assert.throws(
    () =>
      resolveTenancyMongoAuthority(
        { TENANCY_MONGO_URI_FILE: '/run/secrets/mongo-uri' },
        () => 'mongodb://mongo:27017/veyviz_recordings',
      ),
    /veyviz_recordings/,
  );
});
