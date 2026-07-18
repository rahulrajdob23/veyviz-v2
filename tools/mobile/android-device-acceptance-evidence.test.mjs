import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  collectAndroidDeviceEvidence,
  inspectPng,
  maskSerial,
  parseLaunchTiming,
  parseMemorySummary,
  redactText,
  scanCrashAnr,
} from './android-device-acceptance-evidence.mjs';

const SERIAL = 'RZ8RB02EZ6B';
const PACKAGE = 'ai.veyviz.mobile.v1';

function png(width = 1080, height = 2400) {
  const buffer = Buffer.alloc(24);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(buffer);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

function fixtureExecutor(calls) {
  return (_command, args, options = {}) => {
    calls.push(args);
    const command = args.join(' ');
    if (command === 'devices -l')
      return {
        status: 0,
        stdout: `List of devices attached\n${SERIAL} device product:a model:SM-E225F\n`,
        stderr: '',
      };
    if (command.endsWith('shell date +%s')) return { status: 0, stdout: '1000\n', stderr: '' };
    if (command.includes(`shell dumpsys package ${PACKAGE}`))
      return {
        status: 0,
        stdout: 'versionCode=7 minSdk=24 targetSdk=34\nversionName=1.2.3\n',
        stderr: '',
      };
    if (command.includes('resolve-activity'))
      return { status: 0, stdout: `${PACKAGE}/.MainActivity\n`, stderr: '' };
    if (command.includes('am start'))
      return {
        status: 0,
        stdout: 'Status: ok\nThisTime: 140\nTotalTime: 180\nWaitTime: 200\n',
        stderr: '',
      };
    if (command.includes('dumpsys meminfo'))
      return {
        status: 0,
        stdout: ' App Summary\n TOTAL PSS: 54321 TOTAL RSS: 87654\n',
        stderr: '',
      };
    if (command.includes('getprop ro.product.manufacturer'))
      return { status: 0, stdout: 'samsung\n', stderr: '' };
    if (command.includes('getprop ro.product.model'))
      return { status: 0, stdout: 'SM-E225F\n', stderr: '' };
    if (command.includes('getprop ro.build.version.release'))
      return { status: 0, stdout: '13\n', stderr: '' };
    if (command.includes('getprop ro.build.version.sdk'))
      return { status: 0, stdout: '33\n', stderr: '' };
    if (command.includes('getprop ro.product.cpu.abi'))
      return { status: 0, stdout: 'arm64-v8a\n', stderr: '' };
    if (command.includes('exec-out screencap -p'))
      return {
        status: 0,
        stdout: options.binary ? png() : '',
        stderr: options.binary ? Buffer.alloc(0) : '',
      };
    if (command.includes('logcat -d -v epoch'))
      return { status: 0, stdout: `1001.1 I ActivityTaskManager: START ${PACKAGE}\n`, stderr: '' };
    if (command.includes('am force-stop')) return { status: 0, stdout: '', stderr: '' };
    throw new Error(`Unexpected fixture command: ${command}`);
  };
}

test('parsers return bounded performance and memory facts', () => {
  assert.deepEqual(parseLaunchTiming('Status: ok\nThisTime: 12\nTotalTime: 34\nWaitTime: 56\n'), {
    status: 'ok',
    thisTimeMs: 12,
    totalTimeMs: 34,
    waitTimeMs: 56,
  });
  assert.deepEqual(parseMemorySummary('TOTAL PSS: 12345 TOTAL RSS: 67890'), {
    totalPssKb: 12345,
    totalRssKb: 67890,
  });
  assert.deepEqual(inspectPng(png(720, 1600)).width, 720);
});

test('redaction removes serials and sensitive URL/token material', () => {
  const text = redactText(
    `serial=${SERIAL} Bearer abc token=xyz rtsp://user:pass@camera/live https://x/y?sig=1`,
    [SERIAL],
  );
  assert.doesNotMatch(text, new RegExp(SERIAL));
  assert.doesNotMatch(text, /abc|xyz|user:pass|sig=1/u);
  assert.match(maskSerial(SERIAL), /^android-device-[a-f0-9]{12}$/u);
});

test('crash and ANR scan ignores pre-window and counts post-window signals without returning logs', () => {
  const result = scanCrashAnr(
    `999.0 E AndroidRuntime: FATAL EXCEPTION ${PACKAGE}\n1001.0 E ActivityManager: ANR in ${PACKAGE}\n1002.0 E AndroidRuntime: FATAL EXCEPTION ${PACKAGE}`,
    1000,
    PACKAGE,
  );
  assert.deepEqual(result, {
    fatalExceptionCount: 1,
    anrCount: 1,
    linesExamined: 2,
    rawLogIncluded: false,
  });
});

test('runner only executes the allowlisted lifecycle, screencap, and read-only ADB commands', async () => {
  const calls = [];
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-adb-evidence-'));
  const report = await collectAndroidDeviceEvidence({
    execute: fixtureExecutor(calls),
    adb: 'adb',
    runCount: 2,
    screenshot: true,
    outDir,
  });
  const serialized = JSON.stringify(report);

  assert.equal(report.status, 'LOCAL_EVIDENCE_COLLECTED');
  assert.equal(report.device.model, 'SM-E225F');
  assert.equal(report.app.versionName, '1.2.3');
  assert.equal(report.launchPerformance.cold.runs.length, 2);
  assert.equal(report.launchPerformance.allRunsPassed, true);
  assert.equal(report.launchPerformance.warm.medianTotalTimeMs, 180);
  assert.equal(report.memory.totalPssKb, 54321);
  assert.equal(report.screenshot.width, 1080);
  assert.equal(report.screenshot.artifact, 'external-output/screen.png');
  assert.equal(report.safety.networkStateChanged, false);
  assert.equal(
    report.operatorRequired.some((item) => item.id === 'network-offline-recovery'),
    true,
  );
  assert.doesNotMatch(serialized, new RegExp(SERIAL));
  assert.doesNotMatch(serialized, new RegExp(outDir.replaceAll('\\', '\\\\')));
  assert.equal(
    calls.some((args) =>
      /install|uninstall|pm clear|settings put|svc wifi|svc data|input tap|logcat -c/u.test(
        args.join(' '),
      ),
    ),
    false,
  );

  for (const args of calls) {
    const command = args.join(' ');
    const mutating = /am force-stop|am start|screencap/u.test(command);
    if (mutating) assert.match(command, /am force-stop|am start -W -n|exec-out screencap -p/u);
  }
});

test('ADB failures redact the selected serial', async () => {
  const execute = (_command, args) => {
    const command = args.join(' ');
    if (command === 'devices -l')
      return { status: 0, stdout: `List of devices attached\n${SERIAL} device\n`, stderr: '' };
    return { status: 1, stdout: '', stderr: `transport ${SERIAL} disconnected` };
  };
  await assert.rejects(
    () => collectAndroidDeviceEvidence({ execute, adb: 'adb' }),
    (error) => !error.message.includes(SERIAL) && error.message.includes('[REDACTED]'),
  );
});

test('runner rejects ambiguous device selection without mutating a device', async () => {
  const calls = [];
  const execute = (_command, args) => {
    calls.push(args);
    return { status: 0, stdout: `List of devices attached\na device\nb device\n`, stderr: '' };
  };
  await assert.rejects(
    () => collectAndroidDeviceEvidence({ execute, adb: 'adb' }),
    /exactly one authorized/u,
  );
  assert.equal(calls.length, 1);
});
