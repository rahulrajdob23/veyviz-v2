'use strict';
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { Pool } = require('pg');

exports.run = async function ({ r, tenantId, database, forensicsDb, aiAuthority, persisted, configuration, receipt, observe, stage }) {
  const { ForensicsStore } = r.product('forensics', 'services/forensics.store.js');
  const { AiInboxStore } = r.product('forensics', 'services/ai-inbox.store.js');
  const { AiInboxRequestSchema, AiInboxGrantSchema, AiJobClaimRequestSchema } = require('@veyviz/contracts');
  const searchOwner = new ForensicsStore(forensicsDb), inbox = new AiInboxStore(forensicsDb);
  const storedGrant = persisted.aiWorkerAssignment.grant;
  const identity = { kind: 'service_client', tenantId, serviceClientId: storedGrant.association.serviceClientId,
    installationRef: storedGrant.installationRef, sessionEpoch: storedGrant.sessionEpoch };
  const grant = AiInboxGrantSchema.parse((await aiAuthority.resolve({ tenantId, identity })).data);
  assert.equal(grant.capabilities['forensics.face_search.v1'], 1);
  const config = await configuration.getCurrent(tenantId, identity.serviceClientId);
  const requests = [];
  stage('native_capacity_two_owner_enqueues');
  for (let index = 0; index < 2; index++) {
    const searchId = randomUUID(), taskId = randomUUID(), personId = `synthetic-capacity-${index}`;
    const now = new Date().toISOString();
    // Declared synthetic initial source/task inputs through the actual reconciled owner store;
    // these are not completed results, worker responses, or direct AI job SQL inserts.
    await searchOwner.saveSearch({ id: searchId, tenantId, status: 'queued', createdAt: now, updatedAt: now,
      source: { type: 'approvedUrl', url: 'https://fixture.invalid/owned-capacity-video.mp4' },
      people: [{ personId, personName: 'Synthetic capacity input', faceUrl: 'https://fixture.invalid/owned-face.png' }],
      tasks: [{ taskId, personId, personName: 'Synthetic capacity input', status: 'queued', internalStatus: 'dispatch_pending',
        submittedAt: now, updatedAt: now, results: [] }], results: [], errors: [] });
    const request = AiInboxRequestSchema.parse({ schemaVersion: 'veyviz.ai-job.v1.target', requestId: randomUUID(),
      kind: 'read_investigation', capability: 'forensics.face_search.v1',
      binding: { ...Object.fromEntries(Object.entries(grant.association).filter(([key]) => key !== 'enabled')),
        jobId: taskId, cameraRef: grant.cameraRefs[0], scopeRef: grant.scopeRefs[0], scopeKind: 'site', subjectRef: personId,
        sourceEpoch: 'synthetic-initial-source', configurationRevision: `forensics-face-search-v1-config-${config.revision}`,
        recipeVersion: config.recipeRef, providerVersion: config.providerRef, modelGeneration: config.modelRef },
      requestedInterval: { from: now, to: new Date(Date.parse(now) + 1000).toISOString() }, createdAt: now,
      deadlineAt: new Date(Date.now() + 120000).toISOString(), priority: 2 - index, costBudget: { maxRuntimeMs: 60000 },
      requester: { owner: 'forensics', referenceId: searchId, generation: 1 } });
    assert.deepEqual((await aiAuthority.authorizeRequest({ tenantId, request })).data, grant);
    assert.deepEqual(await inbox.enqueue(request, new Date(), 60000), { jobId: taskId, duplicate: false });
    requests.push(request);
  }
  observe('two actual native owner enqueues use the persisted validated capacity1 grant', true,
    { jobIds: requests.map(x => x.binding.jobId), capacity: 1 });
  const claimInput = AiJobClaimRequestSchema.parse({ availableSlots: { 'forensics.face_search.v1': 2 }, maxJobs: 2,
    waitSeconds: 0, installationRef: grant.installationRef, sessionEpoch: grant.sessionEpoch });
  const first = await inbox.claim(grant, claimInput, new Date(), 800);
  assert.equal(first.length, 1); assert.equal(first[0].jobId, requests[0].binding.jobId);
  const blocked = await inbox.claim(grant, claimInput, new Date(), 800);
  assert.deepEqual(blocked, []);
  const rowsAtCapacity = (await forensicsDb.query('SELECT job_id,status,lease_epoch FROM forensics_ai_jobs WHERE tenant_id=$1 ORDER BY job_id', [tenantId])).rows;
  assert.equal(rowsAtCapacity.filter(x => x.status === 'leased').length, 1);
  assert.equal(rowsAtCapacity.filter(x => x.status === 'queued').length, 1);
  observe('first native claim leases1; second claim returns empty despite two requested slots', true, rowsAtCapacity);
  await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(first[0].lease.leaseUntil) - Date.now()) + 50));
  const recovered = await inbox.claim(grant, claimInput, new Date(), 30000);
  assert.equal(recovered.length, 1); assert.equal(recovered[0].jobId, first[0].jobId);
  assert.equal(recovered[0].lease.leaseEpoch, first[0].lease.leaseEpoch + 1);
  await assert.rejects(inbox.updateLease(grant, first[0].jobId, first[0].lease, 'accept', new Date(), 30000), e => e.getStatus() === 403 && e.message === 'AI worker lease fenced');
  observe('actual elapsed lease recovery reclaims original job once and refuses stale lease', true,
    { jobId: recovered[0].jobId, leaseEpoch: recovered[0].lease.leaseEpoch });
  await inbox.updateLease(grant, recovered[0].jobId, recovered[0].lease, 'reject', new Date(), 30000, 'synthetic_worker_releases_capacity');
  const second = await inbox.claim(grant, claimInput, new Date(), 30000);
  assert.equal(second.length, 1); assert.equal(second[0].jobId, requests[1].binding.jobId);
  assert.equal(second[0].lease.leaseEpoch, 1);
  assert.deepEqual(await inbox.claim(grant, claimInput, new Date(), 30000), []);
  await inbox.updateLease(grant, second[0].jobId, second[0].lease, 'reject', new Date(), 30000, 'synthetic_worker_releases_capacity');
  assert.deepEqual(await inbox.claim(grant, claimInput, new Date(), 30000), []);
  for (const request of requests) assert.deepEqual(await inbox.enqueue(request, new Date(), 60000), { jobId: request.binding.jobId, duplicate: true });
  observe('native rejection releases capacity; queued original claims exactly once, exact enqueue replays add no job', true);
  const queries = {
    jobs: 'SELECT * FROM forensics_ai_jobs WHERE tenant_id=$1 ORDER BY job_id',
    searches: 'SELECT * FROM forensics_searches WHERE tenant_id=$1 ORDER BY search_id',
    tasks: 'SELECT * FROM forensics_search_tasks WHERE tenant_id=$1 ORDER BY task_id',
    notices: 'SELECT * FROM forensics_ai_notices WHERE tenant_id=$1 ORDER BY notice_id',
    results: 'SELECT * FROM forensics_results WHERE tenant_id=$1 ORDER BY result_row_id',
  };
  const before = {};
  for (const [key, sql] of Object.entries(queries)) before[key] = (await forensicsDb.query(sql, [tenantId])).rows;
  assert.equal(before.jobs.length, 2); assert(before.jobs.every(x => x.status === 'rejected'));
  assert.equal(before.searches.length, 2); assert.equal(before.tasks.length, 2); assert.equal(before.results.length, 0);
  const cold = new Pool({ host: '127.0.0.1', port: 51470, user: 'workflow_forensics', database, connectionTimeoutMillis: 5000 });
  try {
    await cold.query('BEGIN READ ONLY');
    for (const [key, sql] of Object.entries(queries)) assert.deepEqual((await cold.query(sql, [tenantId])).rows, before[key]);
    await cold.query('COMMIT');
  } finally { await cold.end(); }
  receipt.capacityCold = Object.fromEntries(Object.entries(before).map(([key, rows]) => [key,
    { count: rows.length, sha256: createHash('sha256').update(JSON.stringify(rows)).digest('hex') }]));
  observe('independent fresh PostgreSQL connection matches whole job/search/task/notice/result rows', true, receipt.capacityCold);
  receipt.proofLimits.push('Capacity exercise uses actual owner store ports and persisted native assignment, with declared synthetic initial search/task records. It does not prove public machine claim route, inference, or throughput. Worker rejection is a controlled input; no result/application success is fabricated.');
};
