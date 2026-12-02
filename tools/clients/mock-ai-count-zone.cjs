'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Agent, request } = require('node:https');
const { setTimeout: delay } = require('node:timers/promises');

const host = 'ingest-staging.veyviz.com';
const id = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const maxBindings = 128;

function scenario(args) {
  const [mode, registryId, revision, ...entries] = args;
  assert(id.test(registryId ?? ''), 'CAMERA_ID_REQUIRED');
  if (mode === 'inspect') {
    assert(args.length === 2, 'UNEXPECTED_INSPECT_ARGUMENTS');
    return { mode, registryId };
  }
  assert((mode === 'apply' || mode === 'publish') && /^[1-9][0-9]*$/.test(revision ?? '') &&
    Number.isSafeInteger(Number(revision)), 'EXPECTED_PROJECTION_SEQUENCE_REQUIRED');
  if (mode === 'apply') {
    assert(entries.length === 0, 'UNEXPECTED_APPLY_ARGUMENTS');
    return { mode, registryId, projectionSeq: Number(revision) };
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
  return { mode, registryId, projectionSeq: Number(revision), counts };
}

function api(agent, operation, path, body, headers = {}) {
  const bytes = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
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
      session.sessionEpoch === sessionEpoch && session.sourceInstanceId === sourceInstanceId,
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

async function run(args, env) {
  const { mode, registryId, projectionSeq, counts } = scenario(args);
  assert(env.VEYVIZ_MOCK_AI_CERT && env.VEYVIZ_MOCK_AI_KEY, 'EXISTING_CERT_AND_KEY_REQUIRED');
  const agent = new Agent({ cert: readFileSync(env.VEYVIZ_MOCK_AI_CERT), key: readFileSync(env.VEYVIZ_MOCK_AI_KEY),
    passphrase: env.VEYVIZ_MOCK_AI_KEY_PASSPHRASE, keepAlive: true });
  const send = (operation, path, body, headers) => api(agent, operation, path, body, headers);
  try {
    const projectionPath = `topology/ai-sync/cameras/${encodeURIComponent(registryId)}/current-projection`;
    const { data: projection, route, readinessContext } = await send('CURRENT_PROJECTION',
      mode === 'publish' ? `${projectionPath}?includeReadinessContext=true` : projectionPath);
    assert(projection?.registryId === registryId && route?.scopeRef === registryId, 'CURRENT_PROJECTION_REQUIRED');
    const bindings = projection.bindings.filter(binding => binding.enabled && binding.intent === 'count_zone' &&
      binding.measurementKind === 'occupancy' && binding.objectClass === 'person');
    const bindingIds = bindings.map(binding => binding.measurementBindingId);
    const activeRules = projection.rules.filter(rule => rule.active && rule.enabled &&
      rule.measurementBindingIds.some(bindingId => bindingIds.includes(bindingId)));
    if (mode === 'inspect') {
      return { registryId, calibrationVersion: projection.calibrationVersion, projectionSeq: projection.projectionSeq,
        bindingIds, activeRuleCount: activeRules.length };
    }
    assert.equal(projection.projectionSeq, projectionSeq, 'PROJECTION_CHANGED');
    assert.equal(activeRules.length, 0, 'ACTIVE_RULE_EFFECT_NOT_AUTHORIZED');
    if (mode === 'apply') {
      await acknowledge(send, projectionPath, projection, route);
      return { registryId, projectionSeq, applied: true };
    }
    assert(bindings.length === counts.size && bindingIds.every(bindingId => counts.has(bindingId)), 'BINDINGS_CHANGED');
    assert(id.test(readinessContext?.agentId ?? '') && /^[1-9]\d*$/.test(readinessContext.topologyCursor ?? '') &&
      Number.isSafeInteger(Number(readinessContext.topologyCursor)) &&
      ['sd', 'hd', 'hd_ai', 'viewer_hd'].includes(readinessContext.streamVariant), 'MANAGED_READINESS_CONTEXT_REQUIRED');
    const { agentId, topologyCursor, streamVariant } = readinessContext;
    assert(env.VEYVIZ_MOCK_AI_STATE, 'EXISTING_SENDER_STATE_REQUIRED');
    const { sourceInstanceId } = JSON.parse(readFileSync(env.VEYVIZ_MOCK_AI_STATE, 'utf8'));
    assert(id.test(sourceInstanceId ?? ''), 'EXISTING_SENDER_INSTANCE_REQUIRED');
    const { session, work } = await discoverWork(send, sourceInstanceId, projection);
    const plan = planWork({ ...projection, bindings }, counts, session, work, route.serviceClientId);
    await acknowledge(send, projectionPath, projection, route);
    const items = [];
    const sequence = Date.now();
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
        schemaVersion: 2, eventId: `laptop-${randomUUID()}`, sourceInstanceId, sequence: sequence + items.length,
        occurredAt: checkedAt, emittedAt: checkedAt, tenantId: projection.tenantId, registryId,
        calibrationVersion: projection.calibrationVersion, projectionSeq, ruleTargets: [], deliveryMode: 'live',
        observations: issued.map(({ geometryId, measurementBindingId, bindingRevisionId, bindingHash }) => ({
          geometryId, measurementBindingId, bindingRevisionId, bindingHash, objectClass: 'person',
          measurementKind: 'occupancy', occupancy: counts.get(measurementBindingId),
        })),
      } });
    }
    const batch = { version: 1, items };
    const endpoint = 'topology/measurement-frames/v2/batch';
    const committed = (await send('MEASUREMENT_COMMIT', endpoint, batch)).data?.results;
    assert(committed?.length === items.length && committed.every((row, index) =>
      row.eventId === items[index].frame.eventId && row.outcome?.disposition === 'committed' &&
      row.outcome.receipt?.result === 'accepted'), 'MEASUREMENT_COMMIT_REQUIRED');
    const replay = (await send('MEASUREMENT_REPLAY', endpoint, batch)).data?.results;
    assert(replay?.length === items.length && replay.every((row, index) =>
      row.eventId === items[index].frame.eventId && row.outcome?.disposition === 'duplicate-committed' &&
      row.outcome.receipt?.result === 'duplicate'), 'EXACT_REPLAY_REQUIRED');
    return { registryId, projectionSeq, counts: Object.fromEntries(counts), eventIds: items.map(item => item.frame.eventId),
      applied: true, ready: counts.size, committed: committed.length, duplicateReplay: replay.length };
  } finally { agent.destroy(); }
}

if (require.main === module) {
  run(process.argv.slice(2), process.env).then(result => console.log(JSON.stringify(result))).catch(error => {
    const reason = error.code ?? error.message;
    console.error(/^[A-Z0-9_]+$/.test(reason) ? reason : 'MOCK_AI_COUNT_ZONE_FAILED');
    process.exitCode = 1;
  });
}
