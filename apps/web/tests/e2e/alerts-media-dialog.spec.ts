import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

test.use({ serviceWorkers: 'block' });

test.describe('alerts media viewer', () => {
  test('opens snapshot and alert clip in app dialogs instead of browser downloads', async ({
    page,
  }) => {
    await seedLocalSession(page.context(), 'admin');

    const mediaRequests: string[] = [];
    const downloadRequests: string[] = [];
    const cameraName = 'Entrance Camera 02 ' + 'LongCameraName'.repeat(14);
    const ruleName = 'Reception queue rule ' + 'LongRuleName'.repeat(7);
    let historyAttempts = 0;
    let failPreview = false;
    let failClip = false;
    let alertReadGate: Promise<void> | undefined;
    const ownedClip = readFileSync(resolve(
      __dirname,
      '../../../../artifacts/workflow-recovery-20261001/execution/fixtures/synthetic-people-vehicles.mp4',
    ));

    await page.route('**/web-api/agents?limit=200', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [{ id: 'ground-floor', name: 'Ground Floor', lastSeen: Date.now() }],
        }),
      });
    });
    await page.route('**/web-api/sites', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [{ id: 'kgf-studio', name: 'Kgf Studio' }] }),
      });
    });
    await page.route('**/web-api/zones', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [{ id: 'entrance', floorId: 'ground-floor', name: 'Entrance' }],
        }),
      });
    });
    await page.route('**/web-api/cameras/registry', async (route) => {
      await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    });
    await page.route('**/web-api/cameras?limit=200', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'full-screen-cinemas-ground-cam-05',
              cameraId: 'cam-05',
              name: cameraName,
              agentId: 'ground-floor',
              zoneId: 'entrance',
              siteId: 'kgf-studio',
              health: { status: 'healthy' },
            },
          ],
        }),
      });
    });
    await page.route('**/web-api/alerts/taxonomy', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
    });
    await page.route(/\/web-api\/alerts(?:\?.*)?$/, async (route) => {
      if (alertReadGate) await alertReadGate;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'alert-1',
              cameraId: 'full-screen-cinemas-ground-cam-05',
              cameraName,
              incidentId: 'incident-1',
              detectionCount: 3,
              summary: ruleName,
              floorId: 'ground-floor',
              floorName: 'Ground Floor',
              zoneId: 'entrance',
              zoneName: 'Entrance',
              ts: Date.UTC(2026, 6, 8, 8, 34, 0),
              type: 'ai_rule_queue_threshold',
              severity: 'high',
              category: 'operational',
              payloadShort: ruleName,
              snapshotUrl: '/web-api/media/alerts/alert-1/preview',
              alertRecordingUrl: '/web-api/media/alerts/alert-1/clip',
              payload: {
                aiRule: {
                  thresholdType: 'ai_rule_queue_threshold',
                  ruleId: 'queue-rule',
                  ruleName,
                  metrics: { queueDepth: 12 },
                  thresholds: { queueDepthThreshold: 11 },
                },
              },
            },
          ],
          meta: { page: 1, limit: 50, total: 1 },
        }),
      });
    });
    await page.route('**/web-api/alerts/incidents/incident-1', async (route) => {
      historyAttempts++;
      if (historyAttempts === 1) return route.abort('connectionfailed');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sourceEvents: [1, 2, 3].map((index) => ({
            id: `source-${index}`,
            ts: Date.UTC(2026, 6, 8, 8, 34, index),
            summary: `Owned detection ${index}`,
          })),
        }),
      });
    });
    await page.route('**/web-api/alerts/alert-1/deliveries**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'delivery-1',
              channel: 'whatsapp',
              provider: 'aisensy',
              status: 'sent',
              recipientMasked: '+91***6977',
              providerMessageId: 'provider-msg-1',
              acceptedAt: '2026-07-08T08:35:00.000Z',
            },
          ],
        }),
      });
    });
    await page.route('**/web-api/alerts/stats**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ matching: 1, critical: 0, high: 1, camerasAffected: 1 }),
      });
    });
    await page.route('**/web-api/media/alerts/alert-1/download', async (route) => {
      downloadRequests.push(route.request().url());
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'download endpoint must not be used for preview' }),
      });
    });
    await page.route('**/web-api/media/alerts/alert-1/preview**', async (route) => {
      mediaRequests.push(route.request().url());
      if (failPreview) {
        await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
          'base64',
        ),
      });
    });
    await page.route('**/web-api/media/alerts/alert-1/clip**', async (route) => {
      mediaRequests.push(route.request().url());
      if (failClip) {
        await route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'video/mp4',
        headers: {
          'accept-ranges': 'bytes',
          'content-disposition': 'inline; filename="alert-1.mp4"',
        },
        body: ownedClip,
      });
    });

    await page.goto('/en/alerts', { waitUntil: 'domcontentloaded' });
    const trigger = page.getByTestId('alert-row-alert-1');
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText(/Unregistered/i)).toHaveCount(0);
    await expect(page.getByText(/Unknown camera/i)).toHaveCount(0);
    await expect(page.getByText('Delivery', { exact: true })).toBeVisible();
    await expect(page.getByText(/WhatsApp — \+91\*\*\*6977/)).toBeVisible();
    await expect(page.getByText('Submitted to messaging service')).toBeVisible();
    await expect(page.getByText('+917012136977')).toHaveCount(0);
    const detail = page.getByRole('dialog').first();
    await expect(detail.getByText('Queue depth: 12 · Limit: 11', { exact: true })).toBeVisible();
    expect(await detail.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    expect(
      await detail.locator('a').evaluateAll((links) =>
        links.every((link) => link.getBoundingClientRect().width <= link.parentElement!.clientWidth + 1),
      ),
    ).toBe(true);
    await detail.locator('summary').filter({ hasText: 'Detection history' }).click();
    await expect(detail.getByRole('alert')).toContainText('Detection history could not be loaded.');
    expect(historyAttempts).toBe(1);
    await detail.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(detail.locator('article')).toHaveCount(3);
    await expect(detail.getByText('Owned detection 3', { exact: true })).toBeVisible();
    expect(historyAttempts).toBe(2);
    await page.keyboard.press('Escape');
    await expect(detail).not.toBeVisible();
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Enter');

    const download = page.waitForEvent('download', { timeout: 1000 }).catch(() => null);
    const snapshotOpener = detail.getByRole('button', { name: /Open alert snapshot preview/i });
    await snapshotOpener.click();
    await expect(page.getByRole('dialog', { name: /Alert snapshot/i })).toBeVisible();
    await expect(page.getByAltText('Alert snapshot full-size preview')).toHaveAttribute(
      'src',
      '/web-api/media/alerts/alert-1/preview',
    );
    expect(await download).toBeNull();
    expect(downloadRequests).toEqual([]);
    await expect.poll(() => page.getByAltText('Alert snapshot full-size preview')
      .evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

    await page.keyboard.press('Escape');
    await expect(snapshotOpener).toBeFocused();
    failPreview = true;
    await snapshotOpener.click();
    const snapshot = page.getByRole('dialog', { name: 'Alert snapshot', exact: true });
    await expect(snapshot.getByRole('alert')).toContainText('Media unavailable');
    await expect(snapshot.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(1);
    failPreview = false;
    await snapshot.getByRole('button', { name: 'Retry', exact: true }).click();
    const retryImage = snapshot.getByAltText('Alert snapshot full-size preview');
    await expect(retryImage).toHaveAttribute('src', '/web-api/media/alerts/alert-1/preview?retry=1');
    await expect.poll(() => retryImage.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
    await expect(snapshot.getByRole('status')).toHaveCount(0);
    expect(mediaRequests.filter((url) => new URL(url).pathname.endsWith('/preview')
      && new URL(url).search === '?retry=1')).toHaveLength(1);

    await page.keyboard.press('Escape');
    await expect(snapshotOpener).toBeFocused();
    const clipDownload = page.waitForEvent('download', { timeout: 1000 }).catch(() => null);
    const clipOpener = detail.getByRole('button', { name: /Watch the video clip/i });
    await clipOpener.click();
    await expect(page.getByRole('dialog', { name: /Alert recording clip/i })).toBeVisible();
    await expect(page.locator('video[src="/web-api/media/alerts/alert-1/clip"]')).toBeVisible();
    await expect.poll(() => page.locator('video[src="/web-api/media/alerts/alert-1/clip"]')
      .evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(2);
    expect(await clipDownload).toBeNull();
    expect(mediaRequests.some((url) => url.includes('/preview'))).toBeTruthy();
    expect(mediaRequests.some((url) => url.includes('/clip'))).toBeTruthy();
    expect(downloadRequests).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(clipOpener).toBeFocused();
    failClip = true;
    await clipOpener.click();
    const clip = page.getByRole('dialog', { name: 'Alert recording clip', exact: true });
    await expect(clip.getByRole('alert')).toContainText('Media unavailable');
    await expect(clip.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(1);
    failClip = false;
    await clip.getByRole('button', { name: 'Retry', exact: true }).click();
    const retryVideo = clip.locator('video');
    await expect(retryVideo).toHaveAttribute('src', '/web-api/media/alerts/alert-1/clip?retry=1');
    await expect.poll(() => retryVideo.evaluate((video: HTMLVideoElement) => video.readyState))
      .toBeGreaterThanOrEqual(2);
    await expect(clip.getByRole('status')).toHaveCount(0);
    expect(mediaRequests.filter((url) => new URL(url).pathname.endsWith('/clip')
      && new URL(url).search === '?retry=1')).toHaveLength(1);
    expect(downloadRequests).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(clipOpener).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(detail).not.toBeVisible();

    // Product-written cached rows omit media URLs; fresh reads must update the same selected ID.
    await page.goto('/en/alerts?alertId=alert-1&cameraId=full-screen-cinemas-ground-cam-05');
    await expect(snapshotOpener).toBeVisible();
    let releaseAlertRead!: () => void;
    alertReadGate = new Promise<void>((resolveRead) => { releaseAlertRead = resolveRead; });
    try {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(detail).toBeVisible();
      await expect(detail.getByText('Queue depth: 12 · Limit: 11', { exact: true })).toBeVisible();
      await expect(snapshotOpener).toHaveCount(0);
      await expect(clipOpener).toHaveCount(0);
    } finally {
      releaseAlertRead();
      alertReadGate = undefined;
    }
    await expect(snapshotOpener).toBeVisible();
    await expect(clipOpener).toBeVisible();
    await snapshotOpener.click();
    await expect(page.getByRole('dialog', { name: 'Alert snapshot', exact: true }).locator('img'))
      .toHaveAttribute('src', '/web-api/media/alerts/alert-1/preview');
    await page.keyboard.press('Escape');
    await expect(snapshotOpener).toBeFocused();
  });
});
