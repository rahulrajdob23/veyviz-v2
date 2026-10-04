'use strict';

// Read-only audit of the two retained scheduler proofs. Reads raw Mongo collections only.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const mongoose = require('mongoose');

const root = process.cwd();
const dir = path.join(root, 'artifacts/workflow-recovery-20261001/execution/reports');
const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
const inputs = [
  'scheduler-recovery-assigned-site-five-2026-10-03T07-51-24.753Z-3c863f1d-b355-4e72-a8ad-5fad604bf6d7.json',
  'scheduler-recovery-assigned-site-five-2026-10-03T07-51-53.095Z-554b4fbe-7be7-4aa7-aba5-e0bae5f8a83a.json',
  'scheduler-recovery-assigned-site-five-2026-10-03T07-52-03.616Z-c4fe47b3-b62f-41c3-963c-edd7e454befa.json',
  'scheduler-recovery-assigned-site-five-2026-10-03T07-52-14.798Z-2c04b48e-c5be-4d5d-8c65-ee5ac6510ffc.json',
  'scheduler-recovery-assigned-site-five-2026-10-03T07-52-25.927Z-65154a73-9d29-438b-a9cb-5d4331d93600.json',
];
const outputPath = path.join(dir, `R12-assigned-site-five-independent-cold-${new Date().toISOString().replaceAll(':', '-')}.json`);
const digest = value => createHash('sha256').update(value).digest('hex');

function normalize(value, key = '') {
  if (value instanceof Date) return { $dateMs: value.getTime() };
  if (value == null || typeof value !== 'object') {
    if (typeof value === 'string' && /(?:At|ExpiresAt|Date|Timestamp)$/.test(key)) {
      const parsed = Date.parse(value);
      if (Number.isFinite(parsed)) return { $dateMs: parsed };
    }
    return value;
  }
  if (value._bsontype === 'ObjectId') return String(value);
  if (Buffer.isBuffer(value) || value._bsontype === 'Binary') {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value.buffer ?? []);
    return { $bytesSha256: digest(bytes), length: bytes.length };
  }
  if (Array.isArray(value)) return value.map(item => normalize(item));
  return Object.fromEntries(Object.keys(value).sort().map(name => [name, normalize(value[name], name)]));
}

function datePaths(value, prefix = '', found = {}) {
  if (value instanceof Date) {
    found[prefix || '(root)'] = (found[prefix || '(root)'] ?? 0) + 1;
    return found;
  }
  if (value && typeof value === 'object' && !Buffer.isBuffer(value) && value._bsontype !== 'Binary') {
    for (const [key, item] of Object.entries(value)) datePaths(item, prefix ? `${prefix}.${key}` : key, found);
  }
  return found;
}

function differingPaths(left, right, prefix = '', found = []) {
  if (found.length >= 12) return found;
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) found.push(`${prefix || '(root)'}.length`);
    for (let index = 0; index < Math.min(left.length, right.length) && found.length < 12; index++) {
      differingPaths(left[index], right[index], `${prefix}[${index}]`, found);
    }
    return found;
  }
  if (left && right && typeof left === 'object' && typeof right === 'object' && !Array.isArray(left) && !Array.isArray(right)) {
    for (const key of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
      differingPaths(left[key], right[key], prefix ? `${prefix}.${key}` : key, found);
      if (found.length >= 12) break;
    }
  } else if (JSON.stringify(left) !== JSON.stringify(right)) {
    found.push(prefix || '(root)');
  }
  return found;
}

function projectLike(value, shape) {
  if (Array.isArray(shape)) return Array.isArray(value) ? shape.map((item, index) => projectLike(value[index], item)) : value;
  if (shape && typeof shape === 'object') {
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(shape).map(key => [key, projectLike(value[key], shape[key])]));
  }
  return value;
}

function expectedFor(caseRow, family) {
  if (family === 'R12') return caseRow.facts ?? caseRow.automatic ?? null;
  return caseRow.repeated ?? null;
}

