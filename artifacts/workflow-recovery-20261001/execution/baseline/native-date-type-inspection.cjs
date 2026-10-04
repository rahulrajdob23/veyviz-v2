'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const mongoose = require('mongoose');

const root = process.cwd();
const base = path.join(root, 'artifacts/workflow-recovery-20261001/execution');
const inputs = {
  direct: 'analytics/direct-fact-reconnect-real-owner-2026-10-02T14-11-32.334Z-a6f0e0a8-79b2-4acf-b764-3f9d73f236b7.json',
  summary: 'reports/summary-admission-real-analytics-2026-10-02T11-11-32.936Z-464a76fb-9c0b-44bf-9b4c-88434e1bdef3.json',
  recovery: 'lpr-effects/recovery-conflicts-real-mongo-2026-10-02T10-03-40.288Z-88e92c54-b76c-4746-b539-8838713f843f.json',
  lprReports: 'reports/lpr-facts-admission-2026-10-02T13-00-20.619Z-3f5e3d9b-4840-4478-9f24-2b7972689384.json',
};
const mongoUri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const sampleLimit = 100;
const rowLimit = 3;
const dateSets = {
  camera_calibrations: ['createdAt', 'updatedAt', 'publishedAt', 'frame.capturedAt'],
  camera_calibration_frames: ['capturedAt', 'createdAt'],
  camera_calibration_readiness: ['checkedAt', 'appliedAt', 'receivedAt'],
  perimeter_events: ['tsDate'],
  reportRuns: ['frozenAt'],
  lpr_outbox_events: ['occurredAt', 'nextAttemptAt', 'publishedAt'],
  lpr_analytics_summary_facts: ['receivedAt'],
};

function readReceipt(name) {
  const file = path.join(base, inputs[name]);
  const raw = fs.readFileSync(file);
  const receipt = JSON.parse(raw);
  return {
    receipt,
    sha256: createHash('sha256').update(raw).digest('hex'),
    relativePath: `artifacts/workflow-recovery-20261001/execution/${inputs[name]}`,
  };
}

function validReceipt(name, receipt) {
  if (name === 'direct') return receipt.completed === true && /^workflow-direct-fact-[0-9a-f-]{36}$/.test(receipt.tenantId ?? '') && receipt.defaultAnalyticsDatabaseUsed === true;
  if (name === 'summary') return receipt.completed === true && /^workflow-summary-admission-[0-9a-f-]{36}$/.test(receipt.tenantId ?? '') && typeof receipt.dbName === 'string' && receipt.checks?.every(row => row.passed === true);
  if (name === 'recovery') return receipt.completed === true && typeof receipt.dbName === 'string' && receipt.checks?.every(row => row.pass === true);
  return name === 'lprReports' && receipt.status === 'passed' && /^fixture-lpr-facts-[0-9a-f-]{36}$/.test(receipt.tenantId ?? '') && typeof receipt.dbName === 'string';
}

function dateProjection(field) {
  const source = `$${field}`;
  const type = { $type: source };
  return {
    type,
    epochMs: {
      $cond: [
        { $eq: [type, 'date'] },
        { $toLong: source },
        null,
      ],
    },
  };
}

async function inspect(connection, dbName, tenantId, collectionName, dateFields) {
  const projection = { _id: { $toString: '$_id' } };
  for (const field of dateFields) projection[field.replaceAll('.', '__')] = dateProjection(field);
  const docs = await connection.getClient().db(dbName).collection(collectionName).aggregate([
    { $match: { tenantId } },
    { $limit: sampleLimit },
    { $project: projection },
  ], { maxTimeMS: 5000 }).toArray();
  const typeCounts = Object.fromEntries(dateFields.map(field => [field, {}]));
  for (const doc of docs) {
    for (const field of dateFields) {
      const type = doc[field.replaceAll('.', '__')].type;
      typeCounts[field][type] = (typeCounts[field][type] ?? 0) + 1;
    }
  }
  return {
    collection: collectionName,
    tenantMatchedSampleCount: docs.length,
    sampleLimit,
    typeCounts,
    rows: docs.slice(0, rowLimit).map(doc => ({
      id: doc._id,
      dates: Object.fromEntries(dateFields.map(field => {
        const value = doc[field.replaceAll('.', '__')];
        return [field, { type: value.type, epochMs: value.epochMs }];
      })),
    })),
  };
}

