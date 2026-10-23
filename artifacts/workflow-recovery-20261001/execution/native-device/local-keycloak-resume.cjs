'use strict';
// One bounded continuation of the named, retained local Keycloak fixture. Never creates a container.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');

const dir = __dirname;
const checker = path.join(dir, 'customer-native-policy-keycloak-connected.cjs');
const containerName = 'workflow-native-keycloak-038c6600-367d-4582-8f60-204fec0769f1';
const fixtureId = '5e7af97b-46d1-440f-bb3b-3790070836dc';
const expectedDigest = 'quay.io/keycloak/keycloak@sha256:ff02c932f0249c58f32b8ff1b188a48cc90809779a3a05931ab67f5672400ad0';
const memoryBytes = 768 * 1024 * 1024;
const heap = '-Xms384m -Xmx384m';
const out = path.join(dir, `local-keycloak-resume-${new Date().toISOString().replaceAll(':', '-')}-${fixtureId}.json`);
const log = [];
const proof = { completed: false, continuation: true, containerName, fixtureId, expectedDigest, stage: 'preflight', noContainerCreate: true, noVolumesExpected: true, checks: [] };
let started = false;
let adminPassword;

function run(command, args, { env = process.env, timeoutMs = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.stdout.on('data', chunk => { stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr, timedOut }); });
  });
}

function assertState(condition, code) {
  if (!condition) throw Object.assign(new Error(code), { code });
}

async function inspectRetainedContainer() {
  const result = await run('docker', ['inspect', containerName], { timeoutMs: 15000 });
  assertState(result.code === 0 && !result.timedOut, 'retained_container_inspect_failed');
  const rows = JSON.parse(result.stdout);
  assertState(Array.isArray(rows) && rows.length === 1, 'retained_container_identity_mismatch');
  const c = rows[0];
  assertState(c.Name === `/${containerName}` && c.State?.Status === 'exited', 'retained_container_not_stopped_or_wrong_name');
  assertState(c.Config?.Image === expectedDigest, 'retained_container_image_reference_mismatch');
  assertState(c.HostConfig?.Memory === memoryBytes, 'retained_container_memory_mismatch');
  assertState(Array.isArray(c.Mounts) && c.Mounts.length === 0, 'retained_container_has_mounts');
  const binds = c.HostConfig?.PortBindings?.['8080/tcp'];
  assertState(Array.isArray(binds) && binds.length === 1 && binds[0].HostIp === '127.0.0.1', 'retained_container_port_binding_mismatch');
  const hostPort = Number(binds[0].HostPort);
  assertState(Number.isInteger(hostPort) && hostPort > 1024, 'retained_container_host_port_invalid');
  const variables = Object.fromEntries((c.Config?.Env ?? []).map(entry => {
    const index = entry.indexOf('=');
    return index < 0 ? [entry, ''] : [entry.slice(0, index), entry.slice(index + 1)];
  }));
  assertState(variables.KEYCLOAK_ADMIN === 'admin' && variables.KEYCLOAK_ADMIN_PASSWORD, 'retained_admin_credential_missing');
  assertState(variables.KC_HTTP_RELATIVE_PATH === '/keycloak' && variables.JAVA_OPTS_KC_HEAP === heap, 'retained_container_runtime_config_mismatch');
  adminPassword = variables.KEYCLOAK_ADMIN_PASSWORD;
  const image = await run('docker', ['image', 'inspect', c.Image], { timeoutMs: 15000 });
  assertState(image.code === 0 && !image.timedOut, 'retained_image_inspect_failed');
  const imageRows = JSON.parse(image.stdout);
  const digests = imageRows[0]?.RepoDigests ?? [];
  assertState(digests.includes(expectedDigest), 'retained_image_digest_mismatch');
  proof.hostPort = hostPort;
  proof.memoryBytes = memoryBytes;
  proof.javaHeap = heap;
  proof.mountCount = 0;
  proof.loopbackOnly = true;
  proof.digestVerified = true;
  return `http://127.0.0.1:${hostPort}/keycloak`;
}

async function waitReady(baseUrl) {
  const url = new URL('realms/master', `${baseUrl}/`);
  const deadline = Date.now() + 75000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (response.status === 200) return { status: 200, issuerPath: url.pathname };
    } catch { /* bounded local readiness polling; never prints response bodies */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw Object.assign(new Error('retained_keycloak_readiness_timeout'), { code: 'retained_keycloak_readiness_timeout' });
}