async function auditCase(connection, dbName, caseRow, family) {
  const db = connection.getClient().db(dbName);
  const tenantId = caseRow.tenantId;
  const names = ['reportRuns', 'report_scheduled_ticks', 'notification_delivery_jobs',
    'notification_delivery_attempts', 'report_delivery_event_outbox'];
  const docs = {};
  for (const name of names) docs[name] = await db.collection(name).find({ tenantId }, { maxTimeMS: 5000 }).limit(200).toArray();
  const runs = docs.reportRuns;
  const objectsName = family === 'R12' ? 'fixture_local_objects' : 'fixture_scheduler_objects';
  const effectsName = family === 'R12' ? 'fixture_local_effects' : 'fixture_scheduler_effects';
  const objectKeys = runs.map(row => row.artifact?.objectKey).filter(Boolean);
  const objects = objectKeys.length
    ? await db.collection(objectsName).find({ 'artifact.objectKey': { $in: objectKeys } }, {
        projection: { _id: 1, key: 1, artifact: 1, bytes: 1 }, maxTimeMS: 5000,
      }).limit(200).toArray()
    : [];
  docs.fixture_local_effects = await db.collection(effectsName).find({ tenantId }, { maxTimeMS: 5000 }).limit(200).toArray();
  docs.runs = runs;
  docs.ticks = docs.report_scheduled_ticks;
  docs.jobs = docs.notification_delivery_jobs;
  docs.attempts = docs.notification_delivery_attempts;
  docs.events = docs.report_delivery_event_outbox;
  const objectSummaries = objects.map(row => {
    const bytes = Buffer.isBuffer(row.bytes) ? row.bytes : Buffer.from(row.bytes?.buffer ?? []);
    return { id: String(row._id), key: row.key, objectKey: row.artifact?.objectKey,
      generation: row.artifact?.generation, declaredSha256: row.artifact?.sha256,
      bytesSha256: digest(bytes), bytesLength: bytes.length };
  });
  const runSummaries = docs.runs.map(row => ({
    id: String(row._id), reportRunId: row.reportRunId,
    scope: family === 'R12' && typeof row.scope === 'string' ? JSON.parse(row.scope) : row.scope,
    snapshotSha256: digest(Buffer.from(JSON.stringify(row.snapshot))),
    accessScope: row.snapshot?.accessScope,
    context: row.snapshot?.template?.meta?.runContext,
    frozenWindow: { from: row.snapshot?.template?.meta?.runContext?.from, to: row.snapshot?.template?.meta?.runContext?.to },
    sourceAudit: row.snapshot?.template?.incidentFacts?.sourceAudit,
    sourceAvailability: row.snapshot?.template?.sourceAvailability,
    artifact: row.artifact, summarySaved: typeof row.summary === 'string',
  })).sort((a, b) => String(a.reportRunId).localeCompare(String(b.reportRunId)));
  const tickSummaries = docs.ticks.map(row => ({
    id: String(row._id), tickKey: row.tickKey, completedAt: row.completedAt,
    claimExpiresAt: row.claimExpiresAt, claimToken: row.claimToken,
    executionContext: row.executionContext, lastError: row.lastError,
  }));
  const jobSummaries = docs.jobs.map(row => ({
    id: String(row._id), sourceId: row.sourceId, status: row.status,
    attemptCount: row.attemptCount, providerAcceptanceState: row.providerAcceptanceState,
    providerMessageId: row.providerMessageId, channel: row.channel, provider: row.provider,
    retryAfter: row.retryAfter, claimExpiresAt: row.claimExpiresAt,
    hasPayload: Object.hasOwn(row, 'payload'), hasPendingLifecycleEvent: Object.hasOwn(row, 'pendingLifecycleEvent'),
  }));
  const effectSummaries = docs.fixture_local_effects.map(row => ({
    id: String(row._id), sourceId: row.sourceId, pdfSha256: row.pdfSha256,
    providerMessageId: row.providerMessageId, destination: row.destination,
  }));
  const counts = {
    runs: docs.runs.length, artifacts: docs.runs.filter(row => row.artifact).length,
    objects: objects.length, ticks: docs.ticks.length, jobs: docs.jobs.length,
    attempts: docs.attempts.length, effects: docs.fixture_local_effects.length,
    lifecycleEvents: docs.events.length,
  };
  const observed = family === 'R12' ? expectedFor(caseRow, family) : expectedFor(caseRow, family);
  const expectedCounts = observed?.counts ?? null;
  const normalizedActual = normalize({ counts, runs: runSummaries.map(({ id, ...row }) => row), ticks: tickSummaries.map(({ id, ...row }) => row),
    jobs: jobSummaries.map(({ id, ...row }) => row), effects: effectSummaries.map(({ id, ...row }) => row) });
  let countMatch = null;
  if (expectedCounts) {
    const comparedKeys = family === 'R12'
      ? ['runs', 'artifacts', 'objects', 'ticks', 'jobs', 'attempts', 'effects', 'lifecycleEvents']
      : ['runs', 'ticks', 'jobs', 'attempts', 'effects', 'objects'];
    countMatch = comparedKeys.every(key => Number(expectedCounts[key]) === counts[key]);
  }
  let summaryMatch = null;
  let summaryDiffPaths = [];
  if (family === 'R12' && observed?.runs) {
    const expected = normalize({ runs: observed.runs, ticks: observed.ticks, jobs: observed.jobs, effects: observed.effects });
    const actual = normalize(projectLike({ runs: runSummaries.map(({ id, ...row }) => row), ticks: tickSummaries.map(({ id, ...row }) => row),
      jobs: jobSummaries, effects: effectSummaries.map(({ id, ...row }) => row) },
    { runs: observed.runs, ticks: observed.ticks, jobs: observed.jobs, effects: observed.effects }));
    summaryMatch = JSON.stringify(expected) === JSON.stringify(actual);
    if (!summaryMatch) summaryDiffPaths = differingPaths(expected, actual);
  } else if (family === 'R13' && observed?.frozen) {
    const expected = normalize({
      frozen: observed.frozen,
      ticks: observed.ticks,
      jobs: observed.jobs,
      effects: observed.effects,
      objectBytes: observed.objectBytes,
    });
    const actual = normalize(projectLike({
      frozen: runSummaries.map(({ reportRunId, scope, snapshotSha256, artifact, sourceAvailability, ...rest }) => ({
        reportRunId, scope, snapshotSha256, artifact, sourceAvailability,
        context: docs.runs.find(row => row.reportRunId === reportRunId)?.snapshot?.template?.meta?.runContext,
        accessScope: docs.runs.find(row => row.reportRunId === reportRunId)?.snapshot?.accessScope,
        summary: docs.runs.find(row => row.reportRunId === reportRunId)?.summary,
        analyticsStatus: docs.runs.find(row => row.reportRunId === reportRunId)?.snapshot?.template?.operatorFacts?.status,
      })),
      ticks: tickSummaries.map(({ id, ...row }) => row),
      jobs: jobSummaries.map(({ id, ...row }) => row),
      effects: effectSummaries.map(({ id, ...row }) => row),
      objectBytes: objectSummaries.map(({ key, generation, bytesSha256 }) => ({ key, generation, sha256: bytesSha256 })),
    }, { frozen: observed.frozen, ticks: observed.ticks, jobs: observed.jobs, effects: observed.effects, objectBytes: observed.objectBytes }));
    summaryMatch = JSON.stringify(expected) === JSON.stringify(actual);
    if (!summaryMatch) summaryDiffPaths = differingPaths(expected, actual);
  }
  const allRows = [...docs.runs, ...docs.ticks, ...docs.jobs, ...docs.attempts, ...docs.events,
    ...docs.fixture_local_effects, ...objects];
  const dateTypes = {};
  for (const row of allRows) datePaths(row, '', dateTypes);
  const collectionRows = { ...Object.fromEntries(Object.entries(docs).map(([key, rows]) => [key, rows.length])), objects: objects.length };
  const rawCollectionHashes = Object.fromEntries(Object.entries(docs).map(([key, rows]) => [key,
    digest(Buffer.from(JSON.stringify(normalize([...rows].sort((a, b) => String(a._id).localeCompare(String(b._id)))))))]));
  rawCollectionHashes.objects = digest(Buffer.from(JSON.stringify(normalize([...objects].sort((a, b) => String(a._id).localeCompare(String(b._id)))))));
  return {
    case: caseRow.name, tenantId, status: caseRow.status, countMatch, summaryMatch, summaryDiffPaths,
    counts, expectedCounts, collectionRows, rawCollectionHashes,
    identities: {
      runs: runSummaries.map(({ id, reportRunId, scope, accessScope, context, artifact }) => ({ id, reportRunId, scope, accessScope, context,
        objectKeySha256: artifact?.objectKey ? digest(Buffer.from(artifact.objectKey)) : null, artifactGeneration: artifact?.generation, artifactSha256: artifact?.sha256 })),
      ticks: tickSummaries.map(({ id, tickKey, completedAt, claimExpiresAt, claimToken }) => ({ id, tickKey, completedAt, claimExpiresAt, claimTokenSha256: claimToken ? digest(Buffer.from(String(claimToken))) : null })),
      jobs: jobSummaries.map(({ id, sourceId, status, attemptCount, providerAcceptanceState, providerMessageId }) => ({ id, sourceId, status, attemptCount, providerAcceptanceState, providerMessageIdSha256: providerMessageId ? digest(Buffer.from(String(providerMessageId))) : null })),
      effects: effectSummaries.map(({ id, sourceId, pdfSha256, providerMessageId }) => ({ id, sourceId, pdfSha256, providerMessageIdSha256: providerMessageId ? digest(Buffer.from(String(providerMessageId))) : null })),
      objects: objectSummaries.map(({ id, key, objectKey, generation, declaredSha256, bytesSha256, bytesLength }) => ({ id, keySha256: digest(Buffer.from(String(key))), objectKeySha256: digest(Buffer.from(String(objectKey))), generation, declaredSha256, bytesSha256, bytesLength, bytesMatch: declaredSha256 === bytesSha256 })),
    },
    bsonDatePathCounts: dateTypes,
    caseObservedStateNames: Array.isArray(caseRow.observed) ? caseRow.observed.map(item => item?.stage ?? item?.name ?? null) : undefined,
  };
}

