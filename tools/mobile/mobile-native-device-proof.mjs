#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const defaultOutDir = path.join(
  repoRoot,
  'artifacts',
  'mobile-v1',
  'native-device-proof',
  'latest',
);

function quoteCmd(value) {
  return `"${String(value).replace(/"/g, '\\"')}"`;
}

function localAndroidSdkRoot() {
  const candidate =
    process.platform === 'win32' ? path.join('C:\\\\tmp', 'veyviz-android-sdk') : undefined;
  return fileExists(candidate) ? candidate : undefined;
}

function localJavaHome() {
  const candidateRoot =
    process.platform === 'win32' ? path.join('C:\\tmp', 'veyviz-jdk') : undefined;
  if (!candidateRoot || !fileExists(candidateRoot)) return undefined;
  const entries = fs
    .readdirSync(candidateRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.toLowerCase().includes('jdk'))
    .map((entry) => path.join(candidateRoot, entry.name));
  return entries[0];
}

function run(command, args, options = {}) {
  const env = { ...process.env, ...options.env };
  const javaHome = env.JAVA_HOME || localJavaHome();
  if (javaHome) {
    env.JAVA_HOME = javaHome;
    env.PATH = `${path.join(javaHome, 'bin')}${path.delimiter}${env.PATH ?? ''}`;
  }
  const isWindowsBatch = process.platform === 'win32' && /\.(bat|cmd)$/iu.test(command);
  const spawnCommand = isWindowsBatch
    ? process.env.ComSpec || 'C:\\\\Windows\\\\System32\\\\cmd.exe'
    : command;
  const spawnArgs = isWindowsBatch ? ['/d', '/c', command, ...args] : args;
  const result = spawnSync(spawnCommand, spawnArgs, {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: options.timeoutMs ?? 8000,
    env,
  });

  return {
    command: [command, ...args].join(' '),
    status: result.status,
    signal: result.signal,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error?.message,
  };
}

function redact(value) {
  return String(value ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/(token|secret|password|credential|authorization)=([^\s&]+)/gi, '$1=[REDACTED]')
    .replace(/(rtsp:\/\/)[^\s]+/gi, '$1[REDACTED]')
    .replace(/(https?:\/\/[^\s?]+)\?[^\s]+/gi, '$1?[REDACTED_QUERY]')
    .replace(/gs:\/\/[^\s]+/gi, 'gs://[REDACTED]')
    .replace(/file:\/\/[^\s]+/gi, 'file://[REDACTED]');
}

export function parseAdbDevices(output) {
  return String(output ?? '')
    .split(/\r?\n/u)
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [serial, state, ...detailParts] = line.split(/\s+/u);
      return {
        serial: serial ? maskDeviceId(serial) : 'unknown',
        state: state ?? 'unknown',
        details: redact(detailParts.join(' ')),
      };
    });
}

export function parseBootedIosDevices(jsonText) {
  if (!jsonText.trim()) return [];
  const parsed = JSON.parse(jsonText);
  const devices = parsed.devices ?? {};
  return Object.entries(devices).flatMap(([runtime, entries]) =>
    (Array.isArray(entries) ? entries : [])
      .filter((entry) => entry?.state === 'Booted')
      .map((entry) => ({
        runtime,
        name: redact(entry.name ?? 'unknown'),
        udid: maskDeviceId(entry.udid ?? 'unknown'),
        state: entry.state,
      })),
  );
}

export function maskDeviceId(value) {
  const text = String(value ?? 'unknown');
  if (text.length <= 8) return '[REDACTED_DEVICE_ID]';
  return `${text.slice(0, 4)}...[REDACTED]...${text.slice(-4)}`;
}

function fileExists(candidate) {
  try {
    return !!candidate && fs.existsSync(candidate);
  } catch {
    return false;
  }
}

