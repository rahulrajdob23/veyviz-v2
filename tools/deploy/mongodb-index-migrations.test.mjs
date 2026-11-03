// Proves the MongoDB index-migration runner that ships inside
// deploy/helm/veyviz-hub/templates/mongodb-index-migrations.yaml.
//
// The runner is authored inline in the Helm template, the same way the Mongo
// user-reconcile script is, so these tests render the chart and execute the
// exact script bytes that reach the cluster rather than a copy of them.
//
// The behaviour that matters, and that mongoose autoIndex does NOT have:
//   - a declared index whose spec changed is dropped and recreated,
//   - an index nobody declared is never touched,
//   - two runs cannot proceed at once,
//   - anything that fails, fails loudly.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import yaml from 'js-yaml';

import {
  attemptIndexes,
  jobIndexes,
} from '../migrations/20260704-notification-report-delivery-outbox-indexes.mjs';

const CHART = 'deploy/helm/veyviz-hub';
const helmCache = new Map();

test('staging Alerts projector and Ledger owner explicitly share plaintext under global TLS', () => {
  const result = helmTemplate([
    '--set-string', 'runtimePlaceholders.internal-service-tls-enabled=true',
    '--set-string', 'runtimePlaceholders.operations-ledger-service-tls-enabled=false',
  ], { namespace: 'veyviz-staging', values: `${CHART}/veyviz-staging-premium-shared-cost.yaml` });
  assert.equal(result.status, 0, result.stderr);
  const documents = yaml.loadAll(result.stdout).filter(Boolean);
  const config = name => {
    const matches = documents.filter(d => d.kind === 'ConfigMap' && d.metadata.name === name);
    assert.equal(matches.length, 1, `exact rendered ${name}`);
    return matches[0];
  };
  const alerts = config('alerts-service-config'), ledger = config('operations-ledger-config');
  assert.equal(alerts.data.INTERNAL_SERVICE_TLS_ENABLED, 'true');
  assert.equal(alerts.data.OPERATIONS_LEDGER_SERVICE_TLS_ENABLED, 'false');
  assert.equal(ledger.data.OPERATIONS_LEDGER_SERVICE_TLS_ENABLED, 'false');
  const key = 'checksum.veyviz.com/alerts-triage-ledger-transport';
  const affected = documents.filter(d => d.spec?.template?.metadata?.annotations?.[key]);
  assert.deepEqual(affected.map(d => d.metadata.name).sort(), ['alerts-service', 'operations-ledger-service']);
  for (const owner of affected) assert.match(owner.spec.template.metadata.annotations[key], /^sha256:[a-f0-9]{64}$/);
  const changed = helmTemplate([
    '--set-string', 'runtimePlaceholders.internal-service-tls-enabled=true',
    '--set-string', 'runtimePlaceholders.operations-ledger-service-tls-enabled=true',
  ], { namespace: 'veyviz-staging', values: `${CHART}/veyviz-staging-premium-shared-cost.yaml` });
  assert.equal(changed.status, 0, changed.stderr);
  const next = yaml.loadAll(changed.stdout).filter(Boolean);
  const changedOwners = next.filter(d => d.spec?.template?.metadata?.annotations?.[key]);
  assert.deepEqual(changedOwners.map(d => d.metadata.name).sort(), ['alerts-service', 'operations-ledger-service']);
  for (const owner of changedOwners) assert.notEqual(owner.spec.template.metadata.annotations[key], affected.find(d => d.metadata.name === owner.metadata.name).spec.template.metadata.annotations[key]);
});