async function main() {
  const sourceReceipts = inputs.map(file => {
    const fullPath = path.join(dir, file), raw = fs.readFileSync(fullPath);
    return { file, sha256: digest(raw), value: JSON.parse(raw) };
  });
  const audit = { schemaVersion: 1, status: 'running', mode: 'read-only-raw-mongo-cold-audit', sourceReceipts: [], cases: [], limits: [
    'Read-only Mongo raw collections; no owner replay, writes, process restarts, or external effects.',
    'Recipient-scope sink addresses and report narrative are not copied into this audit.',
    'BSON Date paths are detected from raw driver-decoded Date values; no source schemas or fake clocks are used.',
  ] };
  try {
    for (const item of sourceReceipts) {
      const receipt = item.value;
      const connection = await mongoose.createConnection(uri, { dbName: receipt.dbName,
        serverSelectionTimeoutMS: 5000, socketTimeoutMS: 10000, readPreference: 'primaryPreferred' }).asPromise();
      try {
        audit.sourceReceipts.push({ file: item.file, sha256: item.sha256, status: receipt.status, dbName: receipt.dbName });
        const family = item.file.startsWith('scheduler-recovery') ? 'R12' : 'R13';
        for (const caseRow of receipt.cases) audit.cases.push(await auditCase(connection, receipt.dbName, caseRow, family));
      } finally {
        await connection.close();
      }
    }
    audit.status = 'completed';
  } catch (error) {
    audit.status = 'failed';
    audit.error = { name: error?.name ?? 'Error', message: String(error?.message ?? error).replace(/mongodb:\/\/\S+/g, '[local-mongo]').slice(0, 300) };
    process.exitCode = 1;
  } finally {
    fs.writeFileSync(outputPath, `${JSON.stringify(audit, null, 2)}\n`, { flag: 'wx' });
    console.log(JSON.stringify({ status: audit.status, output: path.relative(root, outputPath), cases: audit.cases.length,
      countMismatches: audit.cases.filter(row => row.countMatch === false).length,
      summaryMismatches: audit.cases.filter(row => row.summaryMatch === false).length }));
  }
}

main().catch(error => { console.error(String(error?.message ?? error).slice(0, 300)); process.exitCode = 1; });
