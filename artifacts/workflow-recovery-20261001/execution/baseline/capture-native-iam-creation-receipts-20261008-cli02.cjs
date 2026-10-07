'use strict';
// Read-only native hook logs. Helm rollback must not erase client-creation custody.
const fs = require('node:fs');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const readline = require('node:readline');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fields = ['actorId', 'clientId', 'clientUuid', 'event', 'invocationId', 'realm', 'tenantId'];
function receipt(line, plan) {
  const text = line.replace(/^\S+\s+(?=\{)/, '');
  let row;
  try { row = JSON.parse(text); } catch { return null; }
  if (row?.event !== 'tenant_client_created') return null;
  assert.deepEqual(Object.keys(row).sort(), fields, 'unexpected_creation_receipt_fields');
  assert.equal(row.tenantId, plan.tenantId);
  assert.equal(row.realm, plan.tenantId);
  assert.equal(row.actorId, plan.actorId);
  assert(plan.clientIds.includes(row.clientId), 'unexpected_client');
  assert(uuid.test(row.clientUuid) && uuid.test(row.invocationId), 'invalid_native_uuid');
  return row;
}
if (process.argv[2] === '--self-check') {
  const plan = { tenantId: 'test', actorId: 'actor', clientIds: ['hub-mobile-native-direct'] };
  const row = { event: 'tenant_client_created', tenantId: 'test', actorId: 'actor', realm: 'test',
    clientId: plan.clientIds[0], clientUuid: '00000000-0000-4000-8000-000000000001',
    invocationId: '00000000-0000-4000-8000-000000000002' };
  assert.deepEqual(receipt('2026-10-07T00:00:00Z ' + JSON.stringify(row), plan), row);
  for (const change of [{ realm: 'foreign' }, { tenantId: 'foreign' }, { actorId: 'foreign' },
    { clientId: 'foreign' }, { clientUuid: 'bad' }, { invocationId: 'bad' }, { secret: 'forbidden' }]) {
    assert.throws(() => receipt(JSON.stringify({ ...row, ...change }), plan));
  }
  assert.equal(receipt('{"event":"tenant_client_reconcile"}', plan), null);
  const start = 1000, waitSeconds = 3600, captureSeconds = 1800;
  const selectedAt = start + 1700 * 1000;
  assert(selectedAt < start + waitSeconds * 1000);
  assert.equal(selectedAt + captureSeconds * 1000 - selectedAt, 1800000);
  console.log('PASS native receipt parser: one valid, seven refusals, unrelated event ignored; no runtime acceptance');
  process.exit(0);
}
async function main() {
  const args = process.argv.slice(2);
  let planPath, expectedSHA;
  if (args.length === 4 && args[0] === '--plan' && args[2] === '--sha256') {
    [planPath, expectedSHA] = [args[1], args[3]];
  } else if (args.length === 2 && !args[0].startsWith('--') && !args[1].startsWith('--')) {
    [planPath, expectedSHA] = args;
  } else { throw new Error('collector_cli_arguments_refused'); }
  assert(typeof planPath === 'string' && planPath.length > 0 && /^[a-f0-9]{64}$/.test(expectedSHA), 'collector_cli_arguments_refused');
  const bytes = fs.readFileSync(planPath);
  assert.equal(sha(bytes), expectedSHA, 'collector_plan_pin_changed');
  const plan = JSON.parse(bytes);
  assert.equal(plan.rootReviewed, true);
  assert.equal(plan.namespace, 'veyviz-staging');
  assert.equal(plan.context, 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1');
  assert.equal(plan.jobName, 'tenant-client-reconcile');
  assert.match(plan.image, /@sha256:[a-f0-9]{64}$/);
  assert(plan.clientIds.length === 5 && new Set(plan.clientIds).size === 5);
  assert(plan.maxSeconds >= 300 && plan.maxSeconds <= 1800);
  assert(Number.isInteger(plan.waitForHookSeconds) && plan.waitForHookSeconds >= 300 && plan.waitForHookSeconds <= 3600);
  assert(process.env.KUBECONFIG, 'private_kubeconfig_required');
  const output = fs.openSync(plan.output, 'wx');
  const emit = row => { fs.writeSync(output, JSON.stringify(row) + '\n'); fs.fsyncSync(output); };
  const base = ['--context', plan.context, '--namespace', plan.namespace, '--request-timeout=10s'];
  const get = args => {
    const result = cp.spawnSync('kubectl', [...base, ...args], { encoding: 'utf8', timeout: 15000,
      windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
    assert.equal(result.status, 0, 'native_kubernetes_read_failed');
    return result.stdout.trim() ? JSON.parse(result.stdout) : null;
  };
  let child, timer;
  try {
    const before = get(['get', 'job', plan.jobName, '--ignore-not-found', '-o', 'json']);
    const oldUid = before?.metadata?.uid ?? null;
    emit({ event: 'collector_ready', startedAt: new Date().toISOString(), oldJobUid: oldUid,
      planSHA256: expectedSHA, pid: process.pid, remoteWrites: 0 });
    console.log('NATIVE_CREATION_COLLECTOR_READY');
    const waitDeadline = Date.now() + plan.waitForHookSeconds * 1000;
    let selected = false;
    while (Date.now() < waitDeadline) {
      if (fs.existsSync(plan.stopPath)) throw new Error('stopped_before_native_hook_capture');
      const job = get(['get', 'job', plan.jobName, '--ignore-not-found', '-o', 'json']);
      if (job?.metadata?.uid && job.metadata.uid !== oldUid) {
        const pods = get(['get', 'pods', '-l', 'veyviz.io/workload=tenant-client-reconcile', '-o', 'json']).items
          .filter(pod => pod.metadata.ownerReferences?.some(owner => owner.kind === 'Job' && owner.uid === job.metadata.uid));
        assert(pods.length <= 1, 'multiple_native_hook_pods');
        if (pods.length) {
          const pod = pods[0];
          const container = pod.spec.containers.find(row => row.name === 'reconcile');
          assert.equal(container?.image, plan.image, 'hook_image_changed');
          const status = pod.status.containerStatuses?.find(row => row.name === 'reconcile');
          assert(!status || status.restartCount === 0, 'hook_restarted');
          const binding = { jobUid: job.metadata.uid, podUid: pod.metadata.uid, podName: pod.metadata.name,
            image: container.image, planSHA256: expectedSHA };
          emit({ event: 'native_hook_selected', ...binding });
          child = cp.spawn('kubectl', [...base, '--request-timeout=330s', 'logs', pod.metadata.name, '-c', 'reconcile', '--timestamps', '--follow', '--pod-running-timeout=300s'],
            { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
          let failure;
          const errorHash = crypto.createHash('sha256');
          child.stderr.on('data', value => errorHash.update(value));
          const rows = new Set();
          const lines = readline.createInterface({ input: child.stdout });
          lines.on('line', line => {
            try {
              const row = receipt(line, plan);
              if (!row) return;
              assert(Buffer.byteLength(line) <= 4096, 'native_receipt_line_too_large');
              assert(!rows.has(row.clientId), 'duplicate_creation_receipt');
              rows.add(row.clientId);
              emit({ ...row, ...binding, nativeLine: line, nativeLineSHA256: sha(line), capturedAt: new Date().toISOString() });
            } catch (error) { failure = error; child.kill(); }
          });
          timer = setTimeout(() => { failure = new Error('native_log_capture_deadline'); child.kill(); }, plan.maxSeconds * 1000);
          const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
          clearTimeout(timer);
          if (failure) throw failure;
          assert.equal(code, 0, 'native_log_capture_failed');
          const after = get(['get', 'pod', pod.metadata.name, '--ignore-not-found', '-o', 'json']);
          assert.equal(after?.metadata?.uid, binding.podUid, 'native_log_pod_uid_changed');
          assert(after.metadata.ownerReferences?.some(owner => owner.kind === 'Job' && owner.uid === binding.jobUid), 'native_log_job_uid_changed');
          const actual = after.status.containerStatuses?.find(row => row.name === 'reconcile');
          assert(actual?.restartCount === 0 && actual.imageID?.endsWith(plan.image.slice(plan.image.lastIndexOf('@') + 1)), 'native_log_runtime_image_unqualified');
          emit({ event: 'native_logs_closed', ...binding, exitCode: code, creationReceiptCount: rows.size,
            runtimeImageId: actual.imageID,
            stderrSHA256: errorHash.digest('hex'), remoteWrites: 0 });
          selected = true;
          break;
        }
      }
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    assert(selected, 'native_hook_not_observed_before_deadline');
    console.log('NATIVE_CREATION_COLLECTOR_CLOSED');
  } catch (error) {
    emit({ event: 'collector_failed', error: String(error.message).slice(0, 180), remoteWrites: 0 });
    throw error;
  } finally { clearTimeout(timer); if (child && child.exitCode === null) child.kill(); fs.closeSync(output); }
}
main().catch(error => { console.error(String(error.message).slice(0, 180)); process.exitCode = 1; });
