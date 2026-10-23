import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(new URL('../../services/alerts/package.json', import.meta.url));
// Run after the ordinary Alerts/dependency build with ALERTS_INTEGRATION_MONGO_URI
// and ALERTS_READ_SCOPE_BEFORE_REF=<immutable 40-hex commit before the fix>.
// Uses two uniquely owned databases; never starts a Nest application or authenticates.
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const mongoose = require('mongoose');
const ts = require('typescript');
const { BSON, ObjectId } = mongoose.mongo;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const serviceRoot = path.join(repoRoot, 'services/alerts');
const raw = (rows) => BSON.EJSON.stringify(rows, { relaxed: false });
const sha = (value) => createHash('sha256').update(value).digest('hex');

async function main() {
  const uri = process.env.ALERTS_INTEGRATION_MONGO_URI;
  const beforeRef = process.env.ALERTS_READ_SCOPE_BEFORE_REF;
  assert(uri, 'ALERTS_INTEGRATION_MONGO_URI is required');
  assert(/^[a-f0-9]{40}$/.test(beforeRef || ''), 'immutable before-ref is required');
  const sourceFile = path.join(serviceRoot, 'src/app.service.ts');
  const moduleFile = path.join(serviceRoot, 'dist/app.service.js');
  assert(
    fs.existsSync(moduleFile),
    'ordinary Alerts build is required for compiled sibling dependencies',
  );
  const beforeSource = execFileSync(
    'git',
    ['show', `${beforeRef}:services/alerts/src/app.service.ts`],
    { cwd: repoRoot, encoding: 'utf8', maxBuffer: 1024 * 1024 },
  );
  assert.notEqual(beforeSource, fs.readFileSync(sourceFile, 'utf8'), 'before source must differ');
  function load(source) {
    const output = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2021,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
      },
      reportDiagnostics: true,
    });
    assert.equal(output.diagnostics.length, 0);
    const loaded = new Module(moduleFile);
    loaded.filename = moduleFile;
    loaded.paths = Module._nodeModulePaths(path.dirname(moduleFile));
    loaded._compile(output.outputText, moduleFile);
    return loaded.exports.AppService;
  }
  const Previous = load(beforeSource);
  const Candidate = load(fs.readFileSync(sourceFile, 'utf8'));
  const { AlertIncidentSchema } = require(
    path.join(serviceRoot, 'dist/models/alert-incident.model'),
  );
  const { AlertSchema } = require(path.join(serviceRoot, 'dist/models/alert.model'));
  const connection = await mongoose
    .createConnection(uri, {
      maxPoolSize: 1,
      serverSelectionTimeoutMS: 4000,
      socketTimeoutMS: 4000,
      autoCreate: false,
      autoIndex: false,
    })
    .asPromise();
  const admin = connection.getClient().db('admin').admin();
  const existing = (await admin.listDatabases({ nameOnly: true })).databases.map((row) => row.name);
  const owned = [];
  const fixtureCustody = [];
  const now = Date.now();
  const clock = Date.now;
  Date.now = () => now;
  let primary;
  async function fixture(Service, label) {
    const database = `p01_alerts_read_scope_${randomUUID().replaceAll('-', '')}`;
    assert(!existing.includes(database));
    const db = connection.useDb(database);
    const custody = { label, database };
    owned.push({ database, connection: db, custody });
    const incidents = db.model(`Incident${label}`, AlertIncidentSchema, 'alert_incidents');
    const alerts = db.model(`Alert${label}`, AlertSchema, 'alerts');
    await db.db.createCollection('alert_incidents');
    const row = (id, extra = {}) => ({
      _id: new ObjectId(),
      id,
      tenantId: 'tenant-a',
      siteId: 'site-a',
      cameraId: 'camera-a',
      status: 'active',
      lastSeenAt: now - 120001,
      firstSeenAt: now - 130000,
      severity: 'high',
      severityRank: 2,
      type: 'watchlist_match',
      category: 'suspicious',
      detectionCount: 1,
      activeMatchKey: id,
      ...extra,
    });
    await incidents.collection.insertMany([
      row('expired'),
      row('recent', { lastSeenAt: now - 30000 }),
      row('boundary', { lastSeenAt: now - 120000 }),
      row('episode', { lifecycle: 'rule_episode', lastSeenAt: now - 3600000 }),
      row('closed', { status: 'closed', closedAt: now - 1000 }),
      row('outside-camera', { cameraId: 'camera-b' }),
      row('foreign', { tenantId: 'tenant-b' }),
    ]);
    const stored = () => incidents.collection.find({}).sort({ _id: 1 }).toArray();
    const before = await stored();
    custody.beforeSHA256 = sha(raw(before));
    custody.ownedIDs = before.map((row) => ({ id: row.id, objectId: row._id.toHexString() }));
    return {
      incidents,
      stored,
      before: raw(before),
      service: Object.assign(Object.create(Service.prototype), {
        incidentModel: incidents,
        alertModel: alerts,
      }),
    };
  }
  try {
    const previous = await fixture(Previous, 'Before');
    await assert.rejects(() => previous.service.getIncidentDetail('expired', 'tenant-a', []));
    assert.notEqual(
      raw(await previous.stored()),
      previous.before,
      'negative denied read must reproduce persistence',
    );
    assert.deepEqual(
      (
        await previous.incidents.collection
          .find({ status: 'closed', id: { $in: ['expired', 'outside-camera'] } })
          .toArray()
      )
        .map((row) => row.id)
        .sort(),
      ['expired', 'outside-camera'],
    );
    const current = await fixture(Candidate, 'Current');
    const query = { page: 1, limit: 50, cameraIds: ['camera-a'] };
    const all = await current.service.listIncidents(query, 'tenant-a');
    assert.equal(all.meta.total, 5);
    assert.deepEqual(Object.fromEntries(all.data.map((row) => [row.incidentId, row.status])), {
      recent: 'active',
      boundary: 'active',
      expired: 'closed',
      closed: 'closed',
      episode: 'active',
    });
    for (const [status, ids] of [
      ['active', ['boundary', 'episode', 'recent']],
      ['closed', ['closed', 'expired']],
    ]) {
      const result = await current.service.listIncidents({ ...query, status }, 'tenant-a');
      assert.equal(result.meta.total, ids.length);
      assert.deepEqual(result.data.map((row) => row.incidentId).sort(), ids);
    }
    assert.equal(
      (
        await current.service.listIncidents(
          { ...query, cameraIds: [], status: 'closed' },
          'tenant-a',
        )
      ).meta.total,
      0,
    );
    for (const id of ['expired', 'outside-camera']) {
      await assert.rejects(() => current.service.getIncidentDetail(id, 'tenant-a', []));
    }
    assert.equal(
      (await current.service.getIncidentDetail('expired', 'tenant-a', ['camera-a'])).status,
      'closed',
    );
    assert.deepEqual(
      (
        await current.service.incidentCountsByCamera('tenant-a', [
          { cameraId: 'camera-a', dayStart: now - 86400000 },
        ])
      ).counts,
      [{ cameraId: 'camera-a', count: 3 }],
    );
    assert.equal(
      raw(await current.stored()),
      current.before,
      'all seven stored rows must remain byte-exact',
    );
  } catch (error) {
    primary = error;
  } finally {
    Date.now = clock;
    const cleanupErrors = [];
    for (const row of owned) {
      try {
        row.custody.afterSHA256 = sha(
          raw(
            await row.connection.db
              .collection('alert_incidents')
              .find({})
              .sort({ _id: 1 })
              .toArray(),
          ),
        );
        fixtureCustody.push(row.custody);
      } catch (error) {
        cleanupErrors.push(error);
      }
      try {
        assert(/^p01_alerts_read_scope_[a-f0-9]{32}$/.test(row.database));
        assert(!existing.includes(row.database));
        await row.connection.dropDatabase();
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    try {
      const after = (await admin.listDatabases({ nameOnly: true })).databases.map(
        (row) => row.name,
      );
      assert(
        owned.every((row) => !after.includes(row.database)),
        'owned fixture inverse must complete',
      );
    } catch (error) {
      cleanupErrors.push(error);
    }
    await connection.close();
    if (primary || cleanupErrors.length)
      throw new AggregateError(
        [primary, ...cleanupErrors].filter(Boolean),
        'native incident read regression or owned cleanup failed',
      );
  }
  console.log(
    JSON.stringify({
      pass: true,
      negativeDeniedReadReproduced: true,
      allStoredRowsExact: true,
      ownedFixtureDatabasesAbsent: true,
      fixtureCustody,
      humanFlows: 0,
      graphOwners: 0,
    }),
  );
}
main().catch((error) => {
  console.error(
    JSON.stringify({
      name: error.name,
      message: 'native incident read regression failed; inspect locally, credentials omitted',
    }),
  );
  process.exitCode = 1;
});