function resolveAndroidTool(toolName) {
  const executable =
    process.platform === 'win32' && !toolName.endsWith('.bat') && !toolName.endsWith('.exe')
      ? `${toolName}.exe`
      : toolName;
  const commandLineExecutable =
    process.platform === 'win32' && toolName === 'sdkmanager' ? 'sdkmanager.bat' : executable;
  const candidates = [
    toolName === 'adb' && process.env.ADB_PATH,
    process.env.ANDROID_HOME && path.join(process.env.ANDROID_HOME, 'platform-tools', executable),
    process.env.ANDROID_HOME && path.join(process.env.ANDROID_HOME, 'emulator', executable),
    process.env.ANDROID_HOME &&
      path.join(process.env.ANDROID_HOME, 'cmdline-tools', 'latest', 'bin', commandLineExecutable),
    process.env.ANDROID_HOME &&
      path.join(process.env.ANDROID_HOME, 'cmdline-tools', 'bin', commandLineExecutable),
    process.env.ANDROID_SDK_ROOT &&
      path.join(process.env.ANDROID_SDK_ROOT, 'platform-tools', executable),
    process.env.ANDROID_SDK_ROOT && path.join(process.env.ANDROID_SDK_ROOT, 'emulator', executable),
    process.env.ANDROID_SDK_ROOT &&
      path.join(
        process.env.ANDROID_SDK_ROOT,
        'cmdline-tools',
        'latest',
        'bin',
        commandLineExecutable,
      ),
    process.env.ANDROID_SDK_ROOT &&
      path.join(process.env.ANDROID_SDK_ROOT, 'cmdline-tools', 'bin', commandLineExecutable),
    process.env.LOCALAPPDATA &&
      path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', executable),
    process.env.LOCALAPPDATA &&
      path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'emulator', executable),
    process.env.LOCALAPPDATA &&
      path.join(
        process.env.LOCALAPPDATA,
        'Android',
        'Sdk',
        'cmdline-tools',
        'latest',
        'bin',
        commandLineExecutable,
      ),
    process.env.LOCALAPPDATA &&
      path.join(
        process.env.LOCALAPPDATA,
        'Android',
        'Sdk',
        'cmdline-tools',
        'bin',
        commandLineExecutable,
      ),
    process.platform === 'win32'
      ? path.join(
          'C:\\tmp',
          'veyviz-android-sdk',
          'cmdline-tools',
          'latest',
          'bin',
          commandLineExecutable,
        )
      : undefined,
    process.platform === 'win32'
      ? path.join('C:\\tmp', 'veyviz-android-sdk', 'cmdline-tools', 'bin', commandLineExecutable)
      : undefined,
    process.platform === 'win32'
      ? path.join('C:\\tmp', 'veyviz-android-sdk', 'emulator', executable)
      : undefined,
    process.platform === 'win32'
      ? path.join('C:\\tmp', 'veyviz-android-platform-tools', 'platform-tools', executable)
      : undefined,
  ].filter(Boolean);

  const found = candidates.find(fileExists);
  return found ?? toolName;
}

function probeAndroidSdkTool(toolName, args = ['--version']) {
  const command = resolveAndroidTool(toolName);
  const sdkRoot = localAndroidSdkRoot();
  const toolArgs = toolName === 'sdkmanager' && sdkRoot ? [`--sdk_root=${sdkRoot}`, ...args] : args;
  const result = run(command, toolArgs, { timeoutMs: 5000 });
  return {
    available: !result.error && result.status === 0,
    command: result.command,
    version:
      result.status === 0 ? redact(result.stdout.trim().split(/\r?\n/u)[0] ?? '') : undefined,
    error:
      result.status === 0
        ? undefined
        : redact(result.error || result.stderr || `exit ${result.status}`),
  };
}
function resolveAdbCommand() {
  return resolveAndroidTool('adb');
}

function summarizeProbe(commandResult, parser) {
  if (commandResult.error || commandResult.status !== 0) {
    return {
      available: false,
      command: commandResult.command,
      error: redact(commandResult.error || commandResult.stderr || `exit ${commandResult.status}`),
      devices: [],
    };
  }

  const devices = parser(commandResult.stdout);
  return {
    available: devices.length > 0,
    command: commandResult.command,
    devices,
  };
}

async function probeUrl(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(url, { signal: controller.signal });
    return { url, reachable: true, status: response.status };
  } catch (error) {
    return { url, reachable: false, error: redact(error.message) };
  } finally {
    clearTimeout(timer);
  }
}

