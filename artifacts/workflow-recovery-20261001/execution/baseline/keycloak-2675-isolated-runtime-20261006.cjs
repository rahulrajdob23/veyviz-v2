'use strict';
// Isolated local Keycloak runner. Secrets travel only through child-process env.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');

const root = path.resolve(__dirname, '../../../..');
const checker = path.join(__dirname, 'keycloak-2675-human-connected-20261006.cjs');
const imageTag = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/keycloak:customer-native-keycloak-5abc28be4-20261006-build01';
const image = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/keycloak@sha256:a8ef580d1b49bab60215a97131248447a720cec14e1c9e4b9789cfb1b47ea45f';
const memoryBytes = 768 * 1024 * 1024;
const heap = '-Xms384m -Xmx384m';
const runId = randomUUID();
const containerName = `workflow-native-keycloak-${runId}`;
const prefix = path.join(__dirname, `local-keycloak-runtime-${new Date().toISOString().replaceAll(':', '-')}-${runId}`);
const receiptPath = `${prefix}.json`, logPath = `${prefix}.log`;
const logLines = [], cleanup = { createAttempted: false, created: false, started: false, stopped: false };
const secrets = {
  KEYCLOAK_ADMIN_PASSWORD: randomBytes(32).toString('base64url'),
  KEYCLOAK_CLIENT_SECRET_API: randomBytes(32).toString('base64url'),
  KEYCLOAK_CLIENT_SECRET_WEB: randomBytes(32).toString('base64url'),
  KEYCLOAK_CLIENT_SECRET_BRIDGE: randomBytes(32).toString('base64url'),
  MOBILE_OIDC_NATIVE_CLIENT_SECRET: randomBytes(32).toString('base64url'),
};

function log(step, result) { logLines.push(`${new Date().toISOString()} ${step} ${result}`); }
function dockerEnv(withContainerSecrets = false) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^(KEYCLOAK_|KC_|JAVA_OPTS_KC_HEAP|MOBILE_OIDC_NATIVE_CLIENT_SECRET$)/i.test(key)) delete env[key];
  if (withContainerSecrets) Object.assign(env, { KC_BOOTSTRAP_ADMIN_USERNAME: 'admin', KC_BOOTSTRAP_ADMIN_PASSWORD: secrets.KEYCLOAK_ADMIN_PASSWORD, KC_HTTP_RELATIVE_PATH: '/keycloak', JAVA_OPTS_KC_HEAP: heap });
  return env;
}
function run(command, args, { env = process.env, input, timeoutMs = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.stdout.on('data', chunk => { if (stdout.length < 8192) stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { if (stderr.length < 8192) stderr += chunk.toString(); });
    child.stdin.on('error', () => {});
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, timedOut, stdout, stderr }); });
    if (input === undefined) child.stdin.end(); else child.stdin.end(input);
  });
}
function safeError(error) { return { name: error?.name ?? 'Error', code: error?.code ?? null }; }
async function freeLoopbackPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
async function waitForReady(baseUrl, timeoutMs = 90000) {
  const until = Date.now() + timeoutMs;
  let lastStatus = null;
  while (Date.now() < until) {
    try {
      const response = await fetch(`${baseUrl}/realms/master/.well-known/openid-configuration`, { signal: AbortSignal.timeout(2000) });
      lastStatus = response.status;
      if (response.status === 200) {
        const body = await response.json();
        return { status: response.status, issuerPath: new URL(body.issuer).pathname };
      }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  const error = new Error('keycloak readiness deadline exceeded'); error.code = `last_http_${lastStatus ?? 'none'}`; throw error;
}
function writeArtifacts(receipt) {
  fs.writeFileSync(logPath, `${logLines.join('\n')}\n`, { flag: 'wx' });
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2), { flag: 'wx' });
}

