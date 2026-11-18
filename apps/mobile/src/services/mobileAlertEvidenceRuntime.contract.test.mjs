import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from './mobileMediaTestLoader.mjs';

const loadEvidenceRuntime = () => loadServiceModule('mobileAlertEvidenceRuntime.ts');

function harness(status = 200) {
  const calls = [],
    shared = [],
    deleted = [];
  const fileSystem = {
    cacheDirectory: 'file:///private-cache',
    makeDirectoryAsync: async () => undefined,
    downloadAsync: async (url, uri, options) => {
      calls.push({ url, uri, headers: options.headers });
      const responseStatus = Array.isArray(status)
        ? status[Math.min(calls.length - 1, status.length - 1)]
        : status;
      return { status: responseStatus, uri };
    },
    getInfoAsync: async () => ({ exists: true, size: 4096 }),
    deleteAsync: async (uri) => {
      deleted.push(uri);
    },
  };
  const { ExpoAlertEvidenceRuntime } = loadEvidenceRuntime();
  const runtime = new ExpoAlertEvidenceRuntime({
    apiBaseUrl: 'https://hub.veyviz.com',
    fileSystemLoader: async () => fileSystem,
    sharingLoader: async () => ({
      isAvailableAsync: async () => true,
      shareAsync: async (uri) => {
        shared.push(uri);
      },
    }),
    clock: () => new Date('2026-07-16T00:00:00.000Z'),
  });
  return { runtime, calls, shared, deleted };
}

const session = {
  accessToken: 'private-token',
  tenantId: 'tenant-a',
  principalId: 'principal-a',
  sessionId: 'session-a',
};

test('thumbnail work shares only an overlapping request in the same authority', async () => {
  const { runtime, calls } = harness();
  const load = (authority, revision = 'r1', signal = new AbortController().signal) =>
    runtime.loadThumbnail({ session: authority, alertId: 'alert-1' }, revision, signal);
  const first = load(session);
  const duplicate = load(session);
  const otherTenant = load({ ...session, tenantId: 'tenant-b' });
  const otherAccess = load(session, 'r2');
  const canceled = new AbortController();
  const abandoned = load(session, 'r3', canceled.signal);
  canceled.abort();
  assert.equal(first, duplicate);
  assert.notEqual(first, otherTenant);
  assert.notEqual(first, otherAccess);
  const [a, b, c, d, e] = await Promise.all([first, duplicate, otherTenant, otherAccess, abandoned]);
  assert.equal(a.data.uri, b.data.uri);
  assert.notEqual(a.data.uri, c.data.uri);
  assert.notEqual(a.data.uri, d.data.uri);
  assert.equal(e.ok, false);
  assert.equal(calls.length, 3);
  const previewUrl = 'https://hub.veyviz.com/api/mobile/v1/alerts/alert-1/preview';
  for (const call of calls) assert.equal(call.url, `${previewUrl}?variant=thumbnail`);
  await runtime.loadPreview({ session, alertId: 'alert-1' });
  assert.equal(calls.length, 4);
  assert.equal(calls[3].url, previewUrl);
});

test('visit snapshots use the fixed protected plate route for each available capture', async () => {
  const { runtime, calls } = harness();
  const entry = await runtime.loadVisitSnapshot({ session, visitId: 'visit-1', kind: 'entry' });
  const exit = await runtime.loadVisitSnapshot({ session, visitId: 'visit-1', kind: 'exit' });
  assert.equal(entry.ok, true);
  assert.equal(exit.ok, true);
  assert.equal(entry.ok && entry.data.kind, 'entry');
  assert.equal(exit.ok && exit.data.kind, 'exit');
  assert.equal(calls[0].url, 'https://hub.veyviz.com/api/mobile/v1/plates/visit-1/snapshot?kind=entry');
  assert.equal(calls[1].url, 'https://hub.veyviz.com/api/mobile/v1/plates/visit-1/snapshot?kind=exit');
  assert.equal(calls[0].headers.authorization, `Bearer ${session.accessToken}`);
  assert.equal(JSON.stringify(entry).includes(session.accessToken), false);
  assert.equal(JSON.stringify(entry).includes(calls[0].url), false);
});

