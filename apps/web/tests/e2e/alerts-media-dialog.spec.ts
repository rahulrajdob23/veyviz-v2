import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';
import { mockWorkspaceApis, workspaceIncident } from '@/tests/e2e/helpers/alerts-workspace-fixture';

test.use({ serviceWorkers: 'block' });

test('persistent inspector preserves media, delivery truth, history retry and focus without downloads', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin'); const { json } = await mockWorkspaceApis(page);
  await page.setViewportSize({ width: 1707, height: 880 });
  const mediaRequests: string[] = []; const downloads: string[] = [];
  const clip = readFileSync(resolve(__dirname, '../../../../artifacts/workflow-recovery-20261001/execution/fixtures/synthetic-people-vehicles.mp4'));
  let failPreview = false; let failClip = false; let detailAttempts = 0; let readGate: Promise<void> | undefined;
  const cameraName = `Entrance Camera 02 ${'LongCameraName'.repeat(14)}`;
  const ruleName = `Reception queue rule ${'LongRuleName'.repeat(7)}`;
  const row = { ...workspaceIncident, cameraName, summary: ruleName, incidentSummary: ruleName,
    payloadShort: ruleName, presentation: { cameraName, ruleName }, payload: { aiRule: { ...workspaceIncident.payload.aiRule, ruleName } } };
  await page.route('**/web-api/cameras/registry*', (route) => route.fulfill(json({ data: [{ id: 'registry-cam-05', cameraId: 'cam-05', name: cameraName,
    agentId: 'ground-floor', zoneId: 'entrance', site: 'kgf-studio', streamStatus: 'up', permitted: true }] })));
  await page.route(/\/web-api\/alerts(?:\?.*)?$/, async (route) => {
    if (readGate) await readGate;
    return route.fulfill(json({ data: [row], meta: { page: 1, limit: 50, total: 1, window: { from: 1, to: Date.now() }, generatedAt: Date.now(), nextCursor: null, hasMore: false, detectionCount: 3 } }));
  });
  await page.route('**/web-api/alerts/incidents/incident-entrance', async (route) => {
    detailAttempts++;
    if (detailAttempts === 1) return route.abort('connectionfailed');
    return route.fulfill(json({ ...row, id: 'incident-entrance', status: 'active', triageHistory: [], sourceEvents: [1, 2, 3].map((index) => ({ id: `source-${index}`, ts: 100 + index, summary: `Owned detection ${index}` })) }));
  });
  await page.route('**/web-api/media/alerts/event-entrance/download*', (route) => { downloads.push(route.request().url()); return route.fulfill({ status: 500, body: 'Preview must not use download' }); });
  await page.route('**/web-api/media/alerts/event-entrance/preview*', (route) => {
    mediaRequests.push(route.request().url());
    return failPreview ? route.fulfill({ status: 404, body: 'Unavailable' }) : route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64') });
  });
  await page.route('**/web-api/media/alerts/event-entrance/clip*', (route) => {
    mediaRequests.push(route.request().url());
    return failClip ? route.fulfill({ status: 503, body: 'Unavailable' }) : route.fulfill({ status: 200, contentType: 'video/mp4', headers: { 'accept-ranges': 'bytes', 'content-disposition': 'inline; filename="owned-alert.mp4"' }, body: clip });
  });
  page.on('download', (download) => downloads.push(download.suggestedFilename()));
  await page.goto('/en/alerts');
  const trigger = page.getByTestId('alert-row-event-entrance'); await trigger.focus(); await page.keyboard.press('Enter');
  const inspector = page.getByTestId('alerts-inspector'); await expect(inspector).toBeVisible();
  await expect(page.getByText(/Unregistered/i)).toHaveCount(0); await expect(page.getByText(/Unknown camera/i)).toHaveCount(0);
  await expect(inspector.getByText('Queue depth: 12 · Limit: 11', { exact: true })).toBeVisible();
  expect(await inspector.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await expect(inspector.getByRole('alert')).toContainText('Incident details could not be loaded.');
  expect(detailAttempts).toBe(1);
  await inspector.getByRole('button', { name: 'Retry', exact: true }).click();
  await inspector.getByRole('button', { name: 'View Full Audit History →' }).click();
  await expect(inspector.getByLabel('Incident audit history').locator('article')).toHaveCount(3);
  await expect(inspector.getByText('Owned detection 3', { exact: true })).toBeVisible(); expect(detailAttempts).toBe(2);
  await inspector.locator('summary').filter({ hasText: /^Delivery$/ }).click();
  await expect(inspector.getByText(/WhatsApp — \+91\*\*\*6977/)).toBeVisible();
  await expect(inspector.getByText(/Submitted to messaging service/)).toBeVisible();
  await expect(page.getByText('+917012136977')).toHaveCount(0);

  const snapshotOpener = inspector.getByRole('button', { name: 'Open alert snapshot preview' });
  await snapshotOpener.click();
  const snapshot = page.getByRole('dialog', { name: 'Alert snapshot', exact: true });
  await expect(snapshot.getByAltText('Alert snapshot full-size preview')).toHaveAttribute('src', '/web-api/media/alerts/event-entrance/preview');
  await expect.poll(() => snapshot.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await page.keyboard.press('Escape'); await expect(snapshotOpener).toBeFocused();
  // Escape closes transient media; the desktop inspector remains persistent.
  await expect(inspector).toBeVisible();
  failPreview = true; await snapshotOpener.click(); await expect(snapshot.getByRole('alert')).toContainText('Media unavailable');
  failPreview = false; await snapshot.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(snapshot.locator('img')).toHaveAttribute('src', '/web-api/media/alerts/event-entrance/preview?retry=1');
  await expect.poll(() => snapshot.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await page.keyboard.press('Escape'); await expect(snapshotOpener).toBeFocused();

  const clipOpener = inspector.getByRole('button', { name: 'Play Recorded Clip', exact: true });
  await clipOpener.click();
  await expect(inspector.locator('video')).toHaveAttribute('src', '/web-api/media/alerts/event-entrance/clip');
  await expect.poll(() => inspector.locator('video').evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(2);
  await inspector.getByRole('button', { name: 'Show Snapshot', exact: true }).click();
  failClip = true; await clipOpener.click(); await expect(inspector.getByRole('alert')).toContainText('Recorded clip unavailable');
  failClip = false; await inspector.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(inspector.locator('video')).toHaveAttribute('src', '/web-api/media/alerts/event-entrance/clip?retry=1');
  await expect.poll(() => inspector.locator('video').evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(2);
  expect(downloads).toEqual([]);
  expect(mediaRequests.every((url) => !new URL(url).pathname.includes('/incident-entrance/'))).toBe(true);

  // A fresh page never restores protected media from persistent browser storage.
  await page.goto('/en/alerts?alertId=event-entrance&cameraId=foreign-camera&severity=high');
  await expect(snapshotOpener).toBeVisible();
  let release!: () => void; readGate = new Promise<void>((resolveRead) => { release = resolveRead; });
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(inspector.locator('video, img')).toHaveCount(0);
    await expect(snapshotOpener).toHaveCount(0);
  } finally { release(); readGate = undefined; }
  await expect(snapshotOpener).toBeVisible();
  await snapshotOpener.click();
  await expect(snapshot.locator('img')).toHaveAttribute('src', '/web-api/media/alerts/event-entrance/preview');
  await page.keyboard.press('Escape'); await expect(snapshotOpener).toBeFocused();
  expect(downloads).toEqual([]);
});