async function main() {
  const receipt = {
    completed: false, runId, containerName, imageTag, imageDigest: image.split('@')[1], hostPort: null,
    memoryBytes, javaHeap: heap, volumes: [], externalNetworkPublished: false,
    secretValuesInFilesLogsArtifacts: false, generatedClientSecretKeys: Object.keys(secrets).filter(key => key !== 'KEYCLOAK_ADMIN_PASSWORD'),
    stage: 'preflight', cleanup,
  };
  try {
    if (process.env.VYVIZ_NATIVE_KEYCLOAK_RUN_GATE !== 'ready') throw Object.assign(new Error('explicit resource/build gate is not ready'), { code: 'gate_not_ready' });
    receipt.freeMemoryBytesAtGate = os.freemem();
    receipt.memoryBasis = 'host_at_least_1_5GiB';
    if (receipt.freeMemoryBytesAtGate < 1536 * 1024 * 1024) {
      if (receipt.freeMemoryBytesAtGate < 512 * 1024 * 1024) throw Object.assign(new Error('insufficient host memory for capped Node checker'), { code: 'host_memory_below_512MiB' });
      const vm = await run('wsl.exe', ['-d', 'docker-desktop', '-e', 'cat', '/proc/meminfo']);
      const available = /^MemAvailable:\s+(\d+) kB\s*$/m.exec(vm.stdout);
      receipt.dockerVmAvailableBytes = available ? Number(available[1]) * 1024 : null;
      if (vm.code !== 0 || vm.timedOut || !Number.isFinite(receipt.dockerVmAvailableBytes) || receipt.dockerVmAvailableBytes < 1536 * 1024 * 1024) throw Object.assign(new Error('Docker VM capacity unavailable or insufficient'), { code: 'docker_vm_memory_unavailable' });
      receipt.memoryBasis = 'host_at_least_512MiB_and_existing_Docker_VM_at_least_1_5GiB';
    }
    if (!fs.existsSync(checker)) throw Object.assign(new Error('root-owned connected checker is not present'), { code: 'checker_missing' });
    receipt.checker = path.basename(checker); log('preflight', 'passed');

    const port = await freeLoopbackPort();
    const baseUrl = `http://127.0.0.1:${port}/keycloak`;
    receipt.hostPort = port; receipt.baseUrl = baseUrl;
    receipt.stage = 'create_container'; cleanup.createAttempted = true;
    const create = await run('docker', ['create', '--name', containerName, '--publish', `127.0.0.1:${port}:8080`, '--memory', String(memoryBytes), '--env', 'KC_BOOTSTRAP_ADMIN_USERNAME', '--env', 'KC_BOOTSTRAP_ADMIN_PASSWORD', '--env', 'KC_HTTP_RELATIVE_PATH', '--env', 'JAVA_OPTS_KC_HEAP', image, 'start-dev', '--http-port=8080', '--http-relative-path=/keycloak'], { env: dockerEnv(true), timeoutMs: 30000 });
    if (create.timedOut || create.code !== 0) throw Object.assign(new Error('docker create failed'), { code: 'docker_create_failed' });
    cleanup.created = true; log('container_create', 'passed');

    receipt.stage = 'start_container';
    const start = await run('docker', ['start', containerName], { env: dockerEnv(), timeoutMs: 30000 });
    if (start.timedOut || start.code !== 0) throw Object.assign(new Error('docker start failed'), { code: 'docker_start_failed' });
    cleanup.started = true; log('container_start', 'passed');

    receipt.stage = 'readiness';
    receipt.readiness = await waitForReady(baseUrl);
    log('keycloak_readiness', `http_${receipt.readiness.status}`);

    receipt.stage = 'connected_native_check';
    const checkerEnv = { ...process.env, ...secrets, KEYCLOAK_BASE_URL: baseUrl, KEYCLOAK_ADMIN: 'admin', KEYCLOAK_ADMIN_USERNAME: 'admin', KEYCLOAK_FIXTURE_ID: runId };
    for (const key of Object.keys(checkerEnv)) if (/^(KUBECONFIG|CLOUDSDK_CONFIG|GOOGLE_APPLICATION_CREDENTIALS|AWS_|AZURE_|GCP_)/i.test(key)) delete checkerEnv[key];
    const check = await run(process.execPath, ['--max-old-space-size=128', checker], { env: checkerEnv, timeoutMs: 180000 });
    if (check.timedOut) throw Object.assign(new Error('connected native check deadline exceeded'), { code: 'connected_check_timeout' });
    receipt.connectedCheckExitCode = check.code;
    log('connected_native_check', `exit_${check.code}`);
    if (check.code !== 0) throw Object.assign(new Error('connected native check failed'), { code: `connected_check_exit_${check.code}` });
    receipt.stage = 'passed'; receipt.completed = true;
  } catch (error) {
    receipt.error = safeError(error); receipt.failedStage = receipt.stage; log(receipt.stage, `failed_${receipt.error.code ?? receipt.error.name}`);
    process.exitCode = 1;
  } finally {
    if (cleanup.createAttempted) {
      const stop = await run('docker', ['stop', '--time', '10', containerName], { env: dockerEnv(), timeoutMs: 20000 }).catch(error => ({ code: null, error }));
      cleanup.stopped = stop.code === 0; log('own_container_stop', cleanup.stopped ? 'passed' : `failed_${stop.code ?? safeError(stop.error).code ?? 'unknown'}`);
      if (!cleanup.stopped && cleanup.started) { receipt.completed = false; process.exitCode = 1; }
    }
    receipt.cleanup = { ...cleanup, otherContainersTouched: false, containerRemoved: false };
    receipt.stage = receipt.completed ? 'complete_stopped' : receipt.failedStage ?? 'preflight_failed';
    writeArtifacts(receipt);
    process.stdout.write(JSON.stringify({ completed: receipt.completed, stage: receipt.stage, receipt: path.basename(receiptPath), containerStopped: cleanup.stopped }) + '\n');
  }
}

main().catch(error => { process.stderr.write(JSON.stringify({ completed: false, name: error?.name, code: error?.code ?? null }) + '\n'); process.exitCode = 1; });