test('visit snapshot denial removes partial bytes and never returns a local image', async () => {
  const { runtime, deleted } = harness(403);
  const result = await runtime.loadVisitSnapshot({ session, visitId: 'visit-1', kind: 'entry' });
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.error.code, 'MOBILE_PERMISSION_DENIED');
  assert.equal(deleted.length, 1);
});

test('visit snapshot rejects arbitrary URLs and unsupported kinds before transfer', async () => {
  const { runtime, calls } = harness();
  const badId = await runtime.loadVisitSnapshot({ session, visitId: 'https://other.example/image', kind: 'entry' });
  const badKind = await runtime.loadVisitSnapshot({ session, visitId: 'visit-1', kind: 'pass' });
  assert.equal(badId.ok, false);
  assert.equal(badKind.ok, false);
  assert.equal(calls.length, 0);
});

test('navigation away cancels an in-flight visit snapshot and clears its private file', async () => {
  const deleted = [];
  let finish;
  let notifyStarted;
  const started = new Promise((resolve) => { notifyStarted = resolve; });
  const fileSystem = {
    cacheDirectory: 'file:///private-cache',
    makeDirectoryAsync: async () => undefined,
    downloadAsync: () => new Promise((resolve) => { finish = resolve; notifyStarted(); }),
    getInfoAsync: async () => ({ exists: true, size: 4096 }),
    deleteAsync: async (uri) => { deleted.push(uri); },
  };
  const { ExpoAlertEvidenceRuntime } = loadEvidenceRuntime();
  const runtime = new ExpoAlertEvidenceRuntime({
    apiBaseUrl: 'https://hub.veyviz.com',
    fileSystemLoader: async () => fileSystem,
  });
  const pending = runtime.loadVisitSnapshot({ session, visitId: 'visit-1', kind: 'entry' });
  await started;
  await runtime.handleNavigationAway();
  finish({ status: 200, uri: 'file:///private-cache/visit-1.jpg' });
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.error.code, 'MOBILE_OPERATION_CANCELLED');
  assert.ok(deleted.length > 0);
});

test('downloads and shares alert evidence through the authenticated mobile proxy without leaking private state', async () => {
  const { runtime, calls, shared } = harness();
  const downloaded = await runtime.download({ session, alertId: 'alert-1' });
  assert.equal(downloaded.ok, true);
  assert.equal(downloaded.ok && downloaded.data.status, 'downloaded');
  assert.equal(downloaded.ok && 'uri' in downloaded.data, false);
  assert.equal(JSON.stringify(downloaded).includes(session.accessToken), false);
  assert.equal(calls[0].url, 'https://hub.veyviz.com/api/mobile/v1/alerts/alert-1/download');
  assert.equal(calls[0].headers.authorization, `Bearer ${session.accessToken}`);
  const result = await runtime.share({ session, alertId: 'alert-1' });
  assert.equal(result.ok && result.data.status, 'shared');
  assert.equal(shared.length, 1);
  assert.equal(calls.length, 2, 'share must re-authorize even when a cached file exists');
});

test('partitions same-id evidence by tenant and principal', async () => {
  const { runtime, calls, shared } = harness();
  const tenantB = {
    ...session,
    accessToken: 'tenant-b-token',
    tenantId: 'tenant-b',
    principalId: 'principal-b',
    sessionId: 'session-b',
  };

  await runtime.download({ session, alertId: 'alert-1' });
  const sharedResult = await runtime.share({ session: tenantB, alertId: 'alert-1' });

  assert.equal(sharedResult.ok, true);
  assert.equal(calls.length, 2);
  assert.match(calls[0].uri, /tenant-a\/principal-a\/alert-1-download-\d+\.mp4$/);
  assert.match(calls[1].uri, /tenant-b\/principal-b\/alert-1-download-\d+\.mp4$/);
  assert.equal(shared[0], calls[1].uri);
});

test('share re-authorizes and fails closed when permission was revoked after caching', async () => {
  const { runtime, calls, shared } = harness([200, 403]);
  const cached = await runtime.download({ session, alertId: 'alert-1' });
  assert.equal(cached.ok, true);

  const result = await runtime.share({ session, alertId: 'alert-1' });

  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.error.code, 'MOBILE_PERMISSION_DENIED');
  assert.equal(calls.length, 2);
  assert.equal(shared.length, 0);
});

