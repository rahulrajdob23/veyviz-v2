'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Agent, request } = require('node:https');
const { resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const host = 'ingest-staging.veyviz.com';
const id = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const maxBindings = 128;

function scenario(args) {
  const [mode, registryId, revision, ...entries] = args;
  assert(id.test(registryId ?? ''), 'CAMERA_ID_REQUIRED');
  if (mode === 'watch' || mode === 'sync') {
    const durationSeconds = revision === undefined ? undefined : Number(revision);
    assert(!entries.length && (durationSeconds === undefined || (/^[1-9]\d*$/.test(revision) && durationSeconds <= 86400)),
      'INVALID_WATCH_DURATION');
    return { mode, registryId, durationSeconds, apply: mode === 'sync' };
  }
  if (mode === 'inspect' || mode === 'resume' || mode === 'discover') {
    assert(args.length === 2, 'UNEXPECTED_CAMERA_ARGUMENTS');
    return { mode, registryId };
  }
  assert(['apply', 'publish', 'repeat', 'publish-redis', 'repeat-redis', 'cross'].includes(mode) && /^[1-9][0-9]*$/.test(revision ?? '') &&
    Number.isSafeInteger(Number(revision)), 'EXPECTED_PROJECTION_SEQUENCE_REQUIRED');
  if (mode === 'apply') {
    assert(entries.length === 0, 'UNEXPECTED_APPLY_ARGUMENTS');
    return { mode, registryId, projectionSeq: Number(revision) };
  }
  if (mode === 'cross') {
    const [bindingId, boundaryId, entriesIn, entriesOut] = entries;
    assert(entries.length === 4 && id.test(bindingId) && id.test(boundaryId) &&
      [entriesIn, entriesOut].every(value => /^(0|[1-9][0-9]*)$/.test(value) && Number.isSafeInteger(Number(value))),
    'EXPLICIT_CROSSING_ARGUMENTS_REQUIRED');
    return { mode, registryId, projectionSeq: Number(revision), bindingId, boundaryId,
      entryDelta: Number(entriesIn), exitDelta: Number(entriesOut) };
  }
  let intervalSeconds;
  let cycles;
  if (mode.startsWith('repeat')) {
    const interval = entries.shift();
    intervalSeconds = Number(interval);
    assert(/^[1-9]\d*$/.test(interval ?? '') && intervalSeconds <= 86400, 'INVALID_REPEAT_INTERVAL');
    if (entries[0]?.startsWith('--cycles=')) {
      const count = entries.shift().slice('--cycles='.length);
      cycles = Number(count);
      assert(/^[1-9]\d*$/.test(count) && Number.isSafeInteger(cycles), 'INVALID_REPEAT_CYCLES');
    }
  }
  assert(entries.length > 0 && entries.length <= maxBindings, 'EXPLICIT_BINDING_COUNTS_REQUIRED');
  const counts = new Map();
  for (const entry of entries) {
    const [bindingId, rawCount, extra] = entry.split('=');
    const count = Number(rawCount);
    assert(extra === undefined && id.test(bindingId) && /^(0|[1-9][0-9]*)$/.test(rawCount ?? '') &&
      Number.isSafeInteger(count) && !counts.has(bindingId), 'INVALID_BINDING_COUNT');
    counts.set(bindingId, count);
  }
  return { mode, registryId, projectionSeq: Number(revision), counts, intervalSeconds, cycles };
}

function readSchedule(args) {
  assert(args.length === 2, 'SCHEDULE_PATH_REQUIRED');
  const plan = JSON.parse(readFileSync(args[1], 'utf8'));
  assert(plan && ['https', 'redis'].includes(plan.transport) && id.test(plan.registryId ?? '') &&
    Number.isSafeInteger(plan.projectionSeq) && plan.projectionSeq > 0 &&
    Array.isArray(plan.steps) && plan.steps.length > 0 && plan.steps.length <= 1000, 'INVALID_MEASUREMENT_SCHEDULE');
  const mode = plan.transport === 'https' ? 'scheduled-https' : 'publish-redis';
  const steps = plan.steps.map(step => {
    assert(step && Number.isSafeInteger(step.waitSeconds) && step.waitSeconds >= 0 && step.waitSeconds <= 86400,
      'INVALID_SCHEDULE_WAIT');
    if (step.counts === null) return { waitSeconds: step.waitSeconds, options: null };
    assert(step.counts && typeof step.counts === 'object' && !Array.isArray(step.counts), 'EXPLICIT_BINDING_COUNTS_REQUIRED');
    const entries = Object.entries(step.counts).map(([bindingId, value]) => {
      assert(Number.isSafeInteger(value) && value >= 0, 'INVALID_BINDING_COUNT');
      return `${bindingId}=${value}`;
    });
    const bindingOptions = scenario([plan.transport === 'https' ? 'publish' : 'publish-redis',
      plan.registryId, String(plan.projectionSeq), ...entries]);
    return { waitSeconds: step.waitSeconds, options: { ...bindingOptions, mode } };
  });
  assert(steps.some(step => step.options), 'SCHEDULE_REQUIRES_MEASUREMENT');
  return { mode: 'schedule', registryId: plan.registryId, steps };
}

function api(agent, operation, path, body, headers = {}) {
  const bytes = Buffer.isBuffer(body) ? body : body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = request({ agent, hostname: host, path: `/ingest-api/api/${path}`,
      method: bytes ? 'POST' : 'GET', rejectUnauthorized: true, headers: {
        accept: 'application/json', ...headers,
        ...(bytes ? { 'content-type': 'application/json', 'content-length': bytes.length } : {}),
      } }, res => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new Error(`${operation}_HTTP_${res.statusCode}`));
      }
      const chunks = [];
      let size = 0;
      res.on('error', reject);
      res.on('data', chunk => {
        size += chunk.length;
        if (size > 8 * 1024 * 1024) req.destroy(new Error('REPLY_TOO_LARGE'));
        else chunks.push(chunk);
      });
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks))); }
        catch { reject(new Error('INVALID_JSON_REPLY')); }
      });
    });
    const deadline = setTimeout(() => req.destroy(new Error('REQUEST_TIMEOUT')), 30_000);
    req.on('close', () => clearTimeout(deadline));
    req.on('error', reject);
    req.end(bytes);
  });
}

