import { expect, test } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';

test.use({ serviceWorkers: 'block' });

test.describe('alerts media viewer', () => {
  test('opens snapshot and alert clip in app dialogs instead of browser downloads', async ({
    page,
  }) => {
    await seedLocalSession(page.context(), 'admin');

    const mediaRequests: string[] = [];
    const downloadRequests: string[] = [];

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
              name: 'Entrance Camera 02',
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
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              id: 'alert-1',
              cameraId: 'full-screen-cinemas-ground-cam-05',
              cameraName: 'Entrance Camera 02',
              floorId: 'ground-floor',
              floorName: 'Ground Floor',
              zoneId: 'entrance',
              zoneName: 'Entrance',
              ts: Date.UTC(2026, 6, 8, 8, 34, 0),
              type: 'crowd_threshold_exceeded',
              severity: 'high',
              category: 'operational',
              payloadShort: 'Feed crowd threshold exceeded: 3/3',
              snapshotUrl: '/web-api/media/alerts/alert-1/preview',
              alertRecordingUrl: '/web-api/media/alerts/alert-1/clip',
              payload: {},
            },
          ],
          meta: { page: 1, limit: 50, total: 1 },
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
    await page.route('**/web-api/media/alerts/alert-1/preview', async (route) => {
      mediaRequests.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
          'base64',
        ),
      });
    });
    await page.route('**/web-api/media/alerts/alert-1/clip', async (route) => {
      mediaRequests.push(route.request().url());
      await route.fulfill({
        status: 206,
        contentType: 'video/mp4',
        headers: {
          'accept-ranges': 'bytes',
          'content-disposition': 'inline; filename="alert-1.mp4"',
          'content-range': 'bytes 0-10/11',
        },
        body: 'media-bytes',
      });
    });

    await page.goto('/en/alerts', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('alert-row-alert-1').click();
    await expect(page.getByText(/Unregistered/i)).toHaveCount(0);
    await expect(page.getByText(/Unknown camera/i)).toHaveCount(0);
    await expect(page.getByText('Delivery', { exact: true })).toBeVisible();
    await expect(page.getByText(/WhatsApp — \+91\*\*\*6977/)).toBeVisible();
    await expect(page.getByText('Submitted to messaging service')).toBeVisible();
    await expect(page.getByText('+917012136977')).toHaveCount(0);

    const download = page.waitForEvent('download', { timeout: 1000 }).catch(() => null);
    await page.getByRole('button', { name: /Open alert snapshot preview/i }).click();
    await expect(page.getByRole('dialog', { name: /Alert snapshot/i })).toBeVisible();
    await expect(page.getByAltText('Alert snapshot full-size preview')).toHaveAttribute(
      'src',
      '/web-api/media/alerts/alert-1/preview',
    );
    expect(await download).toBeNull();
    expect(downloadRequests).toEqual([]);

    await page.keyboard.press('Escape');
    const clipDownload = page.waitForEvent('download', { timeout: 1000 }).catch(() => null);
    await page.getByRole('button', { name: /Watch the video clip/i }).click();
    await expect(page.getByRole('dialog', { name: /Alert recording clip/i })).toBeVisible();
    await expect(page.locator('video[src="/web-api/media/alerts/alert-1/clip"]')).toBeVisible();
    expect(await clipDownload).toBeNull();
    expect(mediaRequests.some((url) => url.includes('/preview'))).toBeTruthy();
    expect(mediaRequests.some((url) => url.includes('/clip'))).toBeTruthy();
    expect(downloadRequests).toEqual([]);
  });
});