test('same tenant and different principals receive separate evidence files', async () => {
  const { runtime, calls } = harness();
  await runtime.download({ session, alertId: 'alert-1' });
  await runtime.download({
    session: {
      ...session,
      accessToken: 'other',
      principalId: 'principal-b',
      sessionId: 'session-b',
    },
    alertId: 'alert-1',
  });
  assert.match(calls[0].uri, /tenant-a\/principal-a\/alert-1-download-\d+\.mp4$/);
  assert.match(calls[1].uri, /tenant-a\/principal-b\/alert-1-download-\d+\.mp4$/);
});

test('same principal and different tenants receive separate evidence files', async () => {
  const { runtime, calls } = harness();
  await runtime.download({ session, alertId: 'alert-1' });
  await runtime.download({
    session: { ...session, accessToken: 'other', tenantId: 'tenant-b', sessionId: 'session-b' },
    alertId: 'alert-1',
  });
  assert.match(calls[0].uri, /tenant-a\/principal-a\/alert-1-download-\d+\.mp4$/);
  assert.match(calls[1].uri, /tenant-b\/principal-a\/alert-1-download-\d+\.mp4$/);
});

test('permission denial fails closed and removes the partial private file', async () => {
  const { runtime, deleted } = harness(403);
  const result = await runtime.download({ session, alertId: 'alert-1' });
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.error.code, 'MOBILE_PERMISSION_DENIED');
  assert.equal(deleted.length, 1);
});

test('loads a protected preview through the preview endpoint for native rendering', async () => {
  const { runtime, calls } = harness();
  const result = await runtime.loadPreview({ session, alertId: 'alert-1' });
  assert.equal(result.ok, true);
  assert.equal(
    result.ok && result.data.uri,
    'file:///private-cache/veyviz-private-alert-evidence/tenant-a/principal-a/alert-1-preview-1.jpg',
  );
  assert.equal(calls[0].url, 'https://hub.veyviz.com/api/mobile/v1/alerts/alert-1/preview');
  assert.equal(calls[0].headers.authorization, `Bearer ${session.accessToken}`);
});

test('re-authorizes every protected preview instead of reusing past authority', async () => {
  const { runtime, calls } = harness([200, 403]);
  const first = await runtime.loadPreview({ session, alertId: 'alert-1' });
  const revoked = await runtime.loadPreview({ session, alertId: 'alert-1' });

  assert.equal(first.ok, true);
  assert.equal(revoked.ok, false);
  assert.equal(!revoked.ok && revoked.error.code, 'MOBILE_PERMISSION_DENIED');
  assert.equal(calls.length, 2);
});

test('prepares clip playback from the protected clip route independently of download and share', async () => {
  const { runtime, calls } = harness();
  const result = await runtime.prepareClipPlayback({ session, alertId: 'alert-1' });

  assert.equal(result.ok, true);
  assert.equal(result.ok && result.data.kind, 'clip');
  assert.equal(result.ok && result.data.source.uri, result.ok && result.data.uri);
  assert.equal(calls[0].url, 'https://hub.veyviz.com/api/mobile/v1/alerts/alert-1/clip');
  assert.match(calls[0].uri, /alert-1-clip-\d+\.mp4$/);
});

test('distinguishes terminal session expiry from a forbidden evidence decision', async () => {
  const expired = harness(401);
  const forbidden = harness(403);
  const expiredResult = await expired.runtime.loadPreview({ session, alertId: 'alert-1' });
  const forbiddenResult = await forbidden.runtime.loadPreview({ session, alertId: 'alert-1' });

  assert.equal(!expiredResult.ok && expiredResult.error.code, 'MOBILE_SESSION_EXPIRED');
  assert.equal(!expiredResult.ok && expiredResult.error.status, 401);
  assert.equal(!forbiddenResult.ok && forbiddenResult.error.code, 'MOBILE_PERMISSION_DENIED');
  assert.equal(!forbiddenResult.ok && forbiddenResult.error.status, 403);
});

test('reports bounded progress stages without exposing private source data', async () => {
  const { runtime } = harness();
  const stages = [];
  const result = await runtime.prepareClipPlayback({
    session,
    alertId: 'alert-1',
    onProgress: (stage) => stages.push(stage),
  });

  assert.equal(result.ok, true);
  assert.deepEqual(stages, ['authorizing', 'transferring', 'verifying', 'ready']);
  assert.equal(JSON.stringify(stages).includes(session.accessToken), false);
});