async function discoverWork(send, sourceInstanceId, projection) {
  const query = { requestId: randomUUID(), sourceInstanceId,
    contractVersion: 'measurement-runtime-work.v1', registryId: projection.registryId };
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data: { session, work } } = await send('WORK_DISCOVERY', 'service-clients/measurement-runtime/session', query);
    assert(session.state === 'active' && session.sourceInstanceId === sourceInstanceId &&
      work.complete && work.tenantId === projection.tenantId && work.registryId === projection.registryId &&
      work.projectionSeq === projection.projectionSeq && work.calibrationVersion === projection.calibrationVersion,
    'CURRENT_SCOPED_MEASUREMENT_WORK_REQUIRED');
    if (work.assignments.every(row => row.status === 'active' && row.authority?.fence)) return { session, work };
    assert(work.assignments.every(row => ['active', 'pending_writer_ack'].includes(row.status)), 'WORK_UNAVAILABLE');
    if (attempt < 5) await delay(2_000);
  }
  throw new Error('WRITER_ACK_PENDING');
}

function planWork(projection, counts, session, work, serviceClientId) {
  const assigned = new Set();
  const plan = work.assignments.map(({ authority: { fence } }) => {
    const { assignmentId, workGeneration, installationRef, sessionEpoch, sourceInstanceId } = fence;
    assert(fence.tenantId === projection.tenantId && fence.registryId === projection.registryId &&
      fence.publisherId === serviceClientId && session.installationRef === installationRef &&
      session.sessionEpoch === sessionEpoch && session.sourceInstanceId === sourceInstanceId && Date.parse(fence.expiresAt) > Date.now(),
    'WRITER_SCOPE_CHANGED');
    const bindings = fence.measurementBindingIds.map(bindingId => {
      const binding = projection.bindings.find(row => row.measurementBindingId === bindingId);
      assert(counts.has(bindingId) && binding && !assigned.has(bindingId), 'UNEXPECTED_ASSIGNED_BINDING');
      assigned.add(bindingId);
      return binding;
    });
    assert(bindings.length, 'EMPTY_ASSIGNMENT');
    return { bindings, claim: { version: 1, assignmentId, workGeneration, installationRef, sessionEpoch, sourceInstanceId } };
  });
  assert.equal(assigned.size, counts.size, 'INCOMPLETE_ASSIGNED_BINDINGS');
  return plan;
}

