import { expect, test, type Page } from '@playwright/test';
import type { ForensicsSearchStatus } from '@veyviz/shared';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';
import {
  createAccessSummary,
  forensicsAccessSummary,
  installForensicsBrowserStubs,
  mockForensicsApis,
} from '@/tests/e2e/helpers/forensics-fixtures';

test.use({ serviceWorkers: 'block' });

async function sendSearchNotice(page: Page, id: string) {
  await expect.poll(() => page.evaluate(() =>
    (WebSocket as typeof WebSocket & { sockets: WebSocket[] }).sockets.some((socket) => socket.readyState === 1 && socket.onmessage !== null),
  )).toBe(true);
  await page.evaluate((searchId) => {
    for (const socket of (WebSocket as typeof WebSocket & { sockets: WebSocket[] }).sockets) {
      if (socket.readyState === 1)
        socket.onmessage?.call(socket, new MessageEvent('message', {
          data: JSON.stringify({ kind: 'forensics.search', search: { id: searchId } }),
        }));
    }
  }, id);
}

function buildSearchStatus(
  status: ForensicsSearchStatus['status'],
  overrides?: Partial<ForensicsSearchStatus>,
): ForensicsSearchStatus {
  return {
    id: 'search-20260418-0001',
    status,
    submittedAt: '2026-04-18T02:20:00.000Z',
    createdAt: '2026-04-18T02:20:00.000Z',
    updatedAt: '2026-04-18T02:20:12.000Z',
    requestId: 'req-20260418-0001',
    source: {
      type: 'approvedUrl',
      url: 'https://evidence.example.test/cases/enterprise-44',
      label: 'Approved enterprise case feed',
      cameraId: 'cam-entrance',
      siteId: 'site-hq',
    },
    requestedBy: {
      sub: 'user-nina',
      email: 'nina.analyst@veyviz.test',
      principalType: 'user',
      sid: 'sid-20260418',
      jti: 'jti-20260418',
    },
    people: [
      {
        personId: 'person-1',
        personName: 'Ava Sentinel',
        riskLevel: 'high',
        similarityThreshold: 0.87,
        faceUrl: 'https://cdn.example.test/forensics/ava-face-1.jpg',
        faceLabel: 'Primary face',
        faceReferences: [
          {
            attachmentId: 'ava-face-1',
            faceUrl: 'https://cdn.example.test/forensics/ava-face-1.jpg',
            faceLabel: 'Primary face',
            uploadedAt: '2026-04-17T08:05:00.000Z',
          },
          {
            attachmentId: 'ava-face-2',
            faceUrl: 'https://cdn.example.test/forensics/ava-face-2.jpg',
            faceLabel: 'Side profile',
            uploadedAt: '2026-04-17T08:06:00.000Z',
          },
        ],
      },
      {
        personId: 'person-2',
        personName: 'Noah Ledger',
        riskLevel: 'medium',
        similarityThreshold: 0.81,
        faceUrl: 'https://cdn.example.test/forensics/noah-face-1.jpg',
        faceLabel: 'Reference face',
        faceReferences: [
          {
            attachmentId: 'noah-face-1',
            faceUrl: 'https://cdn.example.test/forensics/noah-face-1.jpg',
            faceLabel: 'Reference face',
            uploadedAt: '2026-04-17T09:05:00.000Z',
          },
        ],
      },
    ],
    taskCounts: {
      total: 2,
      queued: status === 'queued' ? 2 : 0,
      running: status === 'running' ? 1 : 0,
      done: status === 'done' ? 1 : 0,
      error: 0,
      completed: status === 'done' ? 1 : 0,
    },
    partialFailure: false,
    completedAt: status === 'done' ? '2026-04-18T02:20:12.000Z' : undefined,
    evidenceRefs: [
      {
        kind: 'face',
        url: 'https://cdn.example.test/forensics/ava-face-1.jpg',
        label: 'Primary face',
        personId: 'person-1',
        source: 'watchlist',
        attachmentId: 'ava-face-1',
      },
    ],
    items: [],
    errors: [],
    tasks: [
      {
        taskId: 'task-person-1',
        personId: 'person-1',
        personName: 'Ava Sentinel',
        status,
        submittedAt: '2026-04-18T02:20:01.000Z',
        updatedAt: '2026-04-18T02:20:08.000Z',
        completedAt: status === 'done' ? '2026-04-18T02:20:11.000Z' : undefined,
        processorJobId: 'job-person-1',
        results:
          status === 'done'
            ? [
                {
                  id: 'result-1',
                  taskId: 'task-person-1',
                  personId: 'person-1',
                  personName: 'Ava Sentinel',
                  confidence: 0.94,
                  capturedAt: '2026-04-18T02:18:00.000Z',
                  cameraId: 'cam-entrance',
                  cameraName: 'Entrance Camera',
                  zoneId: 'zone-entrance',
                  siteId: 'site-hq',
                  frameUrl: 'https://cdn.example.test/forensics/frame-1.jpg',
                  snippetUrl: 'https://cdn.example.test/forensics/snippet-1.mp4',
                  recordingUrl: 'https://cdn.example.test/forensics/recording-1.mp4',
                  description: 'Primary match preserved with evidence links.',
                  evidenceRefs: [
                    {
                      kind: 'frame',
                      url: 'https://cdn.example.test/forensics/frame-1.jpg',
                      personId: 'person-1',
                      taskId: 'task-person-1',
                      capturedAt: '2026-04-18T02:18:00.000Z',
                      cameraId: 'cam-entrance',
                      source: 'processor',
                    },
                    {
                      kind: 'recording',
                      url: 'https://cdn.example.test/forensics/recording-1.mp4',
                      personId: 'person-1',
                      taskId: 'task-person-1',
                      source: 'processor',
                    },
                  ],
                },
              ]
            : [],
      },
      {
        taskId: 'task-person-2',
        personId: 'person-2',
        personName: 'Noah Ledger',
        status: status === 'done' ? 'error' : status,
        submittedAt: '2026-04-18T02:20:01.000Z',
        updatedAt: '2026-04-18T02:20:09.000Z',
        completedAt: status === 'done' ? '2026-04-18T02:20:10.000Z' : undefined,
        processorJobId: 'job-person-2',
        error:
          status === 'done'
            ? 'Processor callback arrived without a usable result payload.'
            : undefined,
        results: [],
      },
    ],
    ...overrides,
  };
}