test('times out a stalled transfer and removes the late private file', async () => {
  const { ExpoAlertEvidenceRuntime } = loadEvidenceRuntime();
  const deleted = [];
  let releaseDownload;
  const fileSystem = {
    cacheDirectory: 'file:///private-cache',
    makeDirectoryAsync: async () => undefined,
    downloadAsync: async (_url, uri) =>
      new Promise((resolve) => {
        releaseDownload = () => resolve({ status: 200, uri });
      }),
    getInfoAsync: async () => ({ exists: true, size: 1024 }),
    deleteAsync: async (uri) => deleted.push(uri),
  };
  const runtime = new ExpoAlertEvidenceRuntime({
    apiBaseUrl: 'https://hub.veyviz.com',
    fileSystemLoader: async () => fileSystem,
    operationTimeoutMs: 5,
  });

  const result = await runtime.prepareClipPlayback({ session, alertId: 'alert-1' });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_OPERATION_TIMEOUT');
  assert.equal(result.error.retryable, true);
  releaseDownload();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(deleted.some((uri) => /alert-1-clip-\d+\.mp4$/.test(uri)));
});

test('clear invalidates an in-flight preview and deletes its late file', async () => {
  const { ExpoAlertEvidenceRuntime } = loadEvidenceRuntime();
  const deleted = [];
  let releaseDownload;
  let downloadStarted = false;
  const fileSystem = {
    cacheDirectory: 'file:///private-cache',
    makeDirectoryAsync: async () => undefined,
    downloadAsync: async (_url, uri) => {
      downloadStarted = true;
      return new Promise((resolve) => {
        releaseDownload = () => resolve({ status: 200, uri });
      });
    },
    getInfoAsync: async () => ({ exists: true, size: 1024 }),
    deleteAsync: async (uri) => {
      deleted.push(uri);
    },
  };
  const runtime = new ExpoAlertEvidenceRuntime({
    apiBaseUrl: 'https://hub.veyviz.com',
    fileSystemLoader: async () => fileSystem,
  });

  const pending = runtime.loadPreview({ session, alertId: 'alert-1' });
  while (!downloadStarted) await new Promise((resolve) => setTimeout(resolve, 0));
  await runtime.clear();
  releaseDownload();
  const result = await pending;

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_OPERATION_CANCELLED');
  assert.ok(deleted.some((uri) => /tenant-a\/principal-a\/alert-1-preview-\d+\.jpg$/.test(uri)));
});

test('a new operation waits for clear deletion before writing its generation', async () => {
  const { ExpoAlertEvidenceRuntime } = loadEvidenceRuntime();
  const order = [];
  let releaseClear;
  const fileSystem = {
    cacheDirectory: 'file:///private-cache',
    makeDirectoryAsync: async () => order.push('mkdir'),
    downloadAsync: async (_url, uri) => {
      order.push('download');
      return { status: 200, uri };
    },
    getInfoAsync: async () => ({ exists: true, size: 1024 }),
    deleteAsync: async () => {
      order.push('clear-start');
      await new Promise((resolve) => {
        releaseClear = () => {
          order.push('clear-end');
          resolve();
        };
      });
    },
  };
  const runtime = new ExpoAlertEvidenceRuntime({
    apiBaseUrl: 'https://hub.veyviz.com',
    fileSystemLoader: async () => fileSystem,
  });
  const clearing = runtime.clear();
  while (!releaseClear) await new Promise((resolve) => setTimeout(resolve, 0));
  const pending = runtime.download({ session, alertId: 'alert-new' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(order, ['clear-start']);
  releaseClear();
  await clearing;
  const result = await pending;
  assert.equal(result.ok, true);
  assert.deepEqual(order, ['clear-start', 'clear-end', 'mkdir', 'download']);
});

test('rejects insecure API roots and invalid alert identifiers before downloading', async () => {
  const { ExpoAlertEvidenceRuntime } = loadEvidenceRuntime();
  let touched = false;
  const runtime = new ExpoAlertEvidenceRuntime({
    apiBaseUrl: 'http://hub.veyviz.com',
    fileSystemLoader: async () => ({
      cacheDirectory: 'file:///cache',
      makeDirectoryAsync: async () => {
        touched = true;
      },
    }),
  });
  const result = await runtime.download({ session, alertId: '../alert' });
  assert.equal(result.ok, false);
  assert.equal(touched, false);
});