async function acknowledge(send, projectionPath, projection, route) {
  const { registryId, calibrationVersion, projectionSeq } = projection;
  const applied = await send('APPLICATION_ACKNOWLEDGEMENT', `${projectionPath}/applied`, {
    registryId, routeVersion: route.routeVersion, calibrationVersion, projectionSeq,
  });
  assert.equal((applied.data ?? applied).accepted, true, 'APPLICATION_ACKNOWLEDGEMENT_REQUIRED');
}

async function deliver(send, payload, redis, mode) {
  if (!redis) return require('./mock-ai-measurement-outbox.cjs').deliverMeasurement(send, payload, {
    retry: mode === 'resume', verifyReplay: mode === 'publish',
  });
  const batch = JSON.parse(payload);
  const result = await redis.deliver(batch);
  return { ...result, eventIds: batch.items.map(item => JSON.parse(item).frame.eventId) };
}

async function execute(options, send, outbox, sourceInstanceId, env) {
  const { mode, registryId, projectionSeq, counts } = options;
  const pending = outbox?.pending();
  if (mode === 'resume') assert(pending, 'NO_PENDING_MEASUREMENT');
  else assert(!pending, 'PENDING_MEASUREMENT_REQUIRES_RESUME');
  const projectionPath = `topology/ai-sync/cameras/${encodeURIComponent(registryId)}/current-projection`;
  const { data: projection, route, readinessContext } = await send('CURRENT_PROJECTION',
    counts ? `${projectionPath}?includeReadinessContext=true` : projectionPath);
  assert(projection?.registryId === registryId && route?.scopeRef === registryId, 'CURRENT_PROJECTION_REQUIRED');
  const batch = pending && JSON.parse(pending);
  if (mode === 'cross' || batch?.transport === 'crossing') {
    const { crossingBinding, reserveCrossing, deliverCrossing } = require('./mock-ai-crossing.cjs');
    let payload = pending;
    if (!payload) {
      const { bindingId, boundaryId, entryDelta, exitDelta } = options;
      assert.equal(projection.projectionSeq, projectionSeq, 'PROJECTION_CHANGED');
      const binding = crossingBinding(projection, bindingId);
      await acknowledge(send, projectionPath, projection, route);
      payload = reserveCrossing(outbox, projection, binding, boundaryId, entryDelta, exitDelta, route.serviceClientId);
    }
    const result = await deliverCrossing(send, payload, projection, route.serviceClientId);
    outbox.complete(payload);
    return result;
  }
  const bindings = projection.bindings.filter(binding => binding.enabled && binding.intent === 'count_zone' &&
    binding.measurementKind === 'occupancy' && binding.objectClass === 'person');
  const bindingIds = bindings.map(binding => binding.measurementBindingId);
  const activeRules = projection.rules.filter(rule => rule.active && rule.enabled &&
    rule.measurementBindingIds.some(bindingId => bindingIds.includes(bindingId)));
  if (mode === 'inspect') {
    return { registryId, calibrationVersion: projection.calibrationVersion, projectionSeq: projection.projectionSeq,
      bindingIds, activeRuleCount: activeRules.length,
      publishedBindings: projection.bindings.map(({ measurementBindingId, intent, measurementKind, objectClass, enabled }) =>
        ({ measurementBindingId, intent, measurementKind, objectClass, enabled })) };
  }
  assert.equal(activeRules.length, 0, 'ACTIVE_RULE_EFFECT_NOT_AUTHORIZED');
  if (mode === 'resume') {
    const redis = batch.transport === 'redis' && require('./mock-ai-redis.cjs').assignedRedis(env, projection.tenantId);
    const items = redis ? batch.items.map(item => JSON.parse(item)) : batch.items;
    assert(batch.version === 1 && (redis || batch.transport === undefined) && items.length && items.every(({ frame }) =>
      frame.registryId === registryId && frame.tenantId === projection.tenantId && frame.sourceInstanceId === sourceInstanceId &&
      frame.calibrationVersion === projection.calibrationVersion && frame.projectionSeq === projection.projectionSeq &&
      frame.ruleTargets.length === 0 && frame.observations.length && frame.observations.every(observation =>
        bindings.some(binding => binding.measurementBindingId === observation.measurementBindingId &&
          binding.bindingRevisionId === observation.bindingRevisionId && binding.bindingHash === observation.bindingHash &&
          binding.geometryId === observation.geometryId))), 'PENDING_MEASUREMENT_SCOPE_CHANGED');
    const result = await deliver(send, pending, redis, mode);
    outbox.complete(pending);
    return { registryId, projectionSeq: projection.projectionSeq, ...result };
  }
  assert.equal(projection.projectionSeq, projectionSeq, 'PROJECTION_CHANGED');
  if (mode === 'apply') {
    await acknowledge(send, projectionPath, projection, route);
    return { registryId, projectionSeq, applied: true };
  }
  assert(bindings.length === counts.size && bindingIds.every(bindingId => counts.has(bindingId)), 'BINDINGS_CHANGED');
  assert(id.test(readinessContext?.agentId ?? '') && /^[1-9]\d*$/.test(readinessContext.topologyCursor ?? '') &&
    Number.isSafeInteger(Number(readinessContext.topologyCursor)) &&
    ['sd', 'hd', 'hd_ai', 'viewer_hd'].includes(readinessContext.streamVariant), 'MANAGED_READINESS_CONTEXT_REQUIRED');
  const { agentId, topologyCursor, streamVariant } = readinessContext;
  const redis = mode.endsWith('-redis') && require('./mock-ai-redis.cjs').assignedRedis(env, projection.tenantId);
  const { session, work } = await discoverWork(send, sourceInstanceId, projection);
  const plan = planWork({ ...projection, bindings }, counts, session, work, route.serviceClientId);
  await acknowledge(send, projectionPath, projection, route);
  const items = [];
  for (const { bindings: issued, claim } of plan) {
    const checkedAt = new Date().toISOString();
    const readiness = await send('CALIBRATION_READINESS', 'topology/calibration-readiness', {
      registryId, siteId: projection.siteId, cameraId: projection.cameraId, agentId, topologyCursor, streamVariant,
      status: 'ready', calibrationVersion: projection.calibrationVersion,
      checkedAt, appliedAt: checkedAt, processorGeneration: sourceInstanceId,
      errors: [], warnings: [], sourceSystem: 'synthetic-commissioning', modelVersion: 'mock-data.v1',
      ruleReadiness: issued.map(binding => ({ ruleId: binding.measurementBindingId, geometryId: binding.geometryId,
        intent: binding.intent, status: 'ready', supportedMetricKinds: ['count'], checkedAt, errors: [], warnings: [] })),
    }, { 'x-veyviz-measurement-work': Buffer.from(JSON.stringify(claim, Object.keys(claim).sort())).toString('base64url') });
    assert(readiness.data, 'READINESS_RECEIPT_REQUIRED');
    items.push({ workClaim: claim, frame: {
      schemaVersion: 2, eventId: `laptop-${randomUUID()}`, sourceInstanceId,
      occurredAt: checkedAt, emittedAt: checkedAt, tenantId: projection.tenantId, registryId,
      calibrationVersion: projection.calibrationVersion, projectionSeq, ruleTargets: [], deliveryMode: 'live',
      observations: issued.map(({ geometryId, measurementBindingId, bindingRevisionId, bindingHash }) => ({
        geometryId, measurementBindingId, bindingRevisionId, bindingHash, objectClass: 'person',
        measurementKind: 'occupancy', occupancy: counts.get(measurementBindingId),
      })),
    } });
  }
  assert(items.length === plan.length && items.length, 'NO_MEASUREMENT_ITEMS');
  const payload = outbox.reserve(sequence => {
    const scheduled = items.map((item, index) => ({ ...item, frame: { ...item.frame, sequence: sequence + index } }));
    return redis ? { version: 1, transport: 'redis', ...redis.route,
      items: scheduled.map(item => JSON.stringify({ version: 1, ...item })) }
      : { version: 1, items: scheduled };
  });
  const result = await deliver(send, payload, redis, mode);
  outbox.complete(payload);
  return { registryId, projectionSeq, counts: Object.fromEntries(counts), applied: true, ready: counts.size, ...result };
}