function completeSearch(items: ForensicsSearchStatus['items'] = []): ForensicsSearchStatus {
  const queuedTasks = buildSearchStatus('queued').tasks ?? [];
  const completedAt = '2026-04-18T02:20:12.000Z';
  return buildSearchStatus('done', {
    partialFailure: false,
    completedAt,
    taskCounts: {
      total: queuedTasks.length,
      queued: 0,
      running: 0,
      done: queuedTasks.length,
      error: 0,
      completed: queuedTasks.length,
    },
    items,
    errors: [],
    tasks: queuedTasks.map((task) => ({
      ...task,
      status: 'done',
      updatedAt: completedAt,
      completedAt,
      error: undefined,
      results: items.filter((item) => item.taskId === task.taskId),
    })),
  });
}

test.describe('Forensics workspace', () => {
  for (const deniedStatus of [403, 404]) {
    test(`refetches a result-free notice and clears ${deniedStatus} evidence despite an older successful read (UI fixture)`, async ({ page }) => {
      await installForensicsBrowserStubs(page);
      await mockForensicsApis(page);
      await seedLocalSession(page.context(), 'admin');
      const status = buildSearchStatus('done');
      let reads = 0;
      let releaseOldRead!: () => void;
      let finishOldRead!: () => void;
      const oldReadFinished = new Promise<void>((resolve) => { finishOldRead = resolve; });
      const oldReadGate = new Promise<void>((resolve) => { releaseOldRead = resolve; });
      await page.route('**/web-api/forensics/searches/*', async (route) => {
        reads += 1;
        if (reads === 2) {
          await oldReadGate;
          await route.fulfill({ json: { data: status } });
          finishOldRead();
        } else if (reads >= 3) {
          await route.fulfill({ status: deniedStatus, json: { message: 'Forensics search not found' } });
        } else {
          await route.fulfill({ json: { data: status } });
        }
      });
      await page.goto(`/en/forensics?searchId=${status.id}`);
      await expect(page.getByTestId('forensics-result-preview-result-1')).toBeVisible();
      await sendSearchNotice(page, status.id);
      await expect.poll(() => reads).toBe(2);
      await sendSearchNotice(page, status.id);
      await expect(page.getByTestId('forensics-result-preview-result-1')).toHaveCount(0);
      await expect(page.getByText('This search is unavailable or you no longer have permission to view it.')).toBeVisible();
      const oldResponse = page.waitForResponse((response) => response.url().endsWith(`/forensics/searches/${status.id}`) && response.status() === 200);
      releaseOldRead();
      await oldReadFinished;
      await (await oldResponse).finished();
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await expect(page.getByTestId('forensics-result-preview-result-1')).toHaveCount(0);
      expect(reads).toBe(3);
    });
  }

  test('does not restore a previous job from a late notice read after starting another job (UI fixture)', async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, { accessSummary: createAccessSummary([...forensicsAccessSummary.permissions, 'topology.sites.read']) });
    await seedLocalSession(page.context(), 'admin');
    const previous = buildSearchStatus('done');
    previous.source.siteId = 'site-1';
    previous.tasks![0].results![0].siteId = 'site-1';
    previous.items = previous.tasks![0].results!;
    const next = completeSearch([{ id: 'next-result', personId: 'person-1', personName: 'Next result', cameraId: 'cam-entrance', siteId: 'site-1' }]);
    next.source.siteId = 'site-1';
    next.id = 'search-next';
    let reads = 0;
    let releaseOldRead!: () => void;
    let finishOldRead!: () => void;
    const oldReadFinished = new Promise<void>((resolve) => { finishOldRead = resolve; });
    const oldReadGate = new Promise<void>((resolve) => { releaseOldRead = resolve; });
    await page.route('**/web-api/forensics/searches/*', async (route) => {
      const read = ++reads;
      if (read === 2) await oldReadGate;
      await route.fulfill({ json: { data: previous } });
      if (read === 2) finishOldRead();
    });
    await page.route('**/web-api/forensics/searches', (route) => route.fulfill({ json: { data: next } }));
    await page.goto(`/en/forensics?siteId=site-1&searchId=${previous.id}&approvedUrl=https%3A%2F%2Fevidence.example.test%2Fcases%2Fnext&cameraId=cam-entrance`);
    await expect(page.getByTestId('forensics-result-preview-result-1')).toBeVisible();
    await sendSearchNotice(page, previous.id);
    await expect.poll(() => reads).toBe(2);
    await page.getByTestId('forensics-run-backward-search').click();
    await expect(page.getByTestId('forensics-result-preview-next-result')).toBeVisible();
    const oldResponse = page.waitForResponse((response) => response.url().endsWith(`/forensics/searches/${previous.id}`));
    releaseOldRead();
    await oldReadFinished;
    await (await oldResponse).finished();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(page.getByTestId('forensics-result-preview-next-result')).toBeVisible();
    await expect(page.getByTestId('forensics-result-preview-result-1')).toHaveCount(0);
    await sendSearchNotice(page, previous.id);
    expect(reads).toBe(2);
  });

  test('clears evidence on an older current-job 403 even while a newer read later fails with 500 (UI fixture)', async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page);
    await seedLocalSession(page.context(), 'admin');
    const status = buildSearchStatus('done');
    const releases = new Map<number, () => void>();
    let reads = 0;
    await page.route('**/web-api/forensics/searches/*', async (route) => {
      const read = ++reads;
      if (read === 1) {
        await route.fulfill({ json: { data: status } });
        return;
      }
      await new Promise<void>((resolve) => { releases.set(read, resolve); });
      await route.fulfill({ status: read === 2 ? 403 : 500, json: { message: 'Read refused or unavailable' } });
    });
    await page.goto(`/en/forensics?searchId=${status.id}`);
    await expect(page.getByTestId('forensics-result-preview-result-1')).toBeVisible();
    await sendSearchNotice(page, status.id);
    await expect.poll(() => reads).toBe(2);
    await sendSearchNotice(page, status.id);
    await expect.poll(() => reads).toBe(3);
    releases.get(2)!();
    await expect(page.getByTestId('forensics-result-preview-result-1')).toHaveCount(0);
    await expect(page.getByText('This search is unavailable or you no longer have permission to view it.')).toBeVisible();
    const newerResponse = page.waitForResponse((response) => response.url().endsWith(`/forensics/searches/${status.id}`) && response.status() === 500);
    releases.get(3)!();
    await (await newerResponse).finished();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(page.getByTestId('forensics-result-preview-result-1')).toHaveCount(0);
    await expect(page.getByText('This search is unavailable or you no longer have permission to view it.')).toBeVisible();
  });

  test('applies slow polls despite later pending polls and keeps the latest applied response (UI fixture)', async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page);
    await seedLocalSession(page.context(), 'admin');
    await page.clock.install();
    const initial = buildSearchStatus('running');
    const slow = { ...initial, items: [{ id: 'slow-result', personId: 'person-1', personName: 'Slow result', cameraId: 'cam-entrance' }] };
    const latest = { ...initial, items: [{ id: 'latest-result', personId: 'person-1', personName: 'Latest result', cameraId: 'cam-entrance' }] };
    const releases = new Map<number, () => void>();
    let reads = 0;
    await page.route('**/web-api/forensics/searches/*', async (route) => {
      const read = ++reads;
      if (read > 1 && read <= 4) await new Promise<void>((resolve) => { releases.set(read, resolve); });
      await route.fulfill({ json: { data: read === 1 ? initial : read >= 4 ? latest : slow } });
    });
    await page.goto(`/en/forensics?searchId=${initial.id}`);
    await expect.poll(() => reads).toBe(2);
    await page.clock.fastForward(10_001);
    await expect.poll(() => reads).toBe(3);
    releases.get(2)!();
    await expect(page.getByTestId('forensics-result-preview-slow-result')).toBeVisible();
    await page.clock.fastForward(10_001);
    await expect.poll(() => reads).toBe(4);
    releases.get(4)!();
    await expect(page.getByTestId('forensics-result-preview-latest-result')).toBeVisible();
    const olderResponse = page.waitForResponse((response) => response.url().endsWith(`/forensics/searches/${initial.id}`));
    releases.get(3)!();
    await (await olderResponse).finished();
    await page.clock.runFor(50);
    await expect(page.getByTestId('forensics-result-preview-latest-result')).toBeVisible();
    await expect(page.getByTestId('forensics-result-preview-slow-result')).toHaveCount(0);
  });

  test('ignores an old-site notice read after the global site switches (UI fixture)', async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, { accessSummary: createAccessSummary([...forensicsAccessSummary.permissions, 'topology.sites.read']) });
    await seedLocalSession(page.context(), 'admin');
    const status = buildSearchStatus('done');
    status.source.siteId = 'site-1';
    status.tasks![0].results![0].siteId = 'site-1';
    status.items = status.tasks![0].results!;
    let reads = 0;
    let releaseOldRead!: () => void;
    const gate = new Promise<void>((resolve) => { releaseOldRead = resolve; });
    await page.route('**/web-api/forensics/searches/*', async (route) => {
      const read = ++reads;
      if (read === 2) await gate;
      await route.fulfill({ json: { data: status } });
    });
    await page.goto(`/en/forensics?siteId=site-1&searchId=${status.id}`);
    await expect(page.getByTestId('forensics-result-preview-result-1')).toBeVisible();
    await sendSearchNotice(page, status.id);
    await expect.poll(() => reads).toBe(2);
    await page.getByRole('combobox', { name: 'HQ', exact: true }).click();
    await page.getByRole('option', { name: 'Annex', exact: true }).click();
    await expect(page).toHaveURL(/siteId=site-2/);
    await expect(page.getByTestId('forensics-result-preview-result-1')).toHaveCount(0);
    const oldResponse = page.waitForResponse((response) => response.url().endsWith(`/forensics/searches/${status.id}`));
    releaseOldRead();
    await (await oldResponse).finished();
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(page.getByTestId('forensics-result-preview-result-1')).toHaveCount(0);
  });

  test('does not switch to another search when a cancel reply has a different ID (UI fixture)', async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page);
    await seedLocalSession(page.context(), 'admin');
    const current = buildSearchStatus('running');
    const unrelated = buildSearchStatus('done', { id: 'unrelated-search' });
    let unrelatedReads = 0;
    await page.route('**/web-api/forensics/searches/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (route.request().method() === 'POST') return route.fulfill({ json: { data: unrelated } });
      if (path.endsWith('/unrelated-search')) unrelatedReads += 1;
      return route.fulfill({ json: { data: current } });
    });
    await page.goto(`/en/forensics?searchId=${current.id}`);
    await page.getByTestId('forensics-cancel-search').click();
    await expect(page.getByTestId('forensics-job-actions').getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`searchId=${current.id}`));
    await expect(page.getByTestId('forensics-cancel-search')).toBeVisible();
    expect(unrelatedReads).toBe(0);
  });

  test('does not link or poll a started search whose reply lacks a source (UI fixture)', async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page);
    await seedLocalSession(page.context(), 'admin');
    const missingSource: Partial<ForensicsSearchStatus> = { ...completeSearch() };
    delete missingSource.source;
    missingSource.id = 'missing-source-search';
    let reads = 0;
    await page.route('**/web-api/forensics/searches/*', route => { reads += 1; return route.fulfill({ status: 500 }); });
    await page.route('**/web-api/forensics/searches', route => route.fulfill({ json: { data: missingSource } }));
    await page.goto('/en/forensics?approvedUrl=https%3A%2F%2Fevidence.example.test%2Fcases%2Fnext&cameraId=cam-entrance');
    await page.getByTestId('forensics-run-backward-search').click();
    await expect(page.getByText('This search is unavailable or you no longer have permission to view it.')).toBeVisible();
    expect(new URL(page.url()).searchParams.get('searchId')).toBeNull();
    await expect(page.getByTestId('forensics-job-actions')).toHaveCount(0);
    expect(reads).toBe(0);
  });

  test('does not link a newly started search returned for another site (UI fixture)', async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, { accessSummary: createAccessSummary([...forensicsAccessSummary.permissions, 'topology.sites.read']) });
    await seedLocalSession(page.context(), 'admin');
    const wrongSite = completeSearch([{ id: 'foreign-result', personId: 'person-1', personName: 'Foreign result', cameraId: 'cam-entrance' }]);
    wrongSite.id = 'other-site-search';
    wrongSite.source.siteId = 'site-2';
    await page.route('**/web-api/forensics/searches', route => route.fulfill({ json: { data: wrongSite } }));
    await page.goto('/en/forensics?siteId=site-1&approvedUrl=https%3A%2F%2Fevidence.example.test%2Fcases%2Fnext&cameraId=cam-entrance');
    await page.getByTestId('forensics-run-backward-search').click();
    await expect(page.getByText('This search is unavailable or you no longer have permission to view it.')).toBeVisible();
    await expect(page.getByTestId('forensics-result-preview-foreign-result')).toHaveCount(0);
    expect(new URL(page.url()).searchParams.get('searchId')).toBeNull();
  });

  test('does not link a retry that is not a successor of the current search (UI fixture)', async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page);
    await seedLocalSession(page.context(), 'admin');
    const current = buildSearchStatus('error', { canRetry: true,
      source: { type: 'recording', recordingId: 'recording-1', cameraId: 'cam-entrance', siteId: 'site-hq' } });
    const retry = { ...current, id: 'unrelated-retry', status: 'queued' as const, predecessorSearchId: 'another-search' };
    await page.route('**/web-api/forensics/searches/**', route => route.fulfill({ json: { data: route.request().method() === 'POST' ? retry : current } }));
    await page.goto(`/en/forensics?searchId=${current.id}`);
    await page.getByTestId('forensics-retry-search').click();
    await expect(page.getByTestId('forensics-job-actions').getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`searchId=${current.id}`));
  });

  test('does not link a retry returned for another site (UI fixture)', async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, { accessSummary: createAccessSummary([...forensicsAccessSummary.permissions, 'topology.sites.read']) });
    await seedLocalSession(page.context(), 'admin');
    const current = buildSearchStatus('error', { canRetry: true,
      source: { type: 'recording', recordingId: 'recording-1', cameraId: 'cam-entrance', siteId: 'site-1' } });
    const retry = { ...current, id: 'other-site-retry', status: 'queued' as const,
      predecessorSearchId: current.id, source: { ...current.source, siteId: 'site-2' } };
    await page.route('**/web-api/forensics/searches/**', route => route.fulfill({ json: { data: route.request().method() === 'POST' ? retry : current } }));
    await page.goto(`/en/forensics?siteId=site-1&searchId=${current.id}`);
    await page.getByTestId('forensics-retry-search').click();
    await expect(page.getByTestId('forensics-job-actions').getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`searchId=${current.id}`));
  });

  test('recovers a cancelled job after a lost response and cold reload (UI fixture)', async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page);
    await seedLocalSession(page.context(), 'admin');
    let status = buildSearchStatus('running');
    await page.route('**/web-api/forensics/searches/**', async route => {
      if (route.request().method() === 'POST') {
        expect(new URL(route.request().url()).pathname).toBe(`/web-api/forensics/searches/${status.id}/cancel`);
        expect(route.request().postDataJSON()).toEqual({});
        status = { ...status, status: 'error', cancellation: { code: 'user_cancelled', cancelledAt: '2026-04-18T02:30:00.000Z', cancelledBy: 'user-nina', cancelledTaskCount: 2 } };
        await route.abort('failed');
      } else {
        await route.fulfill({ json: { data: status } });
      }
    });
    await page.goto(`/en/forensics?searchId=${status.id}`);
    await page.getByTestId('forensics-cancel-search').click();
    await expect(page.getByTestId('forensics-job-actions')).toContainText('Search cancelled');
    await expect(page.getByTestId('forensics-cancel-search')).toHaveCount(0);
    await expect(page.getByTestId('forensics-job-actions').getByRole('alert')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('forensics-job-actions')).toContainText('Search cancelled');
  });

  for (const canRetry of [undefined, false]) {
    test(`hides retry without an affirmative owner capability (${canRetry}) (UI fixture)`, async ({ page }) => {
      await installForensicsBrowserStubs(page);
      await mockForensicsApis(page);
      await seedLocalSession(page.context(), 'admin');
      const status = buildSearchStatus('error', { canRetry,
        source: { type: 'recording', recordingId: 'recording-1', cameraId: 'cam-entrance', siteId: 'site-hq' } });
      await page.route('**/web-api/forensics/searches/**', (route) => route.fulfill({ json: { data: status } }));
      await page.goto(`/en/forensics?searchId=${status.id}`);
      await expect(page.getByTestId('forensics-job-actions')).toBeVisible();
      await expect(page.getByTestId('forensics-retry-search')).toHaveCount(0);
    });
  }

  test('keeps an uncertain retry key through reload and links its previous attempt (UI fixture)', async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page);
    await seedLocalSession(page.context(), 'admin');
    const previous = buildSearchStatus('error', { canRetry: true, source: { type: 'recording', recordingId: 'recording-1', cameraId: 'cam-entrance', siteId: 'site-hq' } });
    const next = { ...previous, id: 'search-20260418-0002', status: 'queued' as const, predecessorSearchId: previous.id };
    const keys: string[] = [];
    await page.route('**/web-api/forensics/searches/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (route.request().method() === 'POST') {
        expect(pathname).toBe(`/web-api/forensics/searches/${previous.id}/retry`);
        const body = route.request().postDataJSON();
        expect(Object.keys(body)).toEqual(['retryKey']);
        keys.push(body.retryKey);
        if (keys.length === 1) await route.abort('failed');
        else await route.fulfill({ json: { data: next } });
      } else await route.fulfill({ json: { data: pathname.endsWith(next.id) ? next : previous } });
    });
    await page.goto(`/en/forensics?searchId=${previous.id}`);
    await page.getByTestId('forensics-retry-search').click();
    await expect(page.getByTestId('forensics-job-actions').getByRole('alert')).toContainText('could not be confirmed');
    await page.reload();
    await page.getByTestId('forensics-retry-search').click();
    await expect(page).toHaveURL(new RegExp(`searchId=${next.id}`));
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    await expect(page.getByTestId('forensics-previous-search')).toHaveAttribute('href', new RegExp(`searchId=${previous.id}`));
    await page.getByTestId('forensics-previous-search').click();
    await expect(page.getByTestId('forensics-retry-search')).toBeVisible();
  });

  test('lets investigators choose an approved URL source in the UI and submit a durable search request', async ({
    page,
  }) => {
    const startedRequests: Array<{
      personIds: string[];
      sourceType: string;
      sourceUrl?: string;
      sourceLabel?: string;
      cameraId?: string;
      zoneId?: string;
      siteId?: string;
    }> = [];

    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, {
      accessSummary: createAccessSummary([...forensicsAccessSummary.permissions, 'topology.sites.read', 'topology.zones.read']),
      searchResponse: buildSearchStatus('queued', {
        source: {
          type: 'approvedUrl',
          url: 'https://vault.example.test/cases/forensics-88',
          label: 'Case vault export',
          cameraId: 'cam-lobby',
          zoneId: 'zone-2',
          siteId: 'site-1',
        },
      }),
      onStartSearch: (body) => {
        startedRequests.push({
          personIds: body.personIds,
          sourceType: body.source.type,
          sourceUrl: body.source.type === 'approvedUrl' ? body.source.url : undefined,
          sourceLabel: body.source.type === 'approvedUrl' ? body.source.label : undefined,
          cameraId: body.source.cameraId, zoneId: body.source.zoneId, siteId: body.source.siteId,
        });
      },
    });
    await page.route('**/web-api/zones*', route => route.fulfill({ json: { data: [{ id: 'zone-2', name: 'Lobby zone' }] } }));
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/forensics', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('Select from watchlist')).toBeVisible();
    await expect(page.getByText('+ Add People', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Polling fallback', { exact: true })).toHaveCount(0);
    await expect(page.getByText('processor callbacks', { exact: false })).toHaveCount(0);

    await page.getByRole('combobox', { name: 'All sites', exact: true }).click();
    await page.getByRole('option', { name: 'HQ', exact: true }).click();
    await page.getByTestId('forensics-source-approvedUrl').click();
    await page
      .getByLabel('Approved HTTPS URL')
      .fill('https://vault.example.test/cases/forensics-88');
    await page.getByLabel('Source label').fill('Case vault export');
    await page.getByTestId('forensics-person-select-person-2').check();

    await expect(page.getByTestId('forensics-run-backward-search')).toBeDisabled();

    await page.getByRole('combobox', { name: 'Camera', exact: true }).click();
    await page.getByRole('option', { name: /Lobby Camera/ }).click();
    await page.getByRole('combobox', { name: 'Inventory zone (optional)', exact: true }).click();
    await page.getByRole('option', { name: /Lobby zone/ }).click();

    await expect(page.getByTestId('forensics-run-backward-search')).toBeEnabled();

    await page.getByTestId('forensics-run-backward-search').click();

    await expect(page.getByTestId('forensics-search-status-badge')).toHaveText('Searching');
    expect(startedRequests).toEqual([
      {
        personIds: ['person-1', 'person-2'],
        sourceType: 'approvedUrl',
        sourceUrl: 'https://vault.example.test/cases/forensics-88',
        sourceLabel: 'Case vault export',
        cameraId: 'cam-lobby', zoneId: 'zone-2', siteId: 'site-1',
      },
    ]);
  });

  test('commits keyboard-selected source context and submits the exact durable search request', async ({
    page,
  }) => {
    const startedRequests: Array<{
      personIds: string[];
      sourceType: string;
      sourceUrl?: string;
      sourceLabel?: string;
      cameraId?: string;
      zoneId?: string;
      siteId?: string;
    }> = [];

    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, {
      accessSummary: createAccessSummary([...forensicsAccessSummary.permissions, 'topology.sites.read', 'topology.zones.read']),
      searchResponse: buildSearchStatus('queued', {
        source: {
          type: 'approvedUrl',
          url: 'https://vault.example.test/cases/forensics-88',
          label: 'Case vault export',
          cameraId: 'cam-lobby',
          zoneId: 'zone-2',
          siteId: 'site-1',
        },
      }),
      onStartSearch: (body) => {
        startedRequests.push({
          personIds: body.personIds,
          sourceType: body.source.type,
          sourceUrl: body.source.type === 'approvedUrl' ? body.source.url : undefined,
          sourceLabel: body.source.type === 'approvedUrl' ? body.source.label : undefined,
          cameraId: body.source.cameraId, zoneId: body.source.zoneId, siteId: body.source.siteId,
        });
      },
    });
    await page.route('**/web-api/zones*', route => route.fulfill({ json: { data: [{ id: 'zone-2', name: 'Lobby zone' }] } }));
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/forensics', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('Select from watchlist')).toBeVisible();
    await expect(page.getByText('+ Add People', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Polling fallback', { exact: true })).toHaveCount(0);
    await expect(page.getByText('processor callbacks', { exact: false })).toHaveCount(0);

    await page.getByRole('combobox', { name: 'All sites', exact: true }).click();
    await page.getByRole('option', { name: 'HQ', exact: true }).click();
    await page.getByTestId('forensics-source-approvedUrl').click();
    await page
      .getByLabel('Approved HTTPS URL')
      .fill('https://vault.example.test/cases/forensics-88');
    await page.getByLabel('Source label').fill('Case vault export');
    await page.getByTestId('forensics-person-select-person-2').check();

    await expect(page.getByTestId('forensics-run-backward-search')).toBeDisabled();

    const camera = page.getByRole('combobox', { name: 'Camera', exact: true });
    await camera.click();
    await page.keyboard.press('End');
    await expect(page.getByRole('option', { name: /Lobby Camera/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(camera).toHaveAttribute('aria-expanded', 'false');
    await expect(camera).toContainText('Lobby Camera');
    await expect(page.getByRole('button', { name: 'Clear Camera', exact: true })).toBeVisible();
    await expect(page.getByLabel('Approved HTTPS URL')).toHaveValue('https://vault.example.test/cases/forensics-88');
    await expect(page.getByLabel('Source label')).toHaveValue('Case vault export');
    await expect(page.getByRole('banner').getByText('HQ', { exact: true })).toBeVisible();
    const zone = page.getByRole('combobox', { name: 'Inventory zone (optional)', exact: true });
    await zone.click();
    await page.keyboard.press('Home');
    await expect(page.getByRole('option', { name: /Lobby zone/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(zone).toHaveAttribute('aria-expanded', 'false');
    await expect(zone).toContainText('Lobby zone');
    await expect(camera).toContainText('Lobby Camera');
    await expect(page.getByLabel('Approved HTTPS URL')).toHaveValue('https://vault.example.test/cases/forensics-88');

    await expect(page.getByTestId('forensics-run-backward-search')).toBeEnabled();

    await page.getByTestId('forensics-run-backward-search').click();

    await expect(page.getByTestId('forensics-search-status-badge')).toHaveText('Searching');
    expect(startedRequests).toEqual([
      {
        personIds: ['person-1', 'person-2'],
        sourceType: 'approvedUrl',
        sourceUrl: 'https://vault.example.test/cases/forensics-88',
        sourceLabel: 'Case vault export',
        cameraId: 'cam-lobby', zoneId: 'zone-2', siteId: 'site-1',
      },
    ]);
  });

  test('shows processor-disabled copy when the external AI processor is not configured', async ({
    page,
  }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, {
      startSearchFailure: {
        status: 503,
        body: {
          statusCode: 503,
          code: 'FORENSICS_PROCESSOR_NOT_CONFIGURED',
          message: 'Processor not configured: external AI processor is disabled for this tenant.',
          processor: {
            enabled: false,
            configured: false,
            status: 'processor_disabled',
            submitted: false,
            callbackStatus: 'not_configured',
            provenance: 'external_ai_processor',
          },
        },
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/forensics', { waitUntil: 'domcontentloaded' });

    await page.getByTestId('forensics-source-approvedUrl').click();
    await page
      .getByLabel('Approved HTTPS URL')
      .fill('https://vault.example.test/cases/forensics-disabled');
    await page.getByLabel('Camera ID').fill('cam-lobby');
    await page.getByTestId('forensics-run-backward-search').click();

    await expect(page.getByTestId('forensics-search-status-badge')).toHaveText(
      'Processor disabled',
    );
    await expect(page.getByTestId('forensics-search-setup')).toContainText(
      'Processor not configured',
    );
    await expect(page.getByTestId('forensics-search-setup')).toContainText(
      'No external processor job was submitted.',
    );
  });

  test('preserves recording deep link context while omitting time range from the search payload', async ({
    page,
  }) => {
    const startedRequests: ForensicsSearchStatus['source'][] = [];

    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, {
      searchResponse: buildSearchStatus('queued', {
        source: {
          type: 'recording',
          recordingId: 'seg-1',
          cameraId: 'cam-1',
          zoneId: 'zone-1',
          siteId: 'site-1',
        },
      }),
      onStartSearch: (body) => {
        startedRequests.push(body.source);
        expect(JSON.stringify(body)).not.toContain('timeFrom');
        expect(JSON.stringify(body)).not.toContain('timeTo');
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto(
      '/en/forensics?recordingId=seg-1&cameraId=cam-1&siteId=site-1&zoneId=zone-1&timeFrom=2026-04-09T08:00:00.000Z&timeTo=2026-04-09T09:00:00.000Z',
      { waitUntil: 'domcontentloaded' },
    );

    await expect(page.getByTestId('forensics-source-recording')).toHaveAttribute(
      'data-state',
      'active',
    );
    await expect(page.getByTestId('forensics-recording-context')).toContainText('From:');
    await expect(page.getByTestId('forensics-recording-context')).toContainText('To:');

    await page.getByTestId('forensics-run-backward-search').click();

    expect(startedRequests).toEqual([
      {
        type: 'recording',
        recordingId: 'seg-1',
        cameraId: 'cam-1',
        zoneId: 'zone-1',
        siteId: 'site-1',
      },
    ]);
  });

  test('routes focused people back to Watchlist as contextual details only', async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page);
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/forensics?personId=person-2', { waitUntil: 'domcontentloaded' });

    await expect(page.getByTestId('forensics-selected-person-person-2')).toBeVisible();
    await expect(page.getByTestId('forensics-selected-person-person-1')).toHaveCount(0);
    await page.getByTestId('forensics-open-focused-person-watchlist').click();

    await expect(page).toHaveURL(/\/watchlist\?personId=person-2$/);
    await expect(page.getByTestId('watchlist-people-section')).toBeVisible();
    await expect(page.getByTestId('watchlist-matches-section')).toBeVisible();
    await expect(page.getByTestId('watchlist-permanent-person-panel')).toHaveCount(0);
    await expect(page.getByTestId('watchlist-person-context')).toContainText('Noah Ledger');
  });

  test('routes to Watchlist without an empty person deep link when no people are selected', async ({
    page,
  }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, { watchlistPeople: [] });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/forensics?recordingId=seg-empty&cameraId=cam-1&siteId=site-1', {
      waitUntil: 'domcontentloaded',
    });

    await expect(page.getByTestId('forensics-selected-people')).toContainText(
      'Select people before running a search.',
    );

    const watchlistLink = page.getByTestId('forensics-open-focused-person-watchlist');
    await expect(watchlistLink).toHaveAttribute('href', /\/watchlist$/);

    await watchlistLink.click();

    await expect(page).toHaveURL(/\/(?:en\/)?watchlist$/);
    await expect(page.getByTestId('watchlist-people-section')).toBeVisible();
    await expect(page.getByTestId('watchlist-person-context')).toHaveCount(0);
  });

  test('uses the mobile PWA step flow for people, source, results, and inspector', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, {
      searchResponse: buildSearchStatus('queued'),
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/forensics?personId=person-1&recordingId=seg-mobile&cameraId=cam-mobile', {
      waitUntil: 'domcontentloaded',
    });

    await expect(page.getByTestId('forensics-mobile-step-flow')).toBeVisible();
    await expect(page.getByTestId('forensics-person-select-person-1')).toBeChecked();

    await page.getByTestId('forensics-mobile-step-choose-source').click();
    await expect(page.getByTestId('forensics-selected-person-person-1')).toBeVisible();
    await expect(page.getByTestId('forensics-source-recording')).toBeVisible();
    await expect(page.getByTestId('forensics-source-approvedUrl')).toBeVisible();
    await expect(page.getByTestId('forensics-run-backward-search')).toHaveText(
      'Run Backward Search',
    );

    await page.getByTestId('forensics-run-backward-search').click();
    await page.getByTestId('forensics-mobile-step-results').click();
    await expect(page.getByTestId('forensics-search-results')).toBeVisible();
    await page.getByTestId('forensics-mobile-step-inspector').click();
    await expect(page.getByTestId('forensics-evidence-inspector')).toBeVisible();
  });

  test('shows durable acceptance first and truthfully surfaces a completed search with partial failure', async ({
    page,
  }) => {
    const startedRequests: Array<{ personIds: string[]; sourceType: string }> = [];

    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, {
      searchResponse: buildSearchStatus('queued'),
      searchPollResponses: [
        buildSearchStatus('done', {
          status: 'done',
          partialFailure: true,
          taskCounts: {
            total: 2,
            queued: 0,
            running: 0,
            done: 1,
            error: 1,
            completed: 1,
          },
          items: [
            {
              id: 'result-1',
              taskId: 'task-person-1',
              personId: 'person-1',
              personName: 'Ava Sentinel',
              confidence: 0.94,
              capturedAt: '2026-04-18T02:18:00.000Z',
              cameraId: 'cam-entrance',
              cameraName: 'Entrance Camera',
              zoneId: 'zone-entrance',
              siteId: 'site-hq',
              frameUrl: 'https://cdn.example.test/forensics/frame-1.jpg',
              snippetUrl: 'https://cdn.example.test/forensics/snippet-1.mp4',
              recordingUrl: 'https://cdn.example.test/forensics/recording-1.mp4',
              description: 'Primary match preserved with evidence links.',
              evidenceRefs: [
                {
                  kind: 'frame',
                  url: 'https://cdn.example.test/forensics/frame-1.jpg',
                  personId: 'person-1',
                  taskId: 'task-person-1',
                  capturedAt: '2026-04-18T02:18:00.000Z',
                  cameraId: 'cam-entrance',
                  source: 'processor',
                },
                {
                  kind: 'recording',
                  url: 'https://cdn.example.test/forensics/recording-1.mp4',
                  personId: 'person-1',
                  taskId: 'task-person-1',
                  source: 'processor',
                },
              ],
            },
          ],
          errors: [
            {
              taskId: 'task-person-2',
              personId: 'person-2',
              message: 'Processor callback arrived without a usable result payload.',
            },
          ],
        }),
      ],
      onStartSearch: (body) => {
        startedRequests.push({
          personIds: body.personIds,
          sourceType: body.source.type,
        });
      },
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto(
      '/en/forensics?approvedUrl=https%3A%2F%2Fevidence.example.test%2Fcases%2Fenterprise-44&approvedUrlLabel=Approved%20enterprise%20case%20feed&cameraId=cam-lobby-east',
      { waitUntil: 'domcontentloaded' },
    );

    await expect(page.getByRole('heading', { name: 'Forensics' })).toBeVisible();
    await expect(page.getByTestId('forensics-selected-person-person-1')).toContainText(
      'Ava Sentinel',
    );
    await expect(page.getByTestId('forensics-selected-people')).toContainText('Ava Sentinel');
    await expect(page.getByTestId('forensics-watchlist-row-person-2')).toContainText('Noah Ledger');
    await expect(page.getByTestId('forensics-selected-person-person-1')).toContainText('2 faces');
    await expect(page.getByTestId('forensics-watchlist-row-person-2')).toContainText('1 face');

    await expect(page.getByLabel('Source label')).toHaveValue('Approved enterprise case feed');
    await page.getByTestId('forensics-person-select-person-2').check();
    await expect(page.getByText('2 selected')).toBeVisible();

    await page.getByTestId('forensics-run-backward-search').click();

    await expect(page.getByTestId('forensics-search-status-badge')).toHaveText(
      /Searching|Complete/,
    );
    await expect(page.getByText('Search id search-20260418-0001')).toBeVisible();

    await expect(
      page
        .getByTestId('forensics-search-summary')
        .getByText('Needs attention', { exact: true })
        .first(),
    ).toBeVisible();
    await expect(page.getByText('Task progress')).toBeVisible();
    await expect(page.getByText('0 waiting')).toBeVisible();
    await expect(page.getByText('0 searching')).toBeVisible();
    await expect(page.getByText('1 complete')).toBeVisible();
    await expect(page.getByText('1 need attention')).toBeVisible();
    await expect(page.getByText('Search needs attention')).toBeVisible();
    await expect(
      page.getByTestId('forensics-task-task-person-2').getByText('This item needs attention.'),
    ).toBeVisible();
    await expect(page.getByText('Processor callback arrived', { exact: false })).toHaveCount(0);
    await expect(page.getByTestId('forensics-search-context')).toContainText(
      'Request ID req-20260418-0001',
    );
    await expect(page.getByTestId('forensics-search-context')).toContainText(
      'Requested by nina.analyst@veyviz.test',
    );
    await expect(
      page
        .getByTestId('forensics-search-roster')
        .getByRole('link', { name: 'Open face evidence' })
        .first(),
    ).toBeVisible();

    await expect(page.getByRole('link', { name: /Open frame/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Open recording snippet/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Open recording$/ })).toBeVisible();
    await expect(page.getByText('Task context')).toBeVisible();
    await expect(page.getByTestId('forensics-task-context')).toContainText('Job job-person-1');

    expect(startedRequests).toEqual([
      {
        personIds: ['person-1', 'person-2'],
        sourceType: 'approvedUrl',
      },
    ]);
  });

  test('shows a full completed face-search response and its owned evidence links', async ({
    page,
  }) => {
    const result = {
      id: 'result-full-1',
      taskId: 'task-person-1',
      personId: 'person-1',
      personName: 'Ava Sentinel',
      confidence: 0.94,
      capturedAt: '2026-04-18T02:18:00.000Z',
      cameraId: 'cam-entrance',
      cameraName: 'Entrance Camera',
      siteId: 'site-hq',
      frameUrl: 'https://cdn.example.test/forensics/frame-full.jpg',
      description: 'Full mock result with an owner-backed frame.',
    };
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, { searchResponse: completeSearch([result]) });
    await seedLocalSession(page.context(), 'admin');
    await page.goto(
      '/en/forensics?approvedUrl=https%3A%2F%2Fevidence.example.test%2Fcases%2Ffull&cameraId=cam-entrance',
      { waitUntil: 'domcontentloaded' },
    );

    await page.getByTestId('forensics-run-backward-search').click();

    await expect(page.getByTestId('forensics-search-status-badge')).toHaveText('Complete');
    await expect(page.getByText('2 complete')).toBeVisible();
    await expect(page.getByText('0 need attention')).toBeVisible();
    await expect(
      page
        .getByTestId('forensics-result-preview-result-full-1')
        .getByText('Full mock result with an owner-backed frame.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /Open frame/ })).toBeVisible();
  });

  test('shows an honest empty result for a completed search with no matches', async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, { searchResponse: completeSearch() });
    await seedLocalSession(page.context(), 'admin');
    await page.goto(
      '/en/forensics?approvedUrl=https%3A%2F%2Fevidence.example.test%2Fcases%2Fno-match&cameraId=cam-entrance',
      { waitUntil: 'domcontentloaded' },
    );

    await page.getByTestId('forensics-run-backward-search').click();

    await expect(page.getByTestId('forensics-search-status-badge')).toHaveText('Complete');
    await expect(page.getByText('No matches found yet.')).toBeVisible();
    await expect(page.getByTestId('forensics-result-list')).toHaveCount(0);
    await expect(page.getByText('2 need attention')).toHaveCount(0);
  });

  test('recovers from one temporary status-read failure and then shows the complete result', async ({
    page,
  }) => {
    const result = {
      id: 'result-retry-1',
      taskId: 'task-person-1',
      personId: 'person-1',
      personName: 'Ava Sentinel',
      confidence: 0.91,
      capturedAt: '2026-04-18T02:18:00.000Z',
      cameraId: 'cam-entrance',
      cameraName: 'Entrance Camera',
      siteId: 'site-hq',
      frameUrl: 'https://cdn.example.test/forensics/frame-retry.jpg',
      description: 'Result arrived after a temporary status-read failure.',
    };
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, {
      searchResponse: buildSearchStatus('queued'),
      searchPollFailures: 1,
      searchPollResponses: [completeSearch([result])],
    });
    await seedLocalSession(page.context(), 'admin');
    await page.goto(
      '/en/forensics?approvedUrl=https%3A%2F%2Fevidence.example.test%2Fcases%2Fretry&cameraId=cam-entrance',
      { waitUntil: 'domcontentloaded' },
    );

    await page.getByTestId('forensics-run-backward-search').click();

    await expect(page.getByText('Mock search status temporarily unavailable.')).toBeVisible();
    await expect(page.getByTestId('forensics-search-status-badge')).toHaveText('Complete', {
      timeout: 15_000,
    });
    await expect(
      page
        .getByTestId('forensics-result-preview-result-retry-1')
        .getByText('Result arrived after a temporary status-read failure.', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('2 need attention')).toHaveCount(0);
  });

  test('shows a terminal processor failure without presenting a match', async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, { searchResponse: buildSearchStatus('error') });
    await seedLocalSession(page.context(), 'admin');
    await page.goto(
      '/en/forensics?approvedUrl=https%3A%2F%2Fevidence.example.test%2Fcases%2Ffailed&cameraId=cam-entrance',
      { waitUntil: 'domcontentloaded' },
    );

    await page.getByTestId('forensics-run-backward-search').click();

    await expect(page.getByTestId('forensics-search-status-badge')).toHaveText('Needs attention');
    await expect(page.getByText('Search needs attention', { exact: true })).toBeVisible();
    await expect(page.getByText('No matches found yet.')).toBeVisible();
    await expect(page.getByTestId('forensics-result-list')).toHaveCount(0);
  });

  test('redirects away from Forensics when the user lacks Forensics and watchlist access', async ({
    page,
  }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, {
      accessSummary: createAccessSummary([]),
    });
    await seedLocalSession(page.context(), 'admin');

    await page.goto('/en/forensics', { waitUntil: 'domcontentloaded' });

    await expect(page).toHaveURL(/\/en\/?$/);
    await expect(page.getByRole('heading', { name: 'Forensics' })).toHaveCount(0);
  });
});

