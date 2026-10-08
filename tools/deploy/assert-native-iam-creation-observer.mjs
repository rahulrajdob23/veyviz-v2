import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const demand = (ok, reason) => {
  if (!ok) throw new Error(reason);
};
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const samePath = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const readPin = (pin) => {
  demand(pin && /^[a-f0-9]{64}$/.test(pin.sha256), 'observer_pin_missing');
  const bytes = fs.readFileSync(pin.path);
  demand(sha(bytes) === pin.sha256, 'observer_pin_changed');
  return bytes;
};
const writeNew = (file, value) => {
  const fd = fs.openSync(file, 'wx');
  try {
    fs.writeSync(fd, JSON.stringify(value, null, 2) + '\n');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
};
export function observerKubeconfigEnv(kubeconfigPin, expectedContext) {
  const config = JSON.parse(readPin(kubeconfigPin));
  demand(
    config['current-context'] === expectedContext &&
      config.contexts?.length === 1 &&
      config.users?.length === 1 &&
      config.clusters?.length === 1,
    'observer_kubeconfig_context_changed',
  );
  const context = config.contexts[0],
    user = config.users[0],
    cluster = config.clusters[0];
  demand(
    context.name === expectedContext &&
      context.context?.cluster === cluster.name &&
      context.context?.user === user.name &&
      cluster.name === expectedContext &&
      /^https:\/\//.test(cluster.cluster?.server ?? ''),
    'observer_kubeconfig_target_changed',
  );
  const execution = user.user?.exec;
  demand(
    execution &&
      path.basename(execution.command.replaceAll('\\', '/')).toLowerCase() ===
        'gke-gcloud-auth-plugin.exe' &&
      JSON.stringify(execution.args) ===
        JSON.stringify(['--use_application_default_credentials']) &&
      !execution.env?.length &&
      !user.user.token &&
      !user.user['auth-provider'],
    'observer_kubeconfig_adc_changed',
  );
  return { ...process.env, KUBECONFIG: kubeconfigPin.path };
}
export function nativeProcess(pid) {
  demand(Number.isInteger(pid) && pid > 0, 'observer_pid_invalid');
  const script = String.raw`$ErrorActionPreference='Stop'
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class ObserverArgv{[DllImport("shell32.dll",SetLastError=true)]static extern IntPtr CommandLineToArgvW([MarshalAs(UnmanagedType.LPWStr)]string s,out int n);[DllImport("kernel32.dll")]static extern IntPtr LocalFree(IntPtr p);public static string[] Split(string s){int n;var p=CommandLineToArgvW(s,out n);if(p==IntPtr.Zero)throw new Exception("argv_parse_failed");try{var a=new string[n];for(int i=0;i<n;i++)a[i]=Marshal.PtrToStringUni(Marshal.ReadIntPtr(p,i*IntPtr.Size));return a;}finally{LocalFree(p);}}}'
$p=Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}'
if($null -eq $p){'null';exit}
@{pid=[int]$p.ProcessId;birth=$p.CreationDate.ToUniversalTime().ToString('o');executablePath=$p.ExecutablePath;argv=@([ObserverArgv]::Split($p.CommandLine))}|ConvertTo-Json -Compress -Depth 5`;
  const result = spawnSync(
    'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 16384 },
  );
  demand(result.status === 0, 'observer_native_process_read_failed');
  return JSON.parse(result.stdout.trim());
}
export function verifyObserver(
  custody,
  minimumWaitSeconds,
  processRow,
  now = Date.now(),
  runtimeStart,
) {
  demand(
    custody.rootReviewed === true &&
      custody.project === 'veyviz-staging' &&
      custody.namespace === 'veyviz-staging',
    'observer_custody_target_changed',
  );
  demand([1200, 1800].includes(minimumWaitSeconds), 'observer_timeout_floor_invalid');
  const observer = custody.externalCreationReceiptCollector;
  demand(
    observer &&
      Number.isInteger(observer.schedulingMarginSeconds) &&
      observer.schedulingMarginSeconds >= 300,
    'observer_scheduling_margin_missing',
  );
  const descriptorPin = observer.lateStart ? runtimeStart?.descriptor : observer.startDescriptor;
  const d = JSON.parse(readPin(descriptorPin)),
    plan = JSON.parse(readPin(observer.plan));
  if (observer.lateStart) {
    demand(
      !observer.startDescriptor &&
        observer.lateStart.mode === 'canonical-after-proof-render' &&
        samePath(descriptorPin.path, observer.lateStart.descriptorPath),
      'observer_late_start_binding_changed',
    );
    demand(
      runtimeStart?.custody &&
        d.runtimeBinding?.custody.sha256 === runtimeStart.custody.sha256 &&
        samePath(d.runtimeBinding.custody.path, runtimeStart.custody.path) &&
        d.runtimeBinding.runId === custody.runId &&
        d.runtimeBinding.configDigest === runtimeStart.configDigest,
      'observer_runtime_start_binding_changed',
    );
    demand(
      JSON.stringify(JSON.parse(readPin(runtimeStart.custody))) === JSON.stringify(custody),
      'observer_runtime_custody_changed',
    );
    observerKubeconfigEnv(observer.lateStart.kubeconfig, plan.context);
    demand(
      samePath(d.runtimeBinding?.kubeconfig?.path, observer.lateStart.kubeconfig.path) &&
        d.runtimeBinding.kubeconfig.sha256 === observer.lateStart.kubeconfig.sha256,
      'observer_kubeconfig_binding_changed',
    );
    demand(
      samePath(d.executable.path, observer.lateStart.executable.path) &&
        d.executable.sha256 === observer.lateStart.executable.sha256,
      'observer_late_executable_changed',
    );
  }
  demand(
    d.schema === 1 && d.rootReviewed === true && d.kind === 'native-iam-creation-observer-start',
    'observer_start_not_admitted',
  );
  demand(
    plan.rootReviewed === true &&
      plan.remoteWrites === 0 &&
      plan.namespace === custody.namespace &&
      plan.jobName === 'tenant-client-reconcile' &&
      plan.tenantId === 'gated-community',
    'observer_plan_target_changed',
  );
  demand(
    samePath(d.plan.path, observer.plan.path) &&
      d.plan.sha256 === observer.plan.sha256 &&
      samePath(d.helper.path, plan.collector) &&
      d.helper.sha256 === plan.collectorSHA256 &&
      samePath(d.journal, plan.output),
    'observer_start_binding_changed',
  );
  readPin(d.helper);
  readPin(d.executable);
  demand(!fs.existsSync(plan.stopPath), 'observer_stop_requested');
  const bytes = fs.readFileSync(d.journal);
  demand(
    Number.isInteger(d.readyPrefix.bytes) &&
      d.readyPrefix.bytes > 0 &&
      d.readyPrefix.bytes <= 4096 &&
      bytes.length >= d.readyPrefix.bytes &&
      sha(bytes.subarray(0, d.readyPrefix.bytes)) === d.readyPrefix.sha256,
    'observer_ready_prefix_changed',
  );
  const prefix = bytes.subarray(0, d.readyPrefix.bytes);
  demand(
    prefix.at(-1) === 10 && prefix.toString('utf8').trim().split(/\r?\n/).length === 1,
    'observer_ready_prefix_not_whole_row',
  );
  const rows = bytes
    .toString('utf8')
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  const ready = rows[0];
  demand(
    ready.event === 'collector_ready' &&
      ready.planSHA256 === observer.plan.sha256 &&
      ready.pid === d.pid &&
      ready.remoteWrites === 0 &&
      rows.filter((row) => row.event === 'collector_ready').length === 1,
    'observer_readiness_changed',
  );
  demand(
    rows.every((row) => row.event !== 'collector_failed' && row.event !== 'native_logs_closed'),
    'observer_terminal_or_failure',
  );
  demand(rows.length === 1, 'observer_already_consumed');
  demand(
    Number.isInteger(plan.waitForHookSeconds) &&
      plan.waitForHookSeconds <= 3600 &&
      plan.waitForHookSeconds >= 300 &&
      plan.maxSeconds === 1800,
    'observer_windows_changed',
  );
  const started = Date.parse(ready.startedAt);
  demand(
    Number.isFinite(started) &&
      started <= now &&
      started + plan.waitForHookSeconds * 1000 - now >=
        (minimumWaitSeconds + observer.schedulingMarginSeconds) * 1000,
    'observer_wait_budget_insufficient',
  );
  const actual = processRow ?? nativeProcess(d.pid);
  demand(
    actual &&
      actual.pid === d.pid &&
      actual.birth === d.birth &&
      samePath(actual.executablePath, d.executable.path) &&
      JSON.stringify(actual.argv) === JSON.stringify(d.argv),
    'observer_dead_or_process_changed',
  );
  let args = d.argv.slice(1);
  if (/^--max-old-space-size=([0-9]+)$/.test(args[0] ?? '')) {
    demand(
      Number(args[0].split('=')[1]) > 0 && Number(args[0].split('=')[1]) <= 512,
      'observer_node_memory_option_changed',
    );
    args = args.slice(1);
  }
  demand(
    samePath(d.argv[0], d.executable.path) &&
      args.length === 5 &&
      samePath(args[0], d.helper.path) &&
      args[1] === '--plan' &&
      samePath(args[2], d.plan.path) &&
      args[3] === '--sha256' &&
      args[4] === d.plan.sha256,
    'observer_argv_binding_changed',
  );
  return {
    observerAlive: true,
    minimumWaitSeconds,
    schedulingMarginSeconds: observer.schedulingMarginSeconds,
    remoteWrites: 0,
  };
}
export async function startObserver(custodyPin, configDigest, runId) {
  const custody = JSON.parse(readPin(custodyPin)),
    observer = custody.externalCreationReceiptCollector,
    policy = observer?.lateStart;
  demand(
    custody.rootReviewed === true &&
      custody.project === 'veyviz-staging' &&
      custody.namespace === 'veyviz-staging' &&
      custody.runId === runId &&
      /^sha256:[a-f0-9]{64}$/.test(configDigest),
    'observer_launch_not_admitted',
  );
  demand(
    policy?.mode === 'canonical-after-proof-render' &&
      !observer.startDescriptor &&
      Number.isInteger(policy.startupTimeoutSeconds) &&
      policy.startupTimeoutSeconds > 0 &&
      policy.startupTimeoutSeconds <= 90,
    'observer_launch_policy_changed',
  );
  const plan = JSON.parse(readPin(observer.plan));
  demand(
    plan.rootReviewed === true &&
      plan.remoteWrites === 0 &&
      plan.namespace === custody.namespace &&
      plan.context === 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1' &&
      plan.sourceCommit === custody.currentExecutorCommit,
    'observer_launch_target_changed',
  );
  demand(
    plan.collectorSHA256 === observer.source.sha256 &&
      samePath(plan.collector, observer.source.path),
    'observer_launch_helper_changed',
  );
  readPin(observer.source);
  readPin(policy.executable);
  const childEnvironment = observerKubeconfigEnv(policy.kubeconfig, plan.context);
  const failurePath = policy.descriptorPath + '.failed.json';
  for (const file of [plan.output, plan.stopPath, policy.descriptorPath, failurePath])
    demand(
      typeof file === 'string' && file.length > 0 && !fs.existsSync(file),
      'observer_launch_output_exists',
    );
  demand(
    new Set(
      [plan.output, plan.stopPath, policy.descriptorPath, failurePath].map((x) =>
        path.resolve(x).toLowerCase(),
      ),
    ).size === 4,
    'observer_launch_output_collision',
  );
  const child = spawn(
    policy.executable.path,
    [
      '--max-old-space-size=128',
      plan.collector,
      '--plan',
      observer.plan.path,
      '--sha256',
      observer.plan.sha256,
    ],
    { detached: true, windowsHide: true, stdio: 'ignore', env: childEnvironment },
  );
  let launchError;
  child.on('error', (error) => {
    launchError = error;
  });
  let actual;
  try {
    actual = nativeProcess(child.pid);
    demand(actual, 'observer_start_not_live');
    const deadline = Date.now() + policy.startupTimeoutSeconds * 1000;
    while (!fs.existsSync(plan.output) || fs.readFileSync(plan.output).at(-1) !== 10) {
      demand(
        !launchError && child.exitCode === null && child.signalCode === null,
        'observer_start_failed',
      );
      demand(Date.now() < deadline, 'observer_start_timeout');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const bytes = fs.readFileSync(plan.output);
    const d = {
      schema: 1,
      kind: 'native-iam-creation-observer-start',
      rootReviewed: true,
      pid: actual.pid,
      birth: actual.birth,
      executable: policy.executable,
      argv: actual.argv,
      helper: observer.source,
      plan: observer.plan,
      journal: plan.output,
      readyPrefix: { bytes: bytes.length, sha256: sha(bytes) },
      runtimeBinding: { custody: custodyPin, runId, configDigest, kubeconfig: policy.kubeconfig },
    };
    writeNew(policy.descriptorPath, d);
    const runtimeStart = {
      descriptor: {
        path: policy.descriptorPath,
        sha256: sha(fs.readFileSync(policy.descriptorPath)),
      },
      custody: custodyPin,
      configDigest,
    };
    verifyObserver(custody, 1800, undefined, Date.now(), runtimeStart);
    child.unref();
    return runtimeStart;
  } catch (error) {
    if (!fs.existsSync(plan.stopPath))
      fs.writeFileSync(plan.stopPath, 'canonical observer startup refused\n', { flag: 'wx' });
    const deadline = Date.now() + 15000;
    while (
      !launchError &&
      child.exitCode === null &&
      child.signalCode === null &&
      Date.now() < deadline
    )
      await new Promise((resolve) => setTimeout(resolve, 100));
    let processAbsent = false;
    try {
      processAbsent = !child.pid || nativeProcess(child.pid) === null;
    } catch {
      /* An unreadable identity never qualifies cleanup. */
    }
    writeNew(failurePath, {
      kind: 'canonical-observer-start-refused',
      custody: custodyPin,
      configDigest,
      runId,
      pid: child.pid ?? null,
      birth: actual?.birth ?? null,
      reason: String(error.message),
      stopRequested: true,
      processAbsent,
      remoteWrites: 0,
    });
    child.unref();
    throw error;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const value = (key) => process.argv[process.argv.indexOf(key) + 1];
    const custodyPin = { path: value('--custody'), sha256: value('--sha256') },
      custody = JSON.parse(readPin(custodyPin));
    if (process.argv.includes('--start'))
      console.log(
        JSON.stringify(
          await startObserver(custodyPin, value('--runtime-config-digest'), value('--run-id')),
        ),
      );
    else {
      const runtimeStart = custody.externalCreationReceiptCollector?.lateStart
        ? {
            descriptor: { path: value('--descriptor'), sha256: value('--descriptor-sha256') },
            custody: custodyPin,
            configDigest: value('--runtime-config-digest'),
          }
        : undefined;
      console.log(
        JSON.stringify(
          verifyObserver(
            custody,
            Number(value('--minimum-wait-seconds')),
            undefined,
            Date.now(),
            runtimeStart,
          ),
        ),
      );
    }
  } catch (error) {
    console.error(String(error.message));
    process.exitCode = 1;
  }
}