function helmTemplate(extraArgs = [], target = { namespace: 'veyviz-product', values: `${CHART}/veyviz-product-premium-shared-cost.yaml` }) {
  const cacheKey = JSON.stringify({ extraArgs, target });
  if (helmCache.has(cacheKey)) return helmCache.get(cacheKey);

  const args = [
    'template',
    'index-migrations',
    CHART,
    '--namespace',
    target.namespace,
    '-f',
    `${CHART}/values.yaml`,
    '-f',
    target.values,
    ...extraArgs,
  ];

  let result;
  for (const executable of process.platform === 'win32' ? ['helm.exe', 'helm'] : ['helm']) {
    result = childProcess.spawnSync(executable, args, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (result.error?.code !== 'ENOENT') break;
  }
  helmCache.set(cacheKey, result);
  return result;
}

function renderMigrationJob(extraArgs = [], target) {
  const result = helmTemplate(['-s', 'templates/mongodb-index-migrations.yaml', ...extraArgs], target);
  if (result.status !== 0) return null;
  return yaml.loadAll(result.stdout).filter(Boolean)[0] ?? null;
}

function i1HelmArgs() {
  const values=yaml.load(fs.readFileSync(`${CHART}/veyviz-staging-premium-shared-cost.yaml`, 'utf8'));
  const defaults=yaml.load(fs.readFileSync(`${CHART}/values.yaml`, 'utf8'));
  const authorities=structuredClone(values.mongodbIndexMigrations?.authorities ?? defaults.mongodbIndexMigrations.authorities);
  assert(authorities.length>0 && authorities.every(a=>a.secretPath!=='ANALYTICS_URI'));
  authorities.push({name:'analytics',secretPath:'ANALYTICS_URI',migrations:[{id:'i1-retirement',collections:[]}]});
  return ['--set','mongodbIndexMigrations.i1RetireLegacyActiveIndex=true',
    '--set-json',`mongodbIndexMigrations.authorities=${JSON.stringify(authorities)}`];
}

function runnerSource(i1 = false) {
  const job = i1 ? renderMigrationJob(i1HelmArgs(), {namespace:'veyviz-staging',values:`${CHART}/veyviz-staging-premium-shared-cost.yaml`}) : renderMigrationJob();
  assert.ok(job, 'mongodb-index-migrations Job must render for the production values');
  const script = job.spec.template.spec.containers[0].args[0];
  const start = script.indexOf("<<'JS'\n");
  const end = script.indexOf('\nJS\n');
  assert.ok(start > -1 && end > start, 'runner heredoc not found in the Job script');
  return script.slice(start + "<<'JS'\n".length, end);
}

function migrationPayloadFor(authority, job = renderMigrationJob()) {
  const script = job.spec.template.spec.containers[0].args[0].split('\n');
  const open = script.indexOf(`cat >/tmp/migrations-${authority}.json <<'JSON'`);
  assert.ok(open > -1, `no migration payload rendered for authority ${authority}`);
  const close = script.indexOf('JSON', open);
  return JSON.parse(script.slice(open + 1, close).join('\n'));
}

// ---------------------------------------------------------------------------
// A MongoDB stand-in that records exactly which index and ledger writes the
// runner issues. Only the calls the runner makes are implemented.
// ---------------------------------------------------------------------------
class FakeCollection {
  constructor(name, indexes, log) {
    this.name = name;
    this.indexes = indexes;
    this.log = log;
    this.documents = new Map();
  }

  getIndexes() {
    if (this.indexes === null) {
      const error = new Error('ns does not exist');
      error.codeName = 'NamespaceNotFound';
      error.code = 26;
      throw error;
    }
    return this.indexes.map((index) => ({ ...index }));
  }

  createIndex(key, options) {
    this.log.push({ op: 'createIndex', collection: this.name, key, options });
    if (this.indexes === null) this.indexes = [];
    this.indexes.push({ name: options.name, key, ...options });
    return options.name;
  }

  dropIndex(name) {
    this.log.push({ op: 'dropIndex', collection: this.name, name });
    const before = this.indexes.length;
    this.indexes = this.indexes.filter((index) => index.name !== name);
    if (this.indexes.length === before) throw new Error(`index not found: ${name}`);
  }

  countDocuments(filter) {
    this.log.push({ op: 'countDocuments', collection: this.name, filter });
    return this.testCount ?? 0;
  }

  aggregate(pipeline) {
    this.log.push({ op: 'aggregate', collection: this.name, pipeline });
    return { toArray: () => this.testDuplicates ?? [] };
  }

  findOne(filter) {
    return this.documents.get(filter._id) ?? null;
  }

  updateOne(filter, update, options = {}) {
    const existing = this.documents.get(filter._id);
    const matches = existing ? this.#matches(existing, filter) : false;
    if (matches) {
      this.documents.set(filter._id, { ...existing, ...update.$set });
      this.log.push({ op: 'update', collection: this.name, id: filter._id });
      return { matchedCount: 1 };
    }
    if (!options.upsert) return { matchedCount: 0 };
    if (existing) {
      // Upserting on a filter that pins _id but does not match the stored
      // document is exactly how MongoDB answers a contended lock.
      const error = new Error('E11000 duplicate key error');
      error.code = 11000;
      error.codeName = 'DuplicateKey';
      throw error;
    }
    this.documents.set(filter._id, { _id: filter._id, ...update.$set });
    this.log.push({ op: 'insert', collection: this.name, id: filter._id });
    return { upsertedCount: 1 };
  }

  deleteOne(filter) {
    const existing = this.documents.get(filter._id);
    if (existing && this.#matches(existing, filter)) {
      this.documents.delete(filter._id);
      this.log.push({ op: 'delete', collection: this.name, id: filter._id });
    }
  }

  #matches(document, filter) {
    for (const [field, condition] of Object.entries(filter)) {
      if (field === '$or') {
        if (!condition.some((clause) => this.#matches(document, clause))) return false;
        continue;
      }
      const value = document[field];
      if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
        if ('$lte' in condition && !(value != null && value <= condition.$lte)) return false;
        continue;
      }
      if (condition === null) {
        if (value != null) return false;
        continue;
      }
      if (value !== condition) return false;
    }
    return true;
  }
}

class FakeDb {
  constructor(collections) {
    this.log = [];
    this.collections = new Map();
    for (const [name, indexes] of Object.entries(collections)) {
      this.collections.set(name, new FakeCollection(name, indexes, this.log));
    }
  }

  getName() { return 'veyviz_prod_analytics'; }

  getCollectionInfos(filter) { return this.collections.has(filter.name) ? [{ name: filter.name }] : []; }

  getCollection(name) {
    if (!this.collections.has(name)) {
      this.collections.set(name, new FakeCollection(name, null, this.log));
    }
    return this.collections.get(name);
  }
}

class Quit extends Error {
  constructor(code) {
    super(`quit(${code})`);
    this.code = code;
  }
}

function runRunner({ payload, collections, env = {}, ledgerSeed = {}, counts = {}, duplicates = {} }) {
  const database = new FakeDb(collections);
  for (const [name, value] of Object.entries(counts)) database.getCollection(name).testCount = value;
  for (const [name, value] of Object.entries(duplicates)) database.getCollection(name).testDuplicates = value;
  const ledger = database.getCollection('_veyviz_index_migrations');
  ledger.indexes = [];
  for (const [id, document] of Object.entries(ledgerSeed)) {
    ledger.documents.set(id, { _id: id, ...document });
  }

  const file = path.join(
    os.tmpdir(),
    `veyviz-index-migrations-${process.pid}-${Math.random()}.json`,
  );
  fs.writeFileSync(file, JSON.stringify(payload));

  const output = [];
  let exitCode = 0;
  const context = {
    require: (name) => {
      assert.equal(name, 'fs', 'runner may only require node:fs');
      return fs;
    },
    process: { env: { MIGRATIONS_FILE: file, ...env } },
    db: database,
    print: (line) => output.push(String(line)),
    quit: (code) => {
      throw new Quit(code);
    },
    JSON,
    Date,
    Math,
    Number,
    Boolean,
    Object,
    String,
    Error,
  };

  try {
    vm.runInNewContext(runnerSource(payload.i1RetireLegacyActiveIndex === true), context, { filename: 'apply-index-migrations.js' });
  } catch (error) {
    if (!(error instanceof Quit)) { error.proofLog = database.log; throw error; }
    exitCode = error.code;
  } finally {
    fs.rmSync(file, { force: true });
  }

  return { database, ledger, output, exitCode, log: database.log };
}

const TTL_INDEX = {
  name: 'delivery_job_expires_ttl',
  key: [['expiresAt', 1]],
  options: { expireAfterSeconds: 0 },
};

function payloadOf(indexes, id = 'test-migration') {
  return {
    authority: 'alerts',
    migrations: [{ id, collections: [{ name: 'notification_delivery_jobs', indexes }] }],
  };
}

const indexWrites = (log) =>
  log.filter((entry) => entry.op === 'createIndex' || entry.op === 'dropIndex');

test('an index whose live spec already matches is left alone', () => {
  const { log, output } = runRunner({
    payload: payloadOf([TTL_INDEX]),
    collections: {
      notification_delivery_jobs: [
        { name: '_id_', key: { _id: 1 } },
        { name: 'delivery_job_expires_ttl', key: { expiresAt: 1 }, expireAfterSeconds: 0 },
      ],
    },
  });

  assert.deepEqual(indexWrites(log), []);
  assert.ok(output.some((line) => line.startsWith('mongo-index-unchanged')));
});

test('a changed retention TTL is dropped and recreated, which autoIndex refuses to do', () => {
  // 30 days of retention live, 90 days declared. This is the whole defect:
  // mongoose autoIndex answers this with silence.
  const ninetyDays = { ...TTL_INDEX, options: { expireAfterSeconds: 7776000 } };
  const { log } = runRunner({
    payload: payloadOf([ninetyDays]),
    collections: {
      notification_delivery_jobs: [
        { name: '_id_', key: { _id: 1 } },
        { name: 'delivery_job_expires_ttl', key: { expiresAt: 1 }, expireAfterSeconds: 2592000 },
      ],
    },
  });

  assert.deepEqual(
    indexWrites(log).map((entry) => `${entry.op}:${entry.name ?? entry.options.name}`),
    ['dropIndex:delivery_job_expires_ttl', 'createIndex:delivery_job_expires_ttl'],
  );
  assert.equal(indexWrites(log)[1].options.expireAfterSeconds, 7776000);
});

test('a dropped uniqueness guard is restored, and undeclared indexes are never touched', () => {
  const unique = {
    name: 'delivery_job_tenant_idempotency_unique',
    key: [
      ['tenantId', 1],
      ['idempotencyKey', 1],
    ],
    options: { unique: true },
  };
  const { log, database } = runRunner({
    payload: payloadOf([unique]),
    collections: {
      notification_delivery_jobs: [
        { name: '_id_', key: { _id: 1 } },
        // Declared by the schema, absent from this migration. syncIndexes() would
        // drop it. This runner must not.
        { name: 'delivery_job_provider_due_claim', key: { channel: 1, provider: 1 } },
      ],
    },
  });

  assert.deepEqual(
    indexWrites(log).map((entry) => entry.op),
    ['createIndex'],
  );
  assert.equal(indexWrites(log)[0].options.unique, true);
  assert.ok(
    database
      .getCollection('notification_delivery_jobs')
      .getIndexes()
      .some((index) => index.name === 'delivery_job_provider_due_claim'),
    'an index this migration never declared must survive',
  );
});

test('an index holding a declared key under another name is replaced, not left to conflict', () => {
  const { log } = runRunner({
    payload: payloadOf([TTL_INDEX]),
    collections: {
      notification_delivery_jobs: [
        { name: '_id_', key: { _id: 1 } },
        { name: 'expiresAt_1', key: { expiresAt: 1 } },
      ],
    },
  });

  assert.deepEqual(
    indexWrites(log).map((entry) => `${entry.op}:${entry.name ?? entry.options.name}`),
    ['dropIndex:expiresAt_1', 'createIndex:delivery_job_expires_ttl'],
  );
});

test('the run is recorded, and re-running over a correct database writes no index', () => {
  const collections = {
    notification_delivery_jobs: [
      { name: '_id_', key: { _id: 1 } },
      { name: 'delivery_job_expires_ttl', key: { expiresAt: 1 }, expireAfterSeconds: 0 },
    ],
  };
  const first = runRunner({ payload: payloadOf([TTL_INDEX], 'ttl-migration'), collections });
  const record = first.ledger.findOne({ _id: 'ttl-migration' });
  assert.ok(record, 'the runner must record what it applied');
  assert.equal(record.authority, 'alerts');
  assert.ok(record.appliedAt instanceof Date);

  const second = runRunner({
    payload: payloadOf([TTL_INDEX], 'ttl-migration'),
    collections,
    ledgerSeed: { 'ttl-migration': record },
  });
  assert.deepEqual(indexWrites(second.log), []);
  assert.equal(second.exitCode, 0);
  assert.equal(second.ledger.findOne({ _id: 'ttl-migration' }).unchangedSincePreviousRun, true);
});

test('a lock held by another run refuses to proceed instead of racing it', () => {
  const held = {
    __runner_lock__: { owner: 'someone-else', heartbeatAt: new Date() },
  };
  const { exitCode, log, output } = runRunner({
    payload: payloadOf([TTL_INDEX]),
    collections: { notification_delivery_jobs: [{ name: '_id_', key: { _id: 1 } }] },
    ledgerSeed: held,
  });

  assert.equal(exitCode, 2, 'a contended lock must fail the Job, not pass quietly');
  assert.deepEqual(indexWrites(log), []);
  assert.ok(output.some((line) => line.includes('mongo-index-migration-refused')));
});

test('a lock left behind by a killed run is taken over after the timeout, and released after', () => {
  const stale = {
    __runner_lock__: {
      owner: 'killed-run',
      heartbeatAt: new Date(Date.now() - 60 * 60 * 1000),
    },
  };
  const { exitCode, ledger } = runRunner({
    payload: payloadOf([TTL_INDEX]),
    collections: { notification_delivery_jobs: [{ name: '_id_', key: { _id: 1 } }] },
    ledgerSeed: stale,
    env: { LOCK_TIMEOUT_MINUTES: '15' },
  });

  assert.equal(exitCode, 0);
  assert.equal(ledger.findOne({ _id: '__runner_lock__' }), null, 'the lock must be released');
});

test('a failing index build aborts the run instead of being swallowed', () => {
  // This is the second half of the defect: the old behaviour was a refusal
  // nobody ever saw. A createIndex that MongoDB rejects has to reach the Job's
  // exit code, which is what fails the Helm upgrade.
  const original = FakeCollection.prototype.createIndex;
  FakeCollection.prototype.createIndex = function failing() {
    const error = new Error('E11000 duplicate key error collection: notification_delivery_jobs');
    error.code = 11000;
    throw error;
  };
  try {
    assert.throws(
      () =>
        runRunner({
          payload: payloadOf([TTL_INDEX]),
          collections: { notification_delivery_jobs: [{ name: '_id_', key: { _id: 1 } }] },
        }),
      /duplicate key/,
    );
  } finally {
    FakeCollection.prototype.createIndex = original;
  }
});

test('a failed replacement puts the old unique index back rather than leaving none', () => {
  // The collection has a tenant uniqueness guard that is no longer unique. The
  // replacement build fails - duplicate rows, bad options, a timeout, it does not
  // matter which. What must NOT happen is the run ending with neither index
  // present, because from that moment the database accepts records it should
  // reject and nothing says so.
  const declared = {
    name: 'delivery_job_tenant_idempotency_unique',
    key: [
      ['tenantId', 1],
      ['idempotencyKey', 1],
    ],
    options: { unique: true },
  };
  const original = FakeCollection.prototype.createIndex;
  let target = null;
  let refused = false;
  FakeCollection.prototype.createIndex = function refuseTheNewGuard(key, options) {
    target = this;
    if (!refused && options.unique) {
      refused = true;
      const error = new Error('E11000 duplicate key error collection: notification_delivery_jobs');
      error.code = 11000;
      throw error;
    }
    return original.call(this, key, options);
  };

  try {
    assert.throws(
      () =>
        runRunner({
          payload: payloadOf([declared]),
          collections: {
            notification_delivery_jobs: [
              { name: '_id_', key: { _id: 1 } },
              {
                name: 'delivery_job_tenant_idempotency_unique',
                key: { tenantId: 1, idempotencyKey: 1 },
              },
            ],
          },
        }),
      (error) => {
        assert.match(error.message, /mongo-index-migration-failed/);
        assert.match(error.message, /duplicate key/);
        assert.match(error.message, /previousIndexesRestored=/);
        return true;
      },
    );
  } finally {
    FakeCollection.prototype.createIndex = original;
  }

  assert.ok(target, 'the runner never reached the collection');
  const survivor = target
    .getIndexes()
    .find((index) => index.name === 'delivery_job_tenant_idempotency_unique');
  assert.ok(survivor, 'the guard the migration dropped was never put back');
  assert.deepEqual(survivor.key, { tenantId: 1, idempotencyKey: 1 });
  assert.equal(survivor.unique, undefined, 'the restored index must be the ORIGINAL spec');
});

test('a create that answers success without building the declared spec is caught', () => {
  // MongoDB accepting the call is not proof the guard exists. If the rebuilt
  // index is not the declared one, that is the same outage as a create that
  // threw, and it has to be treated the same way.
  const declared = {
    name: 'delivery_job_tenant_idempotency_unique',
    key: [
      ['tenantId', 1],
      ['idempotencyKey', 1],
    ],
    options: { unique: true },
  };
  const original = FakeCollection.prototype.createIndex;
  let target = null;
  let dropped = false;
  FakeCollection.prototype.createIndex = function loseTheUniqueFlag(key, options) {
    target = this;
    if (!dropped && options.unique) {
      dropped = true;
      const { unique, ...rest } = options;
      return original.call(this, key, rest);
    }
    return original.call(this, key, options);
  };

  try {
    assert.throws(
      () =>
        runRunner({
          payload: payloadOf([declared]),
          collections: {
            notification_delivery_jobs: [
              { name: '_id_', key: { _id: 1 } },
              {
                name: 'delivery_job_tenant_idempotency_unique',
                key: { tenantId: 1, idempotencyKey: 1 },
                sparse: true,
              },
            ],
          },
        }),
      /not present with the declared spec/,
    );
  } finally {
    FakeCollection.prototype.createIndex = original;
  }

  const survivor = target
    .getIndexes()
    .find((index) => index.name === 'delivery_job_tenant_idempotency_unique');
  assert.ok(survivor, 'the original index must be back');
  assert.equal(survivor.sparse, true, 'the restored index must be the ORIGINAL spec');
  assert.equal(survivor.unique, undefined);
});

test('a missing collection is created rather than skipped in silence', () => {
  const { log } = runRunner({
    payload: payloadOf([TTL_INDEX]),
    collections: { notification_delivery_jobs: null },
  });
  assert.deepEqual(
    indexWrites(log).map((entry) => entry.op),
    ['createIndex'],
  );
});

test('no shell call is returned straight out of a try, which mongosh would not catch', () => {
  // This is the greenfield-install outage of 2026-08-07, and the test above could
  // not see it. The runner's logic for an absent collection was always right; the
  // JavaScript was not.
  //
  // mongosh rewrites every shell-API call into an awaited one, EXCEPT in tail
  // position: `return collection.getIndexes()` hands the promise back unawaited
  // and it settles in the caller, outside the try. So the NamespaceNotFound that
  // liveIndexesOf() exists to swallow escaped instead, and the pre-upgrade hook
  // failed the whole release with
  //   MongoServerError: ns does not exist: veyviz_prod_alerts.notification_delivery_jobs
  // on a cluster where, correctly, no collection existed yet.
  //
  // The tests above run the script under node's vm, where every call is
  // synchronous, so they cannot reproduce it -- and did not. This one reads the
  // shipped bytes instead. Measured against mongosh in mongo:7: bare statements
  // and assignments inside a try ARE awaited and ARE caught; only a tail return
  // is not.
  const shellHandles = ['collection', 'handle', 'database', 'db', 'ledger'];
  const offenders = runnerSource()
    .split('\n')
    .map((line, index) => ({ line: line.trim(), number: index + 1 }))
    .filter(({ line }) =>
      shellHandles.some((handle) =>
        new RegExp(`^return\\s+${handle}\\.[A-Za-z_$][\\w$]*\\(`).test(line),
      ),
    );

  assert.deepEqual(
    offenders,
    [],
    'bind the result to a local and return that, so mongosh awaits it inside the try: ' +
      JSON.stringify(offenders),
  );
});

test('the operator migration script and the deployed declaration are one truth', () => {
  // tools/migrations/20260704-*.mjs stays the hand-run dry-run/apply/rollback tool.
  // Nothing called it, which is why the deploy now carries the same index set. If
  // the two ever drift, one of them is lying about what production has.
  const payload = migrationPayloadFor('alerts');
  const migration = payload.migrations.find((entry) => entry.id.startsWith('20260704-'));
  assert.ok(migration, 'the 20260704 delivery outbox migration must be deployed');

  const declared = new Map();
  for (const collection of migration.collections) {
    for (const index of collection.indexes) {
      declared.set(index.name, { key: index.key, options: index.options ?? {} });
    }
  }

  for (const [collection, indexes] of [
    ['notification_delivery_jobs', jobIndexes],
    ['notification_delivery_attempts', attemptIndexes],
  ]) {
    for (const index of indexes) {
      const { name, ...options } = index.options;
      const shipped = declared.get(name);
      assert.ok(shipped, `${collection}: ${name} is in the migration script but not deployed`);
      assert.deepEqual(
        shipped.key,
        Object.entries(index.key),
        `${collection}: ${name} key order differs between script and deployment`,
      );
      assert.deepEqual(shipped.options, options, `${collection}: ${name} options differ`);
    }
  }
});

test('the shipped declaration matches the schemas it claims to migrate', () => {
  // A migration whose spec disagrees with the service schema makes the migration
  // and autoIndex fight each other on every single deploy.
  const source = fs.readFileSync('services/alerts/src/models/delivery-job.model.ts', 'utf8');
  const payload = migrationPayloadFor('alerts');
  const jobs = payload.migrations[0].collections.find(
    (collection) => collection.name === 'notification_delivery_jobs',
  );
  assert.ok(jobs.indexes.length >= 7);
  for (const index of jobs.indexes) {
    assert.ok(
      source.includes(`name: '${index.name}'`),
      `${index.name} is not declared by the alerts schema`,
    );
  }

  // Same declaration, three authorities: the outbox lives in three databases.
  for (const authority of ['reports', 'mobile-experience']) {
    assert.deepEqual(migrationPayloadFor(authority).migrations, payload.migrations);
  }
});

test('incident enrichment index belongs only to the Alerts authority', () => {
  const payload = migrationPayloadFor('alerts-incidents');
  assert.deepEqual(payload.migrations, [
    {
      id: '20261008-alerts-incident-latest-v1',
      collections: [
        {
          name: 'alerts',
          indexes: [
            {
              name: 'alerts_incident_latest_v1',
              key: [
                ['tenantId', 1],
                ['incidentId', 1],
                ['ts', -1],
                ['_id', -1],
              ],
            },
          ],
        },
      ],
    },
  ]);
  for (const authority of ['alerts', 'reports', 'mobile-experience']) {
    assert.ok(
      migrationPayloadFor(authority).migrations.every(
        (migration) => !migration.collections.some((collection) => collection.name === 'alerts'),
      ),
      `${authority} shared outbox declaration must not acquire incident indexes`,
    );
  }
  const script = renderMigrationJob().spec.template.spec.containers[0].args[0];
  assert.match(script, /ALERTS_URI/);
  assert.ok(
    fs
      .readFileSync('services/alerts/src/models/alert.model.ts', 'utf8')
      .includes("name: 'alerts_incident_latest_v1'"),
  );
});

test('staging workspace index migrations match owner schemas without extending the shared delivery anchor', () => {
  const target = { namespace: 'veyviz-staging', values: `${CHART}/veyviz-staging-premium-shared-cost.yaml` };
  const rendered = helmTemplate(['-s', 'templates/mongodb-index-migrations.yaml'], target);
  assert.equal(rendered.status, 0, rendered.stderr);
  const job = renderMigrationJob([], target);
  assert.ok(job, 'staging workspace migration Job must render');
  const values = yaml.load(fs.readFileSync(`${CHART}/values.yaml`, 'utf8'));
  const authorities = values.mongodbIndexMigrations.authorities;
  const workspace = authorities.find(authority => authority.name === 'alerts-workspace');
  const ledger = authorities.find(authority => authority.name === 'operations-ledger-alert-triage');
  assert.equal(workspace.secretPath, 'ALERTS_URI');
  assert.equal(ledger.secretPath, 'OPERATIONS_LEDGER_URI');
  const alertsPayload = migrationPayloadFor('alerts-workspace', job);
  const ledgerPayload = migrationPayloadFor('operations-ledger-alert-triage', job);
  assert.equal(alertsPayload.migrations.length, 2);
  assert.equal(ledgerPayload.migrations.length, 2);
  assert.equal(alertsPayload.migrations[0].id, '20261025-alerts-workspace-v1');
  assert.equal(ledgerPayload.migrations[0].id, '20261025-operations-alert-triage-v1');

  const modelForCollection = {
    alert_triage_receipts: 'services/alerts/src/models/alert-triage.model.ts',
    alert_triage_generations: 'services/alerts/src/models/alert-triage.model.ts',
    alert_preferences: 'services/alerts/src/models/alert-preference.model.ts',
    alert_preference_receipts: 'services/alerts/src/models/alert-preference.model.ts',
    alerts_workflow_outbox: 'services/alerts/src/workflow/alerts-outbox.store.ts',
    alert_incidents: 'services/alerts/src/models/alert-incident.model.ts',
    operations_alert_triage_transitions: 'services/operations-ledger/src/models/operations-alert-triage-transition.model.ts',
    operations_alert_triage_tenant_fences: 'services/operations-ledger/src/models/operations-alert-triage-tenant-fence.model.ts',
  };
  const schemaIndexes = new Map();
  for (const sourcePath of new Set(Object.values(modelForCollection))) {
    const source = fs.readFileSync(sourcePath, 'utf8');
    // These named indexes use flat literal keys and literal options; compare shipped declarations to the actual schema calls.
    for (const match of source.matchAll(/\.index\(\s*(\{[^{}]*\})\s*,\s*(\{[\s\S]*?\})\s*,?\s*\)/g)) {
      const key = vm.runInNewContext(`(${match[1]})`);
      const { name, ...options } = JSON.parse(JSON.stringify(vm.runInNewContext(`(${match[2]})`)));
      if (name) schemaIndexes.set(name, { key: Object.entries(key), options });
    }
  }
  for (const payload of [alertsPayload, ledgerPayload]) {
    for (const collection of payload.migrations[0].collections) {
      assert.ok(modelForCollection[collection.name], `unexpected workspace collection ${collection.name}`);
      const source = fs.readFileSync(modelForCollection[collection.name], 'utf8');
      assert.ok(source.includes(`collection: '${collection.name}'`));
      for (const index of collection.indexes) {
        if (collection.name === 'operations_alert_triage_tenant_fences' && index.name === '_id_') {
          assert.deepEqual(index, { name: '_id_', key: [['_id', 1]] });
          assert.ok(source.includes('_id!: string;'), 'the tenant fence uses Mongo native _id identity');
          continue;
        }
        assert.deepEqual({ key: index.key, options: index.options ?? {} }, schemaIndexes.get(index.name),
          `${collection.name}/${index.name} differs from the owner schema`);
      }
    }
  }
  assert.equal(alertsPayload.migrations[0].collections.reduce((count, collection) => count + collection.indexes.length, 0), 8);
  assert.equal(ledgerPayload.migrations[0].collections.reduce((count, collection) => count + collection.indexes.length, 0), 5);
  assert.deepEqual(ledgerPayload.migrations[0].collections.find(collection => collection.name === 'operations_alert_triage_tenant_fences').indexes,
    [{ name: '_id_', key: [['_id', 1]] }]);
  const workflow = alertsPayload.migrations[0].collections.find(collection => collection.name === 'alerts_workflow_outbox');
  assert.deepEqual(workflow.indexes[0].options, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
  const shared = migrationPayloadFor('alerts', job).migrations;
  assert.deepEqual(shared.map(migration => migration.id), ['20260704-notification-report-delivery-outbox-indexes']);
  for (const authority of ['reports', 'mobile-experience']) {
    assert.deepEqual(migrationPayloadFor(authority, job).migrations, shared);
  }
  assert.ok(shared.every(migration => migration.collections.every(collection => collection.name.startsWith('notification_delivery_'))));
  const script = job.spec.template.spec.containers[0].args[0];
  assert.ok(script.includes('/run/secrets/veyviz/ALERTS_URI'));
  assert.ok(script.includes('/run/secrets/veyviz/OPERATIONS_LEDGER_URI'));
});

test('the shipped native fence index creates an absent collection and leaves an existing native index untouched', () => {
  const target = { namespace: 'veyviz-staging', values: `${CHART}/veyviz-staging-premium-shared-cost.yaml` };
  const payload = migrationPayloadFor('operations-ledger-alert-triage', renderMigrationJob([], target));
  const fence = payload.migrations[0].collections.find(collection => collection.name === 'operations_alert_triage_tenant_fences');
  assert.deepEqual(fence.indexes, [{ name: '_id_', key: [['_id', 1]] }]);
  const scoped = { ...payload, migrations: [{ ...payload.migrations[0], collections: [fence] }] };
  const absent = runRunner({ payload: scoped, collections: { [fence.name]: null } });
  assert.equal(absent.exitCode, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(indexWrites(absent.log))),
    [{ op: 'createIndex', collection: fence.name, key: { _id: 1 }, options: { name: '_id_' } }]);
  assert.deepEqual(JSON.parse(JSON.stringify(absent.database.getCollection(fence.name).getIndexes())), [{ name: '_id_', key: { _id: 1 } }]);
  // Native Mongo getIndexes() includes v:2 but omits unique; no explicit unique:true belongs in this declaration.
  const existing = runRunner({ payload: scoped, collections: { [fence.name]: [{ v: 2, name: '_id_', key: { _id: 1 } }] } });
  assert.equal(existing.exitCode, 0);
  assert.deepEqual(indexWrites(existing.log), [], 'a native _id_ index must never be dropped or rebuilt');
});

test('the Job runs before application pods roll, and is credential-scoped per authority', () => {
  const job = renderMigrationJob();
  assert.equal(job.metadata.annotations['helm.sh/hook'], process.env.I1_NATIVE_TEMPLATE_TEST === '1' ? 'pre-install' : 'pre-upgrade');
  assert.equal(job.spec.template.spec.restartPolicy, 'Never');
  assert.ok(job.spec.activeDeadlineSeconds > 0);

  const container = job.spec.template.spec.containers[0];
  assert.ok(container.resources.limits.cpu && container.resources.limits.memory);
  assert.ok(container.resources.requests.cpu && container.resources.requests.memory);
  assert.equal(
    job.spec.template.spec.volumes.find((volume) => volume.name === 'secret-manager-csi').csi
      .volumeAttributes.secretProviderClass,
    'mongodb-authority-secret-manager',
  );
  for (const authority of ['ALERTS_URI', 'REPORTS_URI', 'MOBILE_EXPERIENCE_URI']) {
    assert.ok(container.args[0].includes(`/run/secrets/veyviz/${authority}`));
  }
});

test('MongoDB admits the migration Job, and admits it before the Job runs', () => {
  // Without this the Job dials MongoDB, the NetworkPolicy drops the packets, the
  // pre-upgrade hook sits there until activeDeadlineSeconds kills it, and Helm
  // rolls the whole release back. It is not enough for the allowance to be in
  // the ingress policy: Helm applies release manifests AFTER pre-upgrade hooks,
  // so on the upgrade that introduces this Job the policy in force is still the
  // previous release's. The allowance therefore has to be a hook of its own,
  // weighted ahead of the Job.
  const rendered = helmTemplate(['-s', 'templates/mongodb-network-policy.yaml']);
  assert.equal(rendered.status, 0, rendered.stderr);
  const policies = yaml.loadAll(rendered.stdout).filter(Boolean);

  const job = renderMigrationJob();
  const jobLabels = job.spec.template.metadata.labels;
  const mongoPort = 27017;

  const admits = (policy) =>
    (policy.spec.ingress ?? []).some(
      (rule) =>
        (rule.from ?? []).some(
          (peer) =>
            peer.podSelector &&
            Object.entries(peer.podSelector.matchLabels).every(
              ([label, value]) => jobLabels[label] === value,
            ),
        ) && (rule.ports ?? []).some((port) => port.port === mongoPort),
    );

  const admitting = policies.filter(admits);
  assert.ok(admitting.length > 0, 'nothing admits the index-migration Job to MongoDB');

  const hook = admitting.find(
    (policy) => policy.metadata.annotations?.['helm.sh/hook'] === 'pre-upgrade',
  );
  assert.ok(hook, 'the allowance must be a pre-upgrade hook, or it arrives after the Job');
  assert.ok(
    Number(hook.metadata.annotations['helm.sh/hook-weight']) <
      Number(job.metadata.annotations['helm.sh/hook-weight']),
    'the allowance must be weighted ahead of the Job it exists for',
  );
  assert.equal(
    hook.metadata.annotations['helm.sh/hook-delete-policy'],
    'before-hook-creation',
    'hook-succeeded would delete the policy again before the Job had started',
  );

  // Narrow, not general: MongoDB pods only, this one Job only, MongoDB port only.
  assert.deepEqual(hook.spec.podSelector.matchLabels, {
    'app.kubernetes.io/name': 'mongodb',
    'app.kubernetes.io/component': 'mongodb',
  });
  assert.equal(hook.spec.ingress.length, 1);
  assert.deepEqual(hook.spec.ingress[0].from, [
    {
      podSelector: {
        matchLabels: {
          'app.kubernetes.io/name': 'mongodb-index-migrations',
          'app.kubernetes.io/component': 'mongodb-index-migrations',
        },
      },
    },
  ]);
  assert.deepEqual(hook.spec.ingress[0].ports, [{ protocol: 'TCP', port: mongoPort }]);

  // And it must not outlive the feature it exists for.
  const withoutMigrations = helmTemplate([
    '-s',
    'templates/mongodb-network-policy.yaml',
    '--set',
    'mongodbIndexMigrations.enabled=false',
  ]);
  assert.equal(withoutMigrations.status, 0, withoutMigrations.stderr);
  assert.equal(
    yaml.loadAll(withoutMigrations.stdout).filter(Boolean).filter(admits).length,
    0,
    'the allowance must disappear with the Job',
  );
});

test('a failing migration fails the deploy instead of passing quietly', () => {
  const job = renderMigrationJob();
  const annotations = job.metadata.annotations;

  // Helm creates a pre-upgrade hook Job and waits for it to reach Complete or
  // Failed. Failed fails the upgrade - but only if nothing deletes the Job out
  // from under that wait, and only if the Job is allowed to reach Failed at all.
  assert.equal(annotations['helm.sh/hook'], process.env.I1_NATIVE_TEMPLATE_TEST === '1' ? 'pre-install' : 'pre-upgrade');
  assert.doesNotMatch(
    annotations['helm.sh/hook-delete-policy'],
    /hook-failed/,
    'hook-failed would delete the evidence and the failure with it',
  );
  assert.equal(job.spec.template.spec.restartPolicy, 'Never');
  assert.ok(
    job.spec.backoffLimit >= 0 && job.spec.backoffLimit <= 3,
    'an unbounded backoffLimit retries past the Helm timeout instead of failing',
  );
  assert.ok(
    job.spec.activeDeadlineSeconds > 0,
    'without a deadline the wait-for-primary loop hangs the upgrade forever',
  );
});

test('the Job disappears when switched off and refuses an unmountable credential', () => {
  assert.equal(renderMigrationJob(['--set', 'mongodbIndexMigrations.enabled=false']), null);

  const bogus = helmTemplate([
    '-s',
    'templates/mongodb-index-migrations.yaml',
    '--set',
    'mongodbIndexMigrations.authorities[0].name=ghost',
    '--set',
    'mongodbIndexMigrations.authorities[0].secretPath=NOT_MOUNTED_URI',
    '--set',
    'mongodbIndexMigrations.authorities[0].migrations[0].id=x',
  ]);
  assert.notEqual(bogus.status, 0, 'an unmounted credential must fail the render');
  assert.match(bogus.stderr, /is not one of mongodb.userReconcile.users/);
});


const i1Old = {name:'rule_episode_one_active',key:{tenantId:1,ruleId:1},unique:true,background:true,partialFilterExpression:{active:true}};
const i1Camera = {name:'rule_episode_camera_active_v2',key:{tenantId:1,registryId:1,ruleId:1},unique:true,background:true,partialFilterExpression:{active:true}};
const i1Identity = {name:'rule_episode_identity',key:{tenantId:1,ruleId:1,episodeId:1},unique:true,background:true};
const i1Collections = () => ({rule_episodes:[{name:'_id_',key:{_id:1}},i1Old,i1Camera,i1Identity],analytics_business_outbox:[{name:'_id_',key:{_id:1}}]});
const i1Payload = () => ({authority:'analytics',migrations:[],i1RetireLegacyActiveIndex:true});

test('I1 cutover drops only the exact old guard after every owner check and records proof', () => {
  const r=runRunner({payload:i1Payload(),collections:i1Collections()});
  assert.deepEqual(indexWrites(r.log).map(x=>x.name),['rule_episode_one_active']);
  assert.equal(r.ledger.documents.get('i1-retire-rule-episode-one-active-v1').status,'verified');
  assert(r.log.findIndex(x=>x.op==='dropIndex')>r.log.findIndex(x=>x.op==='aggregate'));
  const remaining=r.database.getCollection('rule_episodes').getIndexes();
  assert(remaining.some(x=>x.name===i1Camera.name));assert(remaining.some(x=>x.name===i1Identity.name));
});

test('I1 cutover accepts absent or false background metadata without changing uniqueness checks', () => {
  for (const value of [false, undefined]) {
    const collections=i1Collections();
    collections.rule_episodes=collections.rule_episodes.map(index=>{
      if (!['rule_episode_one_active','rule_episode_camera_active_v2','rule_episode_identity'].includes(index.name)) return index;
      const copy={...index};if(value===undefined)delete copy.background;else copy.background=value;return copy;
    });
    const r=runRunner({payload:i1Payload(),collections});
    assert.deepEqual(indexWrites(r.log).map(x=>x.name),['rule_episode_one_active']);
  }
});

test('I1 cutover is idempotent only with a prior verified receipt and current evidence', () => {
  const collections=i1Collections();collections.rule_episodes=collections.rule_episodes.filter(x=>x.name!==i1Old.name);
  assert.throws(()=>runRunner({payload:i1Payload(),collections}),/missing-old-without-receipt/);
  const r=runRunner({payload:i1Payload(),collections,ledgerSeed:{'i1-retire-rule-episode-one-active-v1':{status:'verified',authority:'analytics'}}});
  assert.deepEqual(indexWrites(r.log),[]);assert(r.output.includes('mongo-index-i1-retirement-already-verified'));
});

test('I1 cutover fails before drop for missing or unsupported guards, provenance, duplicates and outbox', () => {
  const cases=[
    x=>{x.collections.rule_episodes=x.collections.rule_episodes.filter(i=>i.name!==i1Camera.name);},
    x=>{x.collections.rule_episodes=x.collections.rule_episodes.map(i=>i.name===i1Old.name?{...i,unique:false}:i);},
    x=>{x.collections.rule_episodes=x.collections.rule_episodes.map(i=>i.name===i1Camera.name?{...i,collation:{locale:'en'}}:i);},
    x=>{x.collections.rule_episodes=x.collections.rule_episodes.map(i=>i.name===i1Old.name?{...i,background:'true'}:i);},
    x=>{x.collections.rule_episodes=x.collections.rule_episodes.map(i=>i.name===i1Camera.name?{...i,background:1}:i);},
    x=>{x.collections.rule_episodes=x.collections.rule_episodes.map(i=>i.name===i1Identity.name?{...i,background:null}:i);},
    x=>{x.counts.rule_episodes=1;},x=>{x.counts.analytics_business_outbox=1;},
    x=>{x.duplicates.rule_episodes=[{n:2}];},x=>{delete x.collections.analytics_business_outbox;},
    x=>{x.payload.authority='alerts';},x=>{x.payload.migrations=[{id:'conflict',collections:[{name:'rule_episodes',indexes:[]}]}];},
  ];
  for(const mutate of cases){
    const x={payload:i1Payload(),collections:i1Collections(),counts:{},duplicates:{}};mutate(x);
    assert.throws(()=>runRunner(x),error=>{assert.match(error.message,/i1-retirement/);assert.deepEqual(indexWrites(error.proofLog),[]);return true;});
  }
});

test('I1 action defaults off and cannot be enabled for a non-analytics authority', () => {
  const normal=runRunner({payload:{authority:'analytics',migrations:[]},collections:i1Collections()});assert.deepEqual(indexWrites(normal.log),[]);
  assert.throws(()=>runRunner({payload:{...i1Payload(),authority:'alerts'},collections:i1Collections()}),/wrong-authority/);
});


test('I1 opt-in requires one owner-scoped analytics authority', () => {
  const target={namespace:'veyviz-staging',values:`${CHART}/veyviz-staging-premium-shared-cost.yaml`};
  const bad=helmTemplate(['-s','templates/mongodb-index-migrations.yaml','--set','mongodbIndexMigrations.i1RetireLegacyActiveIndex=true'],target);
  assert.notEqual(bad.status,0);assert.match(bad.stderr,/exactly one ANALYTICS_URI authority/);
  const invalid=helmTemplate(['-s','templates/mongodb-index-migrations.yaml','--set-string','mongodbIndexMigrations.i1RetireLegacyActiveIndex=true'],target);
  assert.notEqual(invalid.status,0);assert.match(invalid.stderr,/must be boolean/);
  const args=i1HelmArgs();
  const duplicated=JSON.parse(args[3].slice('mongodbIndexMigrations.authorities='.length));
  duplicated.push({name:'analytics-duplicate',secretPath:'ANALYTICS_URI',migrations:[{id:'duplicate',collections:[]}]});
  const duplicate=helmTemplate(['-s','templates/mongodb-index-migrations.yaml','--set','mongodbIndexMigrations.i1RetireLegacyActiveIndex=true','--set-json',`mongodbIndexMigrations.authorities=${JSON.stringify(duplicated)}`],target);
  assert.notEqual(duplicate.status,0);assert.match(duplicate.stderr,/exactly one ANALYTICS_URI authority/);
  const job=renderMigrationJob(args,target);assert(job);
  assert.equal(job.metadata.annotations['helm.sh/hook'],'pre-upgrade');
  assert.equal(migrationPayloadFor('analytics',job).i1RetireLegacyActiveIndex,true);
  const script=job.spec.template.spec.containers[0].args[0];
  const invoked=[...script.matchAll(/MIGRATIONS_FILE=\/tmp\/migrations-([A-Za-z0-9_-]+)\.json mongosh/g)].map(m=>m[1]);
  assert.deepEqual(invoked,['analytics']);
  assert.match(script,/mongo-index-migrations complete authorities=1/);
  const ordinary=renderMigrationJob([],target);
  const defaultInvoked=[...ordinary.spec.template.spec.containers[0].args[0].matchAll(/MIGRATIONS_FILE=\/tmp\/migrations-([A-Za-z0-9_-]+)\.json mongosh/g)].map(m=>m[1]);
  assert(defaultInvoked.includes('alerts')&&defaultInvoked.includes('reports')&&defaultInvoked.includes('mobile-experience'));
});


test('Alerts response policy migration matches its schema and establishes indexes idempotently', () => {
  const target = { namespace: 'veyviz-staging', values: `${CHART}/veyviz-staging-premium-shared-cost.yaml` };
  const payload = migrationPayloadFor('alerts-workspace', renderMigrationJob([], target));
  const values = yaml.load(fs.readFileSync(`${CHART}/values.yaml`, 'utf8'));
  assert.equal(values.mongodbIndexMigrations.authorities.find(a => a.name === 'alerts-workspace').secretPath, 'ALERTS_URI');
  const migration = payload.migrations.find(m => m.id === '20261103-alerts-response-policy-v1');
  assert.equal(migration.addOnly, true);
  assert.equal(migration.collections.length, 1);
  const collection = migration.collections[0];
  assert.equal(collection.name, 'alerts_response_policy_records');
  const source = fs.readFileSync('services/alerts/src/response-policy/response-policy.store.ts', 'utf8');
  assert.match(source, /RESPONSE_POLICY_COLLECTION = 'alerts_response_policy_records'/);
  const schemaIndexes = new Map();
  for (const match of source.matchAll(/ResponsePolicyRecordSchema\.index\(\s*(\{[^{}]*\})\s*,\s*(\{[^{}]*\})\s*\)/g)) {
    const key = vm.runInNewContext(`(${match[1]})`);
    const { name, ...options } = JSON.parse(JSON.stringify(vm.runInNewContext(`(${match[2]})`)));
    schemaIndexes.set(name, { key: Object.entries(key), options });
  }
  assert.equal(collection.indexes.length, 4);
  for (const index of collection.indexes)
    assert.deepEqual({ key: index.key, options: index.options ?? {} }, schemaIndexes.get(index.name));
  assert.deepEqual(collection.indexes[0].options, { unique: true });
  const scoped = { ...payload, migrations: [migration] };
  const absent = runRunner({ payload: scoped, collections: { alerts_response_policy_records: null } });
  assert.equal(absent.exitCode, 0);
  assert.equal(indexWrites(absent.log).filter(x => x.op === 'createIndex').length, 4);
  assert.equal(indexWrites(absent.log).filter(x => x.op === 'dropIndex').length, 0);
  const installed = JSON.parse(JSON.stringify(absent.database.getCollection('alerts_response_policy_records').getIndexes()));
  const repeated = runRunner({ payload: scoped, collections: { alerts_response_policy_records: installed } });
  assert.equal(repeated.exitCode, 0);
  assert.deepEqual(indexWrites(repeated.log), []);
});

test('Alerts response policy add-only migration refuses conflicting identity guards before writes', () => {
  const target = { namespace: 'veyviz-staging', values: `${CHART}/veyviz-staging-premium-shared-cost.yaml` };
  const payload = migrationPayloadFor('alerts-workspace', renderMigrationJob([], target));
  const migration = payload.migrations.find(m => m.id === '20261103-alerts-response-policy-v1');
  const identity = migration.collections[0].indexes[0];
  const matching = { name: identity.name, key: Object.fromEntries(identity.key), ...identity.options };
  const baseline = runRunner({ payload: { ...payload, migrations: [migration] },
    collections: { alerts_response_policy_records: [matching] } });
  assert.equal(baseline.exitCode, 0);
  for (const conflicting of [
    { ...matching, name: 'legacy_identity' },
    { ...matching, key: { tenantId: 1, policyId: 1, kind: 1 } },
    { ...matching, unique: false },
    { ...matching, partialFilterExpression: { kind: 'head' } },
  ]) {
    assert.throws(() => runRunner({ payload: { ...payload, migrations: [migration] },
      collections: { alerts_response_policy_records: [conflicting] } }), error => {
      assert.match(error.message, /mongo-index-add-only-conflict/);
      assert.deepEqual(indexWrites(error.proofLog), []);
      return true;
    });
  }
});

test('Ledger reservation migration adds exactly the two owner indexes and is idempotent', () => {
  const target = { namespace: 'veyviz-staging', values: `${CHART}/veyviz-staging-premium-shared-cost.yaml` };
  const payload = migrationPayloadFor('operations-ledger-alert-triage', renderMigrationJob([], target));
  const migration = payload.migrations.find(m => m.id === '20261103-operations-ledger-fact-reservations-v1');
  assert.equal(migration.addOnly, true);
  assert.deepEqual(migration.collections, [{ name: 'operations_ledger_outbox_events', indexes: [
    { name: 'operations_ledger_fact_reservation_lookup', key: [['tenantId', 1], ['ledgerFactDelivery.body.cameraId', 1], ['ledgerFactDelivery.body.sourceEventIds', 1]], options: { partialFilterExpression: { 'ledgerFactDelivery.body.cameraId': { $exists: true } } } },
    { name: 'operations_ledger_fact_reservation_state', key: [['tenantId', 1], ['ledgerFactDelivery.state', 1]], options: { partialFilterExpression: { 'ledgerFactDelivery.state': { $exists: true } } } },
  ] }]);
  const scoped = { ...payload, migrations: [migration] };
  const absent = runRunner({ payload: scoped, collections: { operations_ledger_outbox_events: null } });
  assert.equal(absent.exitCode, 0);
  assert.equal(indexWrites(absent.log).filter(x => x.op === 'createIndex').length, 2);
  assert.equal(indexWrites(absent.log).filter(x => x.op === 'dropIndex').length, 0);
  const installed = JSON.parse(JSON.stringify(absent.database.getCollection('operations_ledger_outbox_events').getIndexes()));
  const repeated = runRunner({ payload: scoped, collections: { operations_ledger_outbox_events: installed } });
  assert.equal(repeated.exitCode, 0);
  assert.deepEqual(indexWrites(repeated.log), []);
});

test('Ledger add-only migration rejects conflicting definitions before any index write', () => {
  const target = { namespace: 'veyviz-staging', values: `${CHART}/veyviz-staging-premium-shared-cost.yaml` };
  const payload = migrationPayloadFor('operations-ledger-alert-triage', renderMigrationJob([], target));
  const migration = payload.migrations.find(m => m.id === '20261103-operations-ledger-fact-reservations-v1');
  const second = migration.collections[0].indexes[1];
  const matching = { name: second.name, key: Object.fromEntries(second.key), ...second.options };
  for (const conflicting of [
    { ...matching, name: 'another_guard' },
    { ...matching, key: { otherField: 1 } },
    { ...matching, unique: true },
    { ...matching, expireAfterSeconds: 1 },
    { ...matching, partialFilterExpression: { 'ledgerFactDelivery.state': { $exists: false } } },
  ]) {
    assert.throws(() => runRunner({ payload: { ...payload, migrations: [migration] },
      collections: { operations_ledger_outbox_events: [conflicting] } }), error => {
      assert.match(error.message, /mongo-index-add-only-conflict/);
      assert.deepEqual(indexWrites(error.proofLog), []);
      return true;
    });
  }
  assert.throws(() => runRunner({ payload: { ...payload, migrations: [{ ...migration, addOnly: 'true' }] },
    collections: { operations_ledger_outbox_events: null } }), /mongo-index-add-only-invalid/);
});