for (const locale of ['en', 'ar'] as const) {
  test(`${locale} recording choices preserve configured names and hide missing resource IDs`, async ({ page }) => {
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page);
    await page.route('**/web-api/recordings*', route => route.fulfill({
      json: { data: [
        { id: 'raw-recording-a', cameraId: 'raw-camera-a', cameraName: 'North-East Gate',
          zoneName: 'Entry-West', floorName: 'Floor-A',
          tStart: Date.parse('2026-04-09T08:00:00.000Z'), tEnd: Date.parse('2026-04-09T09:00:00.000Z'), hasMedia: true },
        { id: 'raw-recording-c', cameraId: 'raw-camera-c', cameraName: 'North-East Gate',
          zoneName: 'Entry-East', floorName: 'Floor-B',
          tStart: Date.parse('2026-04-09T08:00:00.000Z'), tEnd: Date.parse('2026-04-09T09:00:00.000Z'), hasMedia: true },
        { id: 'raw-recording-b', cameraId: 'raw-camera-b', zoneId: 'raw-zone-b', floorId: 'raw-floor-b',
          tStart: Date.parse('2026-04-09T10:00:00.000Z'), tEnd: Date.parse('2026-04-09T11:00:00.000Z'), hasMedia: true },
      ] },
    }));
    await seedLocalSession(page.context(), 'admin');
    await page.goto(`/${locale}/forensics?recordingId=raw-recording-a`, { waitUntil: 'domcontentloaded' });
    const selector = page.locator('#forensics-recording-id');
    await selector.click();
    const named = page.getByRole('option').filter({ hasText: 'North-East Gate' }).filter({ hasText: 'Entry-West' });
    await expect(page.getByRole('option').filter({ hasText: 'North-East Gate' }).filter({ hasText: 'Entry-East' })).toBeVisible();
    await expect(named).toBeVisible();
    await expect(named).not.toContainText('raw-recording-a');
    await expect(named).toContainText('–');
    await expect(page.getByRole('option').filter({ hasText: locale === 'ar' ? 'اسم الكاميرا غير متاح' : 'Camera name unavailable' })).toBeVisible();
    await expect(page.getByRole('listbox')).not.toContainText(/raw-(camera|recording|zone|floor)/);
    await named.click();
    await expect(page.getByText('Entry-West', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('Floor-A', { exact: false }).first()).toBeVisible();
  });
}
