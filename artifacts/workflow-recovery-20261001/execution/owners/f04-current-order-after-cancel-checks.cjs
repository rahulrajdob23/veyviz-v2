// Actual owner RPC/PG checks. AI assignment below is a labelled store-layer fixture,
// while cancellation authority is resolved through the actual IAM/Topology owners.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

module.exports = async function checkCancellation(c) {
  const { rpc, start, store, outbox, db, aiStore, worker, waitFor, blockedTasks,
    heldCallbacks, callbackFailures, started, checks, clients, ForensicsDbService, ForensicsStore } = c;
  const cancel = (job, reason) => rpc('forensics.searches.cancel', reason ? { reason } : {}, {}, { id: job.data.id });
  const snapshot = async id => {
    const job = await store.getSearch('tenant-a', id);
    const counts = (await db.query(`SELECT
      (SELECT count(*) FROM forensics_callback_events WHERE search_id=$1) AS callbacks,
      (SELECT count(*) FROM forensics_results WHERE search_id=$1) AS results,
      (SELECT count(*) FROM forensics_audit_events WHERE search_id=$1) AS audits`, [id])).rows[0];
    return { tasks: job.tasks, source: job.source, results: job.results, history: job.callbackHistory, counts };
  };
  const callback = (job, index, status, results = []) => rpc('forensics.callbacks.ingest', {
    searchId: job.data.id, taskId: job.data.tasks[index].taskId, status, results,
  }, { sub: 'controlled-worker-client', type: 'client' });
  try {
    const pending = await start(['person-a', 'person-empty']);
    const cancelled = await cancel(pending, 'Controlled cancellation');
    assert.equal(cancelled.data.cancellation.code, 'user_cancelled');
    assert.equal(cancelled.data.cancellation.cancelledTaskCount, 2);
    const before = await snapshot(pending.data.id);
    assert.deepEqual((await cancel(pending, 'Ignored repeat reason')).data.cancellation, cancelled.data.cancellation);
    assert.deepEqual(await snapshot(pending.data.id), before);
    for (const status of ['running', 'done', 'error']) {
      await assert.rejects(callback(pending, 0, status), error => error.statusCode === 409);
      assert.deepEqual(await snapshot(pending.data.id), before);
    }
    await assert.rejects(rpc('forensics.searches.cancel', {}, { sub: 'controlled-worker-client', type: 'client' }, { id: pending.data.id }), e => e.statusCode === 403);
    await assert.rejects(rpc('forensics.searches.cancel', {}, { sub: 'other-user' }, { id: pending.data.id }), e => e.statusCode === 404);
    await assert.rejects(rpc('forensics.searches.cancel', { source: { cameraId: 'resource-hidden' } }, {}, { id: pending.data.id }), e => e.statusCode === 400);
    const coldDb = new ForensicsDbService(); await coldDb.onModuleInit(); clients.push(coldDb);
    const cold = await new ForensicsStore(coldDb).getSearch('tenant-a', pending.data.id);
    assert.ok(cold.tasks.every(task => task.internalStatus === 'cancelled'));
    checks.push('Actual human cancellation is durable/idempotent; wrong principal/scope/body refused; late running/done/error changes no callback/result/audit rows; cold PG read retains cancellation');

    const processing = await start(['person-a']);
    const claimed = (await outbox.claimDueDispatches(100)).find(row => row.searchId === processing.data.id);
    assert.ok(claimed); await cancel(processing);
    assert.equal(await outbox.isDispatchCurrent(claimed), false);
    await assert.rejects(outbox.markAccepted(claimed), /claim.*lost/i);
    await assert.rejects(outbox.markRetry(claimed, 'late worker'), /claim.*lost/i);
    await assert.rejects(outbox.markDead(claimed, 'late worker'), /claim.*lost/i);
    checks.push('Actual processing dispatch cancellation fences stale ACK/retry/dead writers without another external call');

    const inFlight = await start(['person-empty']);
    const taskId = inFlight.data.tasks[0].taskId;
    blockedTasks.add(taskId);
    await worker.drainOnce();
    await waitFor(() => heldCallbacks.has(taskId), 'In-flight callback did not reach transport barrier');
    await cancel(inFlight); const heldBefore = await snapshot(inFlight.data.id);
    const failuresBefore = callbackFailures.length;
    blockedTasks.delete(taskId); const release = heldCallbacks.get(taskId); heldCallbacks.delete(taskId); release();
    await waitFor(() => callbackFailures.slice(failuresBefore).some(error => error.statusCode === 409), 'Canceled in-flight callback was not refused');
    assert.deepEqual(await snapshot(inFlight.data.id), heldBefore);
    checks.push('Already dispatched controlled worker callback is refused after cancellation commit; no physical worker abort is claimed');

    const ackRace = await start(['person-empty']); const ackTask = ackRace.data.tasks[0].taskId;
    blockedTasks.add(ackTask);
    const accepted = outbox.markAccepted.bind(outbox);
    // Scheduling instrumentation preserves the real external ACK and PG update,
    // but commits real owner cancellation before the worker's search mutation.
    outbox.markAccepted = async (record, externalJobId) => {
      const row = await accepted(record, externalJobId);
      if (record.taskId === ackTask) await cancel(ackRace);
      return row;
    };
    try { await worker.drainOnce(); } finally { outbox.markAccepted = accepted; }
    assert.equal((await store.getSearch('tenant-a', ackRace.data.id)).tasks[0].internalStatus, 'cancelled');
    await waitFor(() => heldCallbacks.has(ackTask), 'ACK-race callback did not reach transport barrier');
    const ackBefore = await snapshot(ackRace.data.id), ackFailures = callbackFailures.length;
    blockedTasks.delete(ackTask); const releaseAck = heldCallbacks.get(ackTask); heldCallbacks.delete(ackTask); releaseAck();
    await waitFor(() => callbackFailures.slice(ackFailures).some(error => error.statusCode === 409), 'ACK-race callback was not refused');
    assert.deepEqual(await snapshot(ackRace.data.id), ackBefore);
    checks.push('Actual external ACK and PG accepted row precede real owner cancel, then late locked worker search mutation preserves cancellation; delayed TLS callback refuses without writes');

    const terminalBefore = await snapshot(started.data.id);
    assert.equal((await cancel(started)).data.cancellation, undefined);
    assert.deepEqual(await snapshot(started.data.id), terminalBefore);

    const grant = { association: { tenantId: 'tenant-a', serviceClientId: 'ai-cancel-fixture', connectorAgentId: 'agent-cancel', associationVersion: 1, enabled: true },
      installationRef: 'install-cancel', sessionEpoch: 1, capabilities: { 'forensics.face_search.v1': 1 },
      cameraRefs: ['resource-a'], scopeRefs: ['site-a'], kinds: ['read_investigation'] };
    const requestFor = job => ({ schemaVersion: 'veyviz.ai-job.v1.target', requestId: randomUUID(), kind: 'read_investigation',
      binding: { tenantId: 'tenant-a', serviceClientId: 'ai-cancel-fixture', connectorAgentId: 'agent-cancel', associationVersion: 1,
        jobId: job.data.tasks[0].taskId, cameraRef: 'resource-a', scopeRef: 'site-a', subjectRef: 'person-a', sourceEpoch: 'fixture-source', configurationRevision: 'fixture-config', recipeVersion: 'fixture-recipe', providerVersion: 'fixture-provider', modelGeneration: 'fixture-model' },
      capability: 'forensics.face_search.v1', requestedInterval: { from: '2026-10-02T00:00:00.000Z', to: '2026-10-02T00:00:16.470Z' },
      createdAt: new Date().toISOString(), deadlineAt: new Date(Date.now() + 600000).toISOString(), priority: 1, costBudget: { maxRuntimeMs: 60000 },
      requester: { owner: 'forensics', referenceId: job.data.id, generation: 1 } });
    const claimRequest = { availableSlots: { 'forensics.face_search.v1': 1 }, maxJobs: 1 };
    const aiJob = await start(['person-a']); const request = requestFor(aiJob);
    await aiStore.enqueue(request, new Date(), 60000);
    const leased = (await aiStore.claim(grant, claimRequest, new Date(), 30000))[0]; assert.ok(leased);
    await cancel(aiJob);
    const result = { boundary: { schemaVersion: 'veyviz.ai-job-result-boundary.v1.target', resultId: randomUUID(), binding: request.binding,
      lease: leased.lease, status: 'completed', observedInterval: request.requestedInterval, completeThrough: request.requestedInterval.to,
      coverageState: 'complete', evidenceRefs: [] }, facts: { schemaVersion: 'veyviz.forensics.face-search-result.v1', matches: [] } };
    await assert.rejects(aiStore.recordResult(grant, request.binding.jobId, result, new Date(), async () => { throw new Error('Cancelled owner apply must not run'); }), /cancelled/i);
    const retained = (await db.query('SELECT status,result_json,result_id,application_state FROM forensics_ai_jobs WHERE tenant_id=$1 AND job_id=$2', ['tenant-a', request.binding.jobId])).rows[0];
    assert.equal(retained.status, 'cancelled'); assert.equal(retained.result_json, null); assert.equal(retained.result_id, null); assert.equal(retained.application_state, null);
    const lateRequest = requestFor(pending);
    await assert.rejects(aiStore.enqueue(lateRequest, new Date(), 60000), /cancelled/i);
    assert.equal((await db.query('SELECT count(*) FROM forensics_ai_jobs WHERE job_id=$1', [lateRequest.binding.jobId])).rows[0].count, '0');
    const queuedAi = await start(['person-a']); const queuedRequest = requestFor(queuedAi); await aiStore.enqueue(queuedRequest, new Date(), 60000);
    // Actual cancellation transaction before optional postcommit AI cleanup: claim must itself fence this row.
    await store.cancelSearch('tenant-a', queuedAi.data.id, 'user-a');
    assert.deepEqual(await aiStore.claim(grant, claimRequest, new Date(), 30000), []);
    assert.equal((await db.query('SELECT status FROM forensics_ai_jobs WHERE job_id=$1', [queuedRequest.binding.jobId])).rows[0].status, 'cancelled');
    checks.push('Actual PG AI job→search fences reject late enqueue/result before payload/notice/application, and queued claim before cleanup gets no lease; assignment grant is a labelled store-test fixture');

    const mixed = await start(['person-a', 'person-empty']);
    const facts = { personId: 'person-a', cameraId: mixed.data.source.cameraId, siteId: mixed.data.source.siteId,
      zoneId: mixed.data.source.zoneId, capturedAt: '2026-10-02T00:00:02.000Z', confidence: 0.93 };
    const completedIndex = mixed.data.tasks.findIndex(task => task.personId === 'person-a');
    assert.ok(completedIndex >= 0);
    await callback(mixed, completedIndex, 'done', [facts]);
    const mixedCancel = await cancel(mixed);
    assert.equal(mixedCancel.data.items.length, 1); assert.equal(mixedCancel.data.cancellation.cancelledTaskCount, 1);
    assert.equal((await store.getSearch('tenant-a', mixed.data.id)).tasks.find(task => task.personId === 'person-a').internalStatus, 'completed');
    checks.push('Final commit wins; terminal search is unchanged and completed sibling results survive cancellation of unfinished tasks');
  } finally {
    blockedTasks.clear(); for (const release of heldCallbacks.values()) release(); heldCallbacks.clear();
  }
};
