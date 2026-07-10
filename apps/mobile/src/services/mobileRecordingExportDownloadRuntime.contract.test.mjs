import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const nodeRequire = createRequire(import.meta.url);

function loadTypeScriptModule(sourcePath, cache = new Map()) {
  const resolvedPath = path.resolve(sourcePath);
  if (cache.has(resolvedPath)) {
    return cache.get(resolvedPath).exports;
  }

  const source = fs.readFileSync(resolvedPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
    fileName: resolvedPath,
  }).outputText;
  const module = { exports: {} };
  cache.set(resolvedPath, module);

  const localRequire = (specifier) => {
    if (!specifier.startsWith('.')) {
      return nodeRequire(specifier);
    }

    const candidate = path.resolve(path.dirname(resolvedPath), specifier);
    const candidatePath = fs.existsSync(candidate) ? candidate : `${candidate}.ts`;
    return loadTypeScriptModule(candidatePath, cache);
  };

  const context = vm.createContext({
    module,
    exports: module.exports,
    require: localRequire,
    console,
    Date,
    process: { env: {} },
  });
  vm.runInContext(compiled, context, { filename: resolvedPath });
  return module.exports;
}

const downloadModule = loadTypeScriptModule(
  path.join(currentDir, 'mobileRecordingExportDownloadRuntime.ts'),
);

const session = {
  accessToken: 'access-token-1',
  sessionId: 'session-1',
  deviceId: 'device-1',
  tenantId: 'tenant-a',
};

function createFileSystem(overrides = {}) {
  const calls = [];
  const fileSystem = {
    cacheDirectory: 'file:///cache',
    documentDirectory: 'file:///documents',
    makeDirectoryAsync: async (uri, options) => {
      calls.push({ kind: 'mkdir', uri, options });
    },
    downloadAsync: async (url, fileUri, options) => {
      calls.push({ kind: 'download', url, fileUri, options });
      return {
        uri: fileUri,
        status: 200,
        headers: { 'content-type': 'video/mp4' },
      };
    },
    getInfoAsync: async (uri, options) => {
      calls.push({ kind: 'info', uri, options });
      return { exists: true, size: 2048 };
    },
    deleteAsync: async (uri, options) => {
      calls.push({ kind: 'delete', uri, options });
    },
    ...overrides,
  };
  return { fileSystem, calls };
}

test('native export downloader stores bytes through /api/mobile/v1 without exposing uri or token', async () => {
  const { fileSystem, calls } = createFileSystem();
  const runtime = new downloadModule.ExpoRecordingExportDownloadRuntime({
    apiBaseUrl: 'https://app.veyviz.com/web-api',
    fileSystemLoader: async () => fileSystem,
    clock: () => new Date('2026-07-08T00:00:00.000Z'),
  });

  const result = await runtime.downloadCompletedExport({
    session,
    recordingId: 'recording-1',
    exportId: 'export-job-1',
    downloadToken: 'opaque-export-token',
  });

  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), {
    exportId: 'export-job-1',
    recordingId: 'recording-1',
    status: 'downloaded',
    fileName: 'recording-1-export-job-1.mp4',
    bytesWritten: 2048,
    generatedAt: '2026-07-08T00:00:00.000Z',
  });
  const download = calls.find((call) => call.kind === 'download');
  assert.equal(
    download.url,
    'https://app.veyviz.com/api/mobile/v1/recordings/recording-1/exports/export-job-1/download',
  );
  assert.equal(
    download.fileUri,
    'file:///cache/veyviz-mobile-export-downloads/recording-1-export-job-1.mp4',
  );
  assert.deepEqual(JSON.parse(JSON.stringify(download.options.headers)), {
    accept: 'video/mp4,application/octet-stream',
    authorization: 'Bearer access-token-1',
    'cache-control': 'no-store',
    'x-veyviz-mobile-export-download-token': 'opaque-export-token',
  });
  assert.doesNotMatch(
    JSON.stringify(result),
    /opaque-export-token|file:\/\/|\/api\/mobile\/v1|download-token|url|uri|path/i,
  );
});

test('native export Download does not invoke native Share', async () => {
  const { fileSystem, calls } = createFileSystem();
  const shareCalls = [];
  const runtime = new downloadModule.ExpoRecordingExportDownloadRuntime({
    apiBaseUrl: 'https://app.veyviz.com',
    fileSystemLoader: async () => fileSystem,
    sharingLoader: async () => ({
      isAvailableAsync: async () => true,
      shareAsync: async (uri, options) => {
        shareCalls.push({ uri, options });
      },
    }),
    clock: () => new Date('2026-07-08T00:00:00.000Z'),
  });

  const result = await runtime.downloadCompletedExport({
    session,
    recordingId: 'recording-1',
    exportId: 'export-job-1',
    downloadToken: 'opaque-export-token',
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.shareStatus, undefined);
  assert.deepEqual(shareCalls, []);
  assert.equal(calls.some((call) => call.kind === 'delete'), false);
  assert.doesNotMatch(JSON.stringify(result), /opaque-export-token|file:\/\/|uri|path/i);
});

test('native export Share securely downloads when its private file is absent', async () => {
  const { fileSystem } = createFileSystem();
  const shareCalls = [];
  const runtime = new downloadModule.ExpoRecordingExportDownloadRuntime({
    apiBaseUrl: 'https://app.veyviz.com',
    fileSystemLoader: async () => fileSystem,
    sharingLoader: async () => ({
      isAvailableAsync: async () => true,
      shareAsync: async (uri, options) => {
        shareCalls.push({ uri, options });
      },
    }),
  });

  const shared = await runtime.shareCompletedExport({
    session,
    recordingId: 'recording-1',
    exportId: 'export-job-1',
    downloadToken: 'opaque-export-token',
  });

  assert.equal(shared.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(shared.data)), {
    exportId: 'export-job-1',
    recordingId: 'recording-1',
    status: 'shared',
    fileName: 'recording-1-export-job-1.mp4',
    generatedAt: shared.data.generatedAt,
  });
  assert.equal(shareCalls.length, 1);
  assert.doesNotMatch(JSON.stringify(shared), /file:\/\/|uri|path|opaque-export-token/i);
});

