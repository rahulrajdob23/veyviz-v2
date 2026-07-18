#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_PACKAGE = 'ai.veyviz.mobile.v1';
const DEFAULT_OUT = path.join(repoRoot, 'artifacts', 'mobile-v1', 'native-device', 'run');
const ALLOWED_MUTATIONS = Object.freeze([
  'am force-stop <package>',
  'am start -W -n <component>',
  'optional exec-out screencap -p',
]);

function resolveAdb() {
  const executable = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const candidates = [
    process.env.ADB_PATH,
    process.env.ANDROID_HOME && path.join(process.env.ANDROID_HOME, 'platform-tools', executable),
    process.env.ANDROID_SDK_ROOT &&
      path.join(process.env.ANDROID_SDK_ROOT, 'platform-tools', executable),
    process.env.LOCALAPPDATA &&
      path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', executable),
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? 'adb';
}

function defaultExecute(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    encoding: options.binary ? null : 'utf8',
    timeout: options.timeoutMs ?? 15_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? (options.binary ? Buffer.alloc(0) : ''),
    stderr: result.stderr ?? (options.binary ? Buffer.alloc(0) : ''),
    error: result.error?.message,
  };
}

export function maskSerial(serial) {
  const digest = crypto
    .createHash('sha256')
    .update(`veyviz-mobile-evidence-v1:${serial}`)
    .digest('hex')
    .slice(0, 12);
  return `android-device-${digest}`;
}

export function redactText(value, secrets = []) {
  let text = String(value ?? '');
  for (const secret of secrets.filter(Boolean).sort((a, b) => b.length - a.length)) {
    text = text.split(secret).join('[REDACTED]');
  }
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/giu, 'Bearer [REDACTED]')
    .replace(/\b(token|secret|password|credential|authorization)=([^\s&]+)/giu, '$1=[REDACTED]')
    .replace(/rtsp:\/\/[^\s]+/giu, 'rtsp://[REDACTED]')
    .replace(/https?:\/\/[^\s?]+\?[^\s]+/giu, '[REDACTED_URL_WITH_QUERY]')
    .replace(/gs:\/\/[^\s]+/giu, 'gs://[REDACTED]')
    .replace(/file:\/\/[^\s]+/giu, 'file://[REDACTED]');
}

function assertSafePackage(packageName) {
  if (!/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/u.test(packageName)) {
    throw new Error('Invalid Android package name.');
  }
}

export function parseDevices(output) {
  return String(output ?? '')
    .split(/\r?\n/u)
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [serial, state] = line.split(/\s+/u);
      return { serial, state: state ?? 'unknown' };
    });
}

export function parsePackageFacts(output, packageName) {
  const text = String(output ?? '');
  const versionName = text.match(/\bversionName=([^\s]+)/u)?.[1] ?? null;
  const versionCode = text.match(/\bversionCode=(\d+)/u)?.[1] ?? null;
  return { packageName, versionName, versionCode };
}

export function parseLaunchTiming(output) {
  const text = String(output ?? '');
  const value = (name) => {
    const match = text.match(new RegExp(`^${name}:\\s*(\\d+)$`, 'mu'));
    return match ? Number(match[1]) : null;
  };
  return {
    status: text.match(/^Status:\s*(\S+)/mu)?.[1] ?? null,
    thisTimeMs: value('ThisTime'),
    totalTimeMs: value('TotalTime'),
    waitTimeMs: value('WaitTime'),
  };
}

export function parseMemorySummary(output) {
  const text = String(output ?? '');
  const totalLine = text.split(/\r?\n/u).find((line) => /^\s*TOTAL\s+\d+/u.test(line));
  const totalPssMatch = text.match(/TOTAL PSS:\s*(\d+)/u);
  const totalRssMatch = text.match(/TOTAL RSS:\s*(\d+)/u);
  const columns = totalLine?.trim().split(/\s+/u) ?? [];
  return {
    totalPssKb: totalPssMatch ? Number(totalPssMatch[1]) : columns[1] ? Number(columns[1]) : null,
    totalRssKb: totalRssMatch ? Number(totalRssMatch[1]) : null,
  };
}

export function inspectPng(buffer) {
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 24 ||
    buffer.toString('hex', 0, 8) !== '89504e470d0a1a0a'
  ) {
    throw new Error('ADB screencap did not return a valid PNG.');
  }
  return {
    bytes: buffer.length,
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
  };
}

export function scanCrashAnr(logcat, sinceEpochSeconds, packageName) {
  const lines = String(logcat ?? '')
    .split(/\r?\n/u)
    .filter((line) => {
      const epoch = Number(line.match(/^\s*(\d+(?:\.\d+)?)/u)?.[1]);
      return Number.isFinite(epoch) && epoch >= sinceEpochSeconds;
    });
  const relevant = lines.filter(
    (line) => line.includes(packageName) || /FATAL EXCEPTION|ANR in|am_crash|am_anr/iu.test(line),
  );
  return {
    fatalExceptionCount: relevant.filter((line) => /FATAL EXCEPTION|am_crash/iu.test(line)).length,
    anrCount: relevant.filter((line) => /ANR in|am_anr/iu.test(line)).length,
    linesExamined: relevant.length,
    rawLogIncluded: false,
  };
}