async function run(args, env, report) {
  const options = args[0] === 'schedule' ? readSchedule(args) : scenario(args);
  assert(env.VEYVIZ_MOCK_AI_CERT && env.VEYVIZ_MOCK_AI_KEY, 'EXISTING_CERT_AND_KEY_REQUIRED');
  const credentials = { cert: readFileSync(env.VEYVIZ_MOCK_AI_CERT), key: readFileSync(env.VEYVIZ_MOCK_AI_KEY),
    passphrase: env.VEYVIZ_MOCK_AI_KEY_PASSPHRASE };
  const agent = new Agent({ ...credentials, keepAlive: true });
  const send = (operation, path, body, headers) => api(agent, operation, path, body, headers);
  let outbox;
  let sourceInstanceId;
  try {
    if (options.mode === 'discover') {
      const { route, expiresAt } = await require('./mock-ai-topology-sync.cjs').discoverTopologyRoute(send, options.registryId);
      return report({ registryId: options.registryId, routeVersion: route.routeVersion, expiresAt: new Date(expiresAt).toISOString() });
    }
    if (options.mode === 'watch' || options.mode === 'sync') {
      return await require('./mock-ai-topology-sync.cjs').watchTopology(options, send, credentials, env, report);
    }
    if (options.counts || options.steps || options.mode === 'resume' || options.mode === 'cross') {
      assert(env.VEYVIZ_MOCK_AI_STATE, 'EXISTING_SENDER_STATE_REQUIRED');
      ({ sourceInstanceId } = JSON.parse(readFileSync(env.VEYVIZ_MOCK_AI_STATE, 'utf8')));
      assert(id.test(sourceInstanceId ?? ''), 'EXISTING_SENDER_INSTANCE_REQUIRED');
      const path = resolve(env.VEYVIZ_MOCK_AI_OUTBOX || `${env.VEYVIZ_MOCK_AI_STATE}.outbox.sqlite`);
      outbox = require('./mock-ai-measurement-outbox.cjs').openMeasurementOutbox(path, sourceInstanceId);
    }
    if (options.steps) {
      assert(!outbox.pending(), 'PENDING_MEASUREMENT_REQUIRES_RESUME');
      for (const step of options.steps) {
        if (step.waitSeconds) await delay(step.waitSeconds * 1000);
        if (step.options) report(await execute(step.options, send, outbox, sourceInstanceId, env));
        else report({ registryId: options.registryId, omitted: true });
      }
      return;
    }
    if (!options.mode.startsWith('repeat')) return report(await execute(options, send, outbox, sourceInstanceId, env));
    for (let cycle = 1; options.cycles === undefined || cycle <= options.cycles; cycle++) {
      if (cycle > 1) await delay(options.intervalSeconds * 1000);
      report(await execute(options, send, outbox, sourceInstanceId, env));
    }
  } finally {
    outbox?.close();
    agent.destroy();
  }
}

if (require.main === module) {
  run(process.argv.slice(2), process.env, result => console.log(JSON.stringify(result))).catch(error => {
    const reason = [error.message, error.code].find(value => typeof value === 'string' && /^[A-Z0-9_]+$/.test(value));
    console.error(reason ?? 'MOCK_AI_COUNT_ZONE_FAILED');
    process.exitCode = 1;
  });
}