test('native export downloader deletes partial files on non-success responses', async () => {
  const { fileSystem, calls } = createFileSystem({
    downloadAsync: async (url, fileUri, options) => {
      calls.push({ kind: 'download', url, fileUri, options });
      return { uri: fileUri, status: 403, headers: {} };
    },
  });
  const runtime = new downloadModule.ExpoRecordingExportDownloadRuntime({
    apiBaseUrl: 'https://app.veyviz.com',
    fileSystemLoader: async () => fileSystem,
  });

  const result = await runtime.downloadCompletedExport({
    session,
    recordingId: 'recording-1',
    exportId: 'export-job-1',
    downloadToken: 'opaque-export-token',
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_PERMISSION_DENIED');
  assert.equal(calls.some((call) => call.kind === 'delete'), true);
  assert.doesNotMatch(JSON.stringify(result), /opaque-export-token|file:\/\//i);
});

test('native export downloader rejects empty completed files as unproven downloads', async () => {
  const { fileSystem, calls } = createFileSystem({
    getInfoAsync: async (uri, options) => {
      calls.push({ kind: 'info', uri, options });
      return { exists: true, size: 0 };
    },
  });
  const runtime = new downloadModule.ExpoRecordingExportDownloadRuntime({
    apiBaseUrl: 'https://app.veyviz.com',
    fileSystemLoader: async () => fileSystem,
  });

  const result = await runtime.downloadCompletedExport({
    session,
    recordingId: 'recording-1',
    exportId: 'export-job-1',
    downloadToken: 'opaque-export-token',
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_UPSTREAM_UNAVAILABLE');
  assert.equal(calls.some((call) => call.kind === 'delete'), true);
  assert.doesNotMatch(JSON.stringify(result), /opaque-export-token|file:\/\//i);
});

test('native export downloader scrubs thrown native file errors from UI state', async () => {
  const { fileSystem } = createFileSystem({
    downloadAsync: async () => {
      throw new Error('failed file:///cache/private.mp4 token=opaque-export-token');
    },
  });
  const runtime = new downloadModule.ExpoRecordingExportDownloadRuntime({
    apiBaseUrl: 'https://app.veyviz.com',
    fileSystemLoader: async () => fileSystem,
  });

  const result = await runtime.downloadCompletedExport({
    session,
    recordingId: 'recording-1',
    exportId: 'export-job-1',
    downloadToken: 'opaque-export-token',
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.message, 'Recording export download failed.');
  assert.doesNotMatch(JSON.stringify(result), /opaque-export-token|file:\/\//i);
});

test('native export downloader clears its private export cache directory', async () => {
  const { fileSystem, calls } = createFileSystem();
  const runtime = new downloadModule.ExpoRecordingExportDownloadRuntime({
    apiBaseUrl: 'https://app.veyviz.com/api/mobile/v1',
    fileSystemLoader: async () => fileSystem,
  });

  await runtime.clearDownloadedExports();

  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    {
      kind: 'delete',
      uri: 'file:///cache/veyviz-mobile-export-downloads',
      options: { idempotent: true },
    },
    {
      kind: 'delete',
      uri: 'file:///documents/veyviz-mobile-export-downloads',
      options: { idempotent: true },
    },
  ]);
});

test('private export cleanup never requires auth and does not reject when storage is unavailable', async () => {
  const runtime = new downloadModule.ExpoRecordingExportDownloadRuntime({
    apiBaseUrl: 'https://app.veyviz.com',
    fileSystemLoader: async () => {
      throw new Error('native storage unavailable');
    },
  });

  await assert.doesNotReject(runtime.cleanupStalePrivateFiles());
});

test('native export downloader rejects missing secrets before file writes', async () => {
  const { fileSystem, calls } = createFileSystem();
  const runtime = new downloadModule.ExpoRecordingExportDownloadRuntime({
    apiBaseUrl: 'https://app.veyviz.com',
    fileSystemLoader: async () => fileSystem,
  });

  const result = await runtime.downloadCompletedExport({
    session: { ...session, accessToken: '' },
    recordingId: 'recording-1',
    exportId: 'export-job-1',
    downloadToken: 'opaque-export-token',
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_VALIDATION_FAILED');
  assert.deepEqual(calls, []);
});

test('export download URL normalizes accidental API base paths', () => {
  assert.equal(
    downloadModule.exportDownloadUrl(
      'https://app.veyviz.com/api/mobile/v1',
      'recording 1',
      'job/1',
    ),
    'https://app.veyviz.com/api/mobile/v1/recordings/recording%201/exports/job%2F1/download',
  );
});