function adbCall(execute, adb, serial, args, options = {}) {
  const result = execute(adb, ['-s', serial, ...args], options);
  if (result.error || result.status !== 0) {
    const detail = Buffer.isBuffer(result.stderr) ? result.stderr.toString('utf8') : result.stderr;
    throw new Error(redactText(detail || result.error || `adb exited ${result.status}`, [serial]));
  }
  return result.stdout;
}

function readProp(execute, adb, serial, property) {
  return String(adbCall(execute, adb, serial, ['shell', 'getprop', property])).trim() || null;
}

function median(values) {
  const usable = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!usable.length) return null;
  const middle = Math.floor(usable.length / 2);
  return usable.length % 2 ? usable[middle] : Math.round((usable[middle - 1] + usable[middle]) / 2);
}

function artifactReference(filePath) {
  const relative = path.relative(repoRoot, filePath).replaceAll('\\', '/');
  if (!relative || relative.startsWith('../') || path.isAbsolute(relative))
    return `external-output/${path.basename(filePath)}`;
  return relative;
}

function launchSummary(runs) {
  return {
    runs,
    medianTotalTimeMs: median(runs.map((run) => run.totalTimeMs)),
    medianWaitTimeMs: median(runs.map((run) => run.waitTimeMs)),
  };
}