async function main() {
  if (!fs.existsSync(path.join(root, 'services'))) throw new Error('run_from_repository_root_required');
  const loaded = Object.fromEntries(Object.keys(inputs).map(name => [name, readReceipt(name)]));
  for (const [name, item] of Object.entries(loaded)) {
    if (!validReceipt(name, item.receipt)) throw new Error(`invalid_or_incomplete_receipt:${name}`);
  }

  const defaultDb = loaded.summary.receipt.dbName;
  const analyticsConfig = fs.readFileSync(path.join(root, 'services/analytics/src/config/analytics-database.ts'), 'utf8');
  if (!analyticsConfig.includes(`ANALYTICS_DEFAULT_DATABASE = '${defaultDb}'`)) throw new Error('analytics_default_database_pin_mismatch');

  const scopes = [
    { proof: 'direct', dbName: defaultDb, tenantId: loaded.direct.receipt.tenantId, collections: ['camera_calibrations', 'camera_calibration_frames', 'camera_calibration_readiness', 'perimeter_events'] },
    { proof: 'summary', dbName: defaultDb, tenantId: loaded.summary.receipt.tenantId, collections: ['camera_calibrations', 'camera_calibration_frames', 'camera_calibration_readiness', 'perimeter_events', 'reportRuns'] },
    { proof: 'lprReports', dbName: loaded.lprReports.receipt.dbName, tenantId: loaded.lprReports.receipt.tenantId, collections: ['lpr_outbox_events', 'reportRuns'] },
  ];
  if (!/^workflow_lpr_effects_[a-f0-9]{32}$/.test(loaded.recovery.receipt.dbName)) throw new Error('recovery_database_scope_mismatch');
  if (!/^workflow_lpr_facts_[a-f0-9]{32}$/.test(loaded.lprReports.receipt.dbName)) throw new Error('lpr_reports_database_scope_mismatch');
  if (loaded.recovery.receipt.tenantId) throw new Error('recovery_receipt_scope_changed_review_required');
  const skipped = {
    proof: 'recovery',
    dbName: loaded.recovery.receipt.dbName,
    status: 'skipped_fail_closed',
    reason: 'retained receipt has no tenantId; no collection query is made without an owned tenant manifest',
    collectionsWouldContain: ['lpr_outbox_events', 'lpr_analytics_summary_facts'],
  };

  const receipt = {
    schemaVersion: 1,
    runId: randomUUID(),
    capturedAt: new Date().toISOString(),
    status: 'running',
    mode: 'read_only_bson_date_type_sample',
    limits: { sampleRowsPerTenantCollection: sampleLimit, detailRowsPerTenantCollection: rowLimit, maxTimeMSPerCollection: 5000 },
    sourceReceipts: Object.fromEntries(Object.entries(loaded).map(([name, item]) => [name, { path: item.relativePath, sha256: item.sha256 }])),
    skipped: [skipped],
    scopes: [],
  };
  let conn;
  try {
    conn = await mongoose.createConnection(mongoUri, {
      dbName: defaultDb,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 10000,
      readPreference: 'primaryPreferred',
    }).asPromise();
    // This receipt names its isolated UUID database but omitted its generated tenant. Bind only
    // the fixture namespace used by that exact runner; no unqualified collection read is made.
    const recoveryDb = loaded.recovery.receipt.dbName;
    const recoveryTenants = await conn.getClient().db(recoveryDb).collection('lpr_visit_sessions').aggregate([
      { $match: { tenantId: { $regex: '^fixture-decisions-[0-9a-f-]{36}$' } } },
      { $group: { _id: '$tenantId' } }, { $limit: 2 },
    ], { maxTimeMS: 5000 }).toArray();
    if (recoveryTenants.length !== 1) throw new Error('recovery_owned_tenant_binding_ambiguous');
    scopes.push({ proof: 'recovery', dbName: recoveryDb, tenantId: recoveryTenants[0]._id,
      collections: ['lpr_outbox_events', 'lpr_analytics_summary_facts'] });
    receipt.skipped = [];
    receipt.recoveryTenantBinding = { source: 'receipt-owned UUID database, unique source-declared fixture-decisions tenant in native visit owner',
      runnerSha256: createHash('sha256').update(fs.readFileSync(path.join(base, 'lpr-effects/recovery-conflicts-real-mongo.cjs'))).digest('hex') };
    for (const scope of scopes) {
      const collections = [];
      for (const collectionName of scope.collections) {
        collections.push(await inspect(conn, scope.dbName, scope.tenantId, collectionName, dateSets[collectionName]));
      }
      receipt.scopes.push({ proof: scope.proof, dbName: scope.dbName, tenantId: scope.tenantId, collectionCount: collections.length, collections });
    }
    receipt.status = 'completed';
  } catch (error) {
    receipt.status = 'failed';
    receipt.error = { name: error?.name ?? 'Error', message: String(error?.message ?? error).replace(/mongodb:\/\/\S+/g, '[local-mongo]').slice(0, 240) };
    process.exitCode = 1;
  } finally {
    if (conn) await conn.close();
    receipt.capturedAt = new Date().toISOString();
    const outputDir = path.join(base, 'baseline');
    fs.mkdirSync(outputDir, { recursive: true });
    const output = path.join(outputDir, `native-date-type-inspection-${receipt.capturedAt.replaceAll(':', '-')}-${receipt.runId}.json`);
    fs.writeFileSync(output, `${JSON.stringify(receipt, null, 2)}\n`, { flag: 'wx' });
    console.log(JSON.stringify({ status: receipt.status, output: path.relative(root, output), scopes: receipt.scopes.length, skipped: receipt.skipped.length }));
  }
}

main().catch(error => {
  console.error(String(error?.message ?? error).slice(0, 240));
  process.exitCode = 1;
});