async function main() {
  const gate = process.env.VYVIZ_NATIVE_KEYCLOAK_RUN_GATE === 'ready';
  proof.freeMemoryBytesAtGate = os.freemem();
  proof.gateReady = gate;
  assertState(gate, 'gate_not_ready');
  if (proof.freeMemoryBytesAtGate < 512 * 1024 * 1024) throw Object.assign(new Error('host_memory_below_512MiB'), { code: 'host_memory_below_512MiB' });
  proof.memoryBasis = 'host_at_least_512MiB';
  if (proof.freeMemoryBytesAtGate < 1536 * 1024 * 1024) {
    const vm = await run('wsl.exe', ['-d', 'docker-desktop', '-e', 'cat', '/proc/meminfo'], { timeoutMs: 10000 });
    const match = /^MemAvailable:\s+(\d+) kB\s*$/m.exec(vm.stdout);
    proof.dockerVmAvailableBytes = match ? Number(match[1]) * 1024 : null;
    assertState(vm.code === 0 && !vm.timedOut && Number.isFinite(proof.dockerVmAvailableBytes) && proof.dockerVmAvailableBytes >= 1536 * 1024 * 1024, 'docker_vm_memory_unavailable');
    proof.memoryBasis = 'host_at_least_512MiB_and_existing_Docker_VM_at_least_1_5GiB';
  }
  assertState(fs.existsSync(checker), 'checker_missing');
  const baseUrl = await inspectRetainedContainer();
  proof.baseUrl = baseUrl;
  proof.stage = 'start_retained_container';
  const start = await run('docker', ['start', containerName], { timeoutMs: 30000 });
  assertState(start.code === 0 && !start.timedOut, 'retained_container_start_failed');
  started = true;
  proof.stage = 'readiness';
  proof.readiness = await waitReady(baseUrl);
  proof.stage = 'connected_native_check';
  const childEnv = { ...process.env };
  for (const key of Object.keys(childEnv)) if (/^(KEYCLOAK_|KC_|JAVA_OPTS_KC_HEAP$|MOBILE_OIDC_NATIVE_CLIENT_SECRET$|IAM_INTERNAL_SERVICE_TOKEN$)/i.test(key)) delete childEnv[key];
  Object.assign(childEnv, {
    KEYCLOAK_BASE_URL: baseUrl,
    KEYCLOAK_ADMIN: 'admin',
    KEYCLOAK_ADMIN_USERNAME: 'admin',
    KEYCLOAK_ADMIN_PASSWORD: adminPassword,
    KEYCLOAK_CLIENT_SECRET_API: randomBytes(32).toString('base64url'),
    KEYCLOAK_CLIENT_SECRET_WEB: randomBytes(32).toString('base64url'),
    KEYCLOAK_CLIENT_SECRET_BRIDGE: randomBytes(32).toString('base64url'),
    MOBILE_OIDC_NATIVE_CLIENT_SECRET: randomBytes(32).toString('base64url'),
    KEYCLOAK_FIXTURE_ID: fixtureId,
  });
  for (const key of Object.keys(childEnv)) if (/^(KUBECONFIG|CLOUDSDK_CONFIG|GOOGLE_APPLICATION_CREDENTIALS|AWS_|AZURE_|GCP_)/i.test(key)) delete childEnv[key];
  const check = await run(process.execPath, ['--max-old-space-size=128', checker], { env: childEnv, timeoutMs: 180000 });
  proof.connectedCheckExitCode = check.code;
  proof.connectedCheckTimedOut = check.timedOut;
  const lastLine = check.stdout.trim().split(/\r?\n/).at(-1) ?? '';
  try {
    const summary = JSON.parse(lastLine);
    proof.checkerReceipt = summary.receipt;
    const childReceiptPath = path.join(dir, summary.receipt);
    const childReceipt = JSON.parse(fs.readFileSync(childReceiptPath, 'utf8'));
    proof.checkerStatus = childReceipt.status;
    proof.checkerChecks = childReceipt.checks?.length ?? 0;
    proof.nativeCalls = childReceipt.nativeCalls ?? [];
    proof.nativeErrors = childReceipt.nativeErrors ?? [];
    proof.enabledClient = childReceipt.enabledClient;
    proof.error = childReceipt.error;
  } catch {
    proof.checkerSummaryUnavailable = true;
    proof.checkerOutputWasJson = false;
  }
  proof.completed = check.code === 0 && !check.timedOut && proof.checkerStatus === 'pass';
  if (!proof.completed) process.exitCode = 1;
}

(async () => {
  try { await main(); }
  catch (error) {
    proof.error = { name: String(error?.name ?? 'Error'), code: typeof error?.code === 'string' ? error.code : 'resume_failed' };
    proof.failedStage = proof.stage;
    process.exitCode = 1;
  } finally {
    if (started) {
      const stopped = await run('docker', ['stop', '--time', '10', containerName], { timeoutMs: 20000 }).catch(() => ({ code: null }));
      proof.stopped = stopped.code === 0;
      if (!proof.stopped) { proof.completed = false; process.exitCode = 1; }
    }
    adminPassword = undefined;
    proof.cleanup = { stopped: proof.stopped ?? false, otherContainersTouched: false, containerRemoved: false, volumesTouched: false };
    proof.stage = proof.completed ? 'complete_stopped' : proof.failedStage ?? 'continuation_failed';
    fs.writeFileSync(out, JSON.stringify(proof, null, 2), { flag: 'wx' });
    process.stdout.write(JSON.stringify({ completed: proof.completed, stage: proof.stage, receipt: path.basename(out), containerStopped: proof.cleanup.stopped, checks: proof.checkerChecks ?? 0 }) + '\n');
  }
})();