export async function collectAndroidDeviceEvidence(options = {}) {
  const execute = options.execute ?? defaultExecute;
  const adb = options.adb ?? resolveAdb();
  const packageName = options.packageName ?? DEFAULT_PACKAGE;
  const runCount = Math.max(1, Math.min(Number(options.runCount ?? 3), 10));
  assertSafePackage(packageName);

  const deviceResult = execute(adb, ['devices', '-l']);
  if (deviceResult.error || deviceResult.status !== 0)
    throw new Error(deviceResult.stderr || deviceResult.error || 'adb devices failed');
  const devices = parseDevices(deviceResult.stdout);
  const authorized = devices.filter((device) => device.state === 'device');
  const selected = options.serial
    ? authorized.find((device) => device.serial === options.serial)
    : authorized.length === 1
      ? authorized[0]
      : null;
  if (!selected) {
    throw new Error(
      options.serial
        ? 'Requested authorized Android device was not found.'
        : `Expected exactly one authorized Android device; found ${authorized.length}.`,
    );
  }

  const serial = selected.serial;
  const secrets = [serial];
  const startedAt = new Date().toISOString();
  const logStartEpoch = Number(
    String(adbCall(execute, adb, serial, ['shell', 'date', '+%s'])).trim(),
  );
  const packageOutput = adbCall(execute, adb, serial, ['shell', 'dumpsys', 'package', packageName]);
  const componentOutput = String(
    adbCall(execute, adb, serial, [
      'shell',
      'cmd',
      'package',
      'resolve-activity',
      '--brief',
      packageName,
    ]),
  ).trim();
  const component = componentOutput.split(/\r?\n/u).find((line) => line.includes('/'));
  if (!component || !component.startsWith(`${packageName}/`))
    throw new Error('Unable to resolve a launch activity for the package.');

  const coldRuns = [];
  const warmRuns = [];
  for (let index = 0; index < runCount; index += 1) {
    adbCall(execute, adb, serial, ['shell', 'am', 'force-stop', packageName]);
    coldRuns.push(
      parseLaunchTiming(
        adbCall(execute, adb, serial, ['shell', 'am', 'start', '-W', '-n', component]),
      ),
    );
    warmRuns.push(
      parseLaunchTiming(
        adbCall(execute, adb, serial, ['shell', 'am', 'start', '-W', '-n', component]),
      ),
    );
  }

  const memory = parseMemorySummary(
    adbCall(execute, adb, serial, ['shell', 'dumpsys', 'meminfo', packageName]),
  );
  let screenshot = { captured: false, operatorRequested: false };
  if (options.screenshot) {
    const png = adbCall(execute, adb, serial, ['exec-out', 'screencap', '-p'], {
      binary: true,
      timeoutMs: 20_000,
    });
    const screenshotFile =
      options.screenshotFile ?? path.join(options.outDir ?? DEFAULT_OUT, 'screen.png');
    fs.mkdirSync(path.dirname(screenshotFile), { recursive: true });
    fs.writeFileSync(screenshotFile, png);
    screenshot = {
      captured: true,
      operatorRequested: true,
      artifact: artifactReference(screenshotFile),
      ...inspectPng(png),
    };
  }

  const logcat = adbCall(execute, adb, serial, ['logcat', '-d', '-v', 'epoch'], {
    timeoutMs: 30_000,
  });
  const crashAnr = scanCrashAnr(logcat, logStartEpoch, packageName);
  adbCall(execute, adb, serial, ['shell', 'am', 'force-stop', packageName]);

  const launches = [...coldRuns, ...warmRuns];
  const launchesPassed = launches.every(
    (run) => run.status === 'ok' && Number.isFinite(run.totalTimeMs),
  );
  const runtimePassed =
    launchesPassed && crashAnr.fatalExceptionCount === 0 && crashAnr.anrCount === 0;

  const report = {
    schema: 'veyviz.mobile.v1.android-device-acceptance-evidence.v1',
    generatedAt: new Date().toISOString(),
    startedAt,
    status: runtimePassed ? 'LOCAL_EVIDENCE_COLLECTED' : 'LOCAL_FAILURE_OBSERVED',
    releaseDecision: 'NO_GO_UNTIL_FULL_OPERATOR_AND_RELEASE_GATES_PASS',
    safety: {
      mode: 'read-only-except-bounded-app-lifecycle-and-optional-screencap',
      allowedMutations: ALLOWED_MUTATIONS,
      installsOrUninstalls: false,
      appDataCleared: false,
      deviceSettingsChanged: false,
      networkStateChanged: false,
      logBufferCleared: false,
      inputEventsInjected: false,
      backendOrProductMutationAttempted: false,
    },
    device: {
      id: maskSerial(serial),
      serialRedacted: true,
      manufacturer: readProp(execute, adb, serial, 'ro.product.manufacturer'),
      model: readProp(execute, adb, serial, 'ro.product.model'),
      androidVersion: readProp(execute, adb, serial, 'ro.build.version.release'),
      apiLevel: readProp(execute, adb, serial, 'ro.build.version.sdk'),
      abi: readProp(execute, adb, serial, 'ro.product.cpu.abi'),
    },
    app: parsePackageFacts(packageOutput, packageName),
    launchPerformance: {
      runCount,
      allRunsPassed: launchesPassed,
      cold: launchSummary(coldRuns),
      warm: launchSummary(warmRuns),
      measuredWith:
        'adb shell am start -W; warm is an immediate process-alive re-entry and Android may reuse the foreground activity',
    },
    memory,
    crashAnr,
    screenshot,
    operatorRequired: [
      {
        id: 'network-offline-recovery',
        reason:
          'Automation must not toggle device radios, Wi-Fi, mobile data, VPN, or airplane mode.',
        steps: [
          'Operator disconnects the approved test network.',
          'Operator exercises the approved offline UI flow.',
          'Operator restores the network and records recovery without duplicate actions.',
        ],
      },
      {
        id: 'accessibility',
        reason:
          'TalkBack, font scaling, focus order, and touch-target judgment require supervised human observation.',
        steps: [
          'Enable the approved accessibility configuration manually.',
          'Run the mobile acceptance matrix.',
          'Restore the original device configuration.',
        ],
      },
      {
        id: 'authenticated-flows',
        reason:
          'The evidence runner must not enter credentials, alter tenant data, acknowledge alerts, export media, or register push devices.',
        steps: [
          'Use an approved test account and tenant.',
          'Perform only the separately authorized UAT script.',
          'Record redacted request and audit references outside this runner.',
        ],
      },
    ],
    limitations: [
      'Launch timing from am start -W is device-local evidence, not an end-user percentile or backend latency result.',
      'The warm measurement is an immediate process-alive re-entry; Android may classify it as hot activity reuse.',
      'Memory is a point-in-time dumpsys summary, not leak, battery, CPU, frame-time, or sustained-load proof.',
      'A screenshot proves pixels were captured; it does not prove screen correctness, accessibility, or functional backend wiring.',
      'No raw logcat lines are included to avoid leaking credentials, media references, tenant data, or device identifiers.',
    ],
  };
  return JSON.parse(redactText(JSON.stringify(report), secrets));
}

function parseArgs(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`);
    const key = arg.slice(2);
    if (key === 'screenshot') {
      values.set(key, true);
      continue;
    }
    const next = argv[index + 1];
    if (!next || next.startsWith('--')) throw new Error(`Missing value for --${key}`);
    values.set(key, next);
    index += 1;
  }
  return values;
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const outDir = path.resolve(repoRoot, args.get('out') || DEFAULT_OUT);
    const report = await collectAndroidDeviceEvidence({
      outDir,
      packageName: args.get('package') || DEFAULT_PACKAGE,
      serial: args.get('serial'),
      runCount: args.get('runs') || 3,
      screenshot: args.has('screenshot'),
    });
    fs.mkdirSync(outDir, { recursive: true });
    const output = path.join(outDir, 'summary.json');
    fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`android-device-acceptance-evidence wrote ${path.relative(repoRoot, output)}`);
    console.log(`status=${report.status}`);
  } catch (error) {
    console.error(`android-device-acceptance-evidence FAILED: ${redactText(error.message)}`);
    process.exitCode = 1;
  }
}
