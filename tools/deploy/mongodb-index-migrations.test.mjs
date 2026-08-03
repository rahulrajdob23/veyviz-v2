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

function helmTemplate(extraArgs = []) {
  const cacheKey = extraArgs.join(',');
  if (helmCache.has(cacheKey)) return helmCache.get(cacheKey);

  const args = [
    'template',
    'index-migrations',
    CHART,
    '--namespace',
    'veyviz-product',
    '-f',
    `${CHART}/values.yaml`,
    '-f',
    `${CHART}/veyviz-product-premium-shared-cost.yaml`,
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

function renderMigrationJob(extraArgs = []) {
  const result = helmTemplate(['-s', 'templates/mongodb-index-migrations.yaml', ...extraArgs]);
  if (result.status !== 0) return null;
  return yaml.loadAll(result.stdout).filter(Boolean)[0] ?? null;
}

function runnerSource() {
  const job = renderMigrationJob();
  assert.ok(job, 'mongodb-index-migrations Job must render for the production values');
  const script = job.spec.template.spec.containers[0].args[0];
  const start = script.indexOf("<<'JS'\n");
  const end = script.indexOf('\nJS\n');
  assert.ok(start > -1 && end > start, 'runner heredoc not found in the Job script');
  return script.slice(start + "<<'JS'\n".length, end);
}

function migrationPayloadFor(authority) {
  const job = renderMigrationJob();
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

function runRunner({ payload, collections, env = {}, ledgerSeed = {} }) {
  const database = new FakeDb(collections);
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
    vm.runInNewContext(runnerSource(), context, { filename: 'apply-index-migrations.js' });
  } catch (error) {
    if (!(error instanceof Quit)) throw error;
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

test('the Job runs before application pods roll, and is credential-scoped per authority', () => {
  const job = renderMigrationJob();
  assert.equal(job.metadata.annotations['helm.sh/hook'], 'pre-upgrade');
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
