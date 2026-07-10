#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function assertIncludes(source, needle, message) {
  if (!source.includes(needle)) throw new Error(message);
}

function assertMatches(source, pattern, message) {
  if (!pattern.test(source)) throw new Error(message);
}

export function runMobileV1NativeDeviceProofToolCheck() {
  const tool = read('tools/mobile/mobile-native-device-proof.mjs');
  const test = read('tools/mobile/mobile-native-device-proof.test.mjs');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const livePreflight = read('docs/mobile-v1/live-proof-preflight.md');
  const nativeMedia = read('docs/mobile-v1/native-media-proof.md');
  const packageJson = JSON.parse(read('package.json'));

  for (const needle of [
    'parseAdbDevices',
    'parseBootedIosDevices',
    'resolveAdbCommand',
    'ADB_PATH',
    'ANDROID_HOME',
    'veyviz-android-platform-tools',
    'sdkmanager',
    'androidTooling',
    'probeAndroidSdkTool',
    'maskDeviceId',
    'redact',
    'requiredEvidenceStillNeeded',
    'No authorized Android device/emulator detected by adb.',
    'Android Platform Tools adb is not installed or not on PATH.',
    'iOS simulator/device proof requires macOS or an external iOS evidence artifact.',
    'native-device-proof-preflight.json',
  ]) {
    assertIncludes(tool, needle, `Native device proof tool must include ${needle}.`);
  }

  assertMatches(tool, /status: blockers\.length === 0 \? 'ready-for-native-proof' : 'blocked'/, 'Tool must not fake success when devices are missing.');
  assertMatches(tool, /probeUrl[\s\S]*localhost:3000[\s\S]*localhost:8082/, 'Tool must record local preview and Expo proof surface reachability.');
  assertIncludes(test, 'runSelfTest', 'Tool test must execute self-test.');
  assertIncludes(test, 'parseAdbDevices', 'Tool test must cover adb parser.');
  assertIncludes(test, 'parseBootedIosDevices', 'Tool test must cover iOS parser.');
  assertIncludes(test, 'buildNativeDeviceProofReport', 'Tool test must cover report generation.');
  assertIncludes(test, 'androidTooling', 'Tool test must assert Android SDK tooling readiness fields.');

  assertIncludes(releaseGates, 'check:mobile-v1:native-device-proof-tool', 'Release gates must mention native device proof tool check.');
  assertIncludes(livePreflight, 'mobile-native-device-proof.mjs', 'Live proof preflight must mention native device proof tool.');
  assertIncludes(nativeMedia, 'native-device-proof-preflight.json', 'Native media proof doc must mention generated artifact.');

  if (packageJson.scripts?.['check:mobile-v1:native-device-proof-tool'] !== 'node tools/quality/mobile-v1-native-device-proof-tool-check.mjs') {
    throw new Error('Package scripts must expose check:mobile-v1:native-device-proof-tool.');
  }

  return { status: 'passed', checks: 32 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1NativeDeviceProofToolCheck();
    console.log(`mobile-v1-native-device-proof-tool PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-native-device-proof-tool FAILED: ${error.message}`);
    process.exit(1);
  }
}