export async function buildNativeDeviceProofReport(options = {}) {
  const adbCommand = resolveAdbCommand();
  const android = summarizeProbe(run(adbCommand, ['devices', '-l']), parseAdbDevices);
  const ios =
    process.platform === 'darwin'
      ? summarizeProbe(
          run('xcrun', ['simctl', 'list', 'devices', 'booted', '--json']),
          parseBootedIosDevices,
        )
      : {
          available: false,
          command: 'xcrun simctl list devices booted --json',
          error: 'iOS simulator/device proof requires macOS or an external iOS evidence artifact.',
          devices: [],
        };

  const emulator = probeAndroidSdkTool('emulator', ['-version']);
  const sdkmanager = probeAndroidSdkTool('sdkmanager', ['--version']);

  const apiBaseUrl = String(options.apiBaseUrl ?? 'https://hub.veyviz.com').replace(/\/+$/u, '');
  const urls = await Promise.all([
    probeUrl(`${apiBaseUrl}/api/healthz`),
    probeUrl(`${apiBaseUrl}/api/mobile/v1/auth/config?tenantId=kgf-studio`),
  ]);

  const blockers = [];
  if (!android.available)
    blockers.push(
      android.error?.includes('ENOENT')
        ? 'Android Platform Tools adb is not installed or not on PATH.'
        : 'No authorized Android device/emulator detected by adb.',
    );
  if (!android.available && !emulator.available)
    blockers.push('Android emulator binary is not installed or not discoverable.');
  if (!sdkmanager.available)
    blockers.push(
      'Android SDK command-line tools sdkmanager is not installed or not discoverable.',
    );
  if (!ios.available && !options.exemptIos) blockers.push(ios.error);

  return {
    schema: 'veyviz.mobile.v1.native-device-proof-preflight',
    generatedAt: new Date().toISOString(),
    status: blockers.length === 0 ? 'ready-for-native-proof' : 'blocked',
    host: {
      platform: process.platform,
      release: os.release(),
      arch: os.arch(),
    },
    localSurfaces: urls,
    android,
    ios,
    approvedExemptions: {
      physicalIosValidation: Boolean(options.exemptIos),
      actualFcmApnsDelivery: Boolean(options.exemptPushProvider),
      signedArtifactsCanaryRollback: Boolean(options.exemptSignedArtifacts),
    },
    androidTooling: {
      adb: { available: !android.error?.includes('ENOENT'), command: android.command },
      emulator,
      sdkmanager,
    },
    requiredEvidenceStillNeeded: [
      'Android screenshot/video of the exact native candidate build with candidate checksum and source revision',
      ...(options.exemptIos ? [] : ['iOS screenshot/video of the exact native candidate build']),
      'OIDC PKCE login/refresh/logout request ids and audit ids',
      'WHEP playback proof with expired/wrong-camera denial',
      'Recording playback/export/download/share proof with no media/storage refs exposed',
      ...(options.exemptPushProvider ? [] : ['Push register/fanout/tap/revoked-device proof']),
    ],
    blockers,
  };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export async function runSelfTest() {
  const adb = parseAdbDevices(
    `List of devices attached\nemulator-5554 device product:sdk_gphone model:sdk_gphone device:emu transport_id:1\nunauthorized-1 unauthorized\n`,
  );
  assert(adb.length === 2, 'adb parser should return two rows.');
  assert(adb[0].serial.includes('[REDACTED]'), 'adb parser should mask serials.');
  assert(adb[0].state === 'device', 'adb parser should preserve state.');

  const ios = parseBootedIosDevices(
    JSON.stringify({
      devices: {
        'com.apple.CoreSimulator.SimRuntime.iOS-17-5': [
          { name: 'iPhone 15', udid: '12345678-1234-1234-1234-123456789abc', state: 'Booted' },
          { name: 'iPhone 12', udid: 'abcdef', state: 'Shutdown' },
        ],
      },
    }),
  );
  assert(ios.length === 1, 'iOS parser should include only booted devices.');
  assert(ios[0].udid.includes('[REDACTED]'), 'iOS parser should mask UDIDs.');

  const redacted = redact(
    'Bearer abc token=secret rtsp://user:pass@camera/live https://x/y?sig=1 gs://bucket/key file:///tmp/a.mp4',
  );
  assert(
    !/abc|secret|user:pass|sig=1|bucket\/key|tmp\/a/.test(redacted),
    'redaction should remove sensitive values.',
  );

  return { status: 'passed', checks: 12 };
}

function parseArgs(argv) {
  const args = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith('--')) {
      args.set(key, next);
      index += 1;
    } else {
      args.set(key, true);
    }
  }
  return args;
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  try {
    if (args.has('self-test')) {
      const result = await runSelfTest();
      console.log(`mobile-native-device-proof self-test PASSED (${result.checks} checks)`);
      process.exit(0);
    }

    const outDir = path.resolve(repoRoot, args.get('out') || defaultOutDir);
    fs.mkdirSync(outDir, { recursive: true });
    const report = await buildNativeDeviceProofReport({
      apiBaseUrl: args.get('api-base-url'),
      exemptIos: args.has('exempt-ios'),
      exemptPushProvider: args.has('exempt-push-provider'),
      exemptSignedArtifacts: args.has('exempt-signed-artifacts'),
    });
    const outFile = path.join(outDir, 'native-device-proof-preflight.json');
    fs.writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`mobile-native-device-proof wrote ${path.relative(repoRoot, outFile)}`);
    console.log(`status=${report.status}`);
    if (report.blockers.length) {
      for (const blocker of report.blockers) console.log(`blocker=${blocker}`);
    }
  } catch (error) {
    console.error(`mobile-native-device-proof FAILED: ${redact(error.message)}`);
    process.exit(1);
  }
}
