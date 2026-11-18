import { expect, test } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';
import { createAccessSummary } from './helpers/forensics-fixtures';
import { catalogItem, catalogMeta } from '../../components/recordings/catalog-test-data';

test.describe('recordings destructive actions', () => {
  test('requires typed confirmation before deleting a recording segment', async ({ page }) => {
    await seedLocalSession(page.context(), 'admin');
    await page.setViewportSize({ width: 390, height: 844 });

    const deleteRequests: string[] = [];
    const mediaRequests: string[] = [];
    const thumbnailRequests: string[] = [];
    const signedUrlRequests: string[] = [];
    const recording = catalogItem({ id: 'recording-1', cameraId: 'cam-05', cameraName: null,
      siteId: 'kgf-studio', floorId: 'ground-floor', zoneId: 'ground-floor-corridoor',
      capture: { from: Date.UTC(2026, 6, 2, 1, 0, 0), to: Date.UTC(2026, 6, 2, 1, 0, 10) }, sortAt: Date.UTC(2026, 6, 2, 1, 0, 0) });
    await page.route('**/web-api/iam/me', route => route.fulfill({ json: createAccessSummary([
      'recording.files.read', 'recording.files.delete', 'recording.signed_urls.export',
      'camera.registry.read', 'topology.sites.read', 'topology.agents.read', 'topology.zones.read', 'forensics.searches.read', 'forensics.searches.execute',
    ]) }));

    await page.route('**/web-api/agents?limit=200', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [{ id: 'ground-floor', name: 'Ground floor', lastSeen: Date.now() }],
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
    await page.route('**/web-api/live/cameras', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      });
    });
    await page.route('**/web-api/zones', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [{ id: 'ground-floor-corridoor', name: 'Corridoor' }] }),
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
              id: 'cam-05',
              cameraId: 'cam-05',
              name: 'full-screen-cinemas-ground-cam-01',
              agentId: 'ground-floor',
              zoneId: 'ground-floor-corridoor',
              siteId: 'kgf-studio',
              health: { status: 'healthy' },
            },
          ],
        }),
      });
    });
    await page.route('**/web-api/recordings/*/signed-url', async (route) => {
      signedUrlRequests.push(route.request().url());
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'signed URL endpoint must not be used by the UI' }),
      });
    });
    await page.route('**/web-api/media/recordings/recording-1/thumbnail', async (route) => {
      thumbnailRequests.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'image/gif',
        headers: {
          'cache-control': 'private, no-store',
          'content-disposition': 'inline; filename="thumbnail.gif"',
          'referrer-policy': 'no-referrer',
          'x-content-type-options': 'nosniff',
        },
        body: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'),
      });
    });
    await page.route('**/web-api/media/recordings/recording-1/clip', async (route) => {
      mediaRequests.push(route.request().url());
      await route.fulfill({
        status: 206,
        contentType: 'video/mp4',
        headers: {
          'accept-ranges': 'bytes',
          'cache-control': 'private, no-store',
          'content-disposition': 'inline; filename="recording-1.mp4"',
          'content-range': 'bytes 0-10/11',
          'referrer-policy': 'no-referrer',
          'x-content-type-options': 'nosniff',
        },
        body: 'media-bytes',
      });
    });
    await page.route('**/web-api/recordings/recording-1', async (route) => {
      if (route.request().method() === 'DELETE') {
        deleteRequests.push(route.request().url());
        await route.fulfill({ status: 200, json: { deleted: true, status: 'completed', operationId: '12345678-1234-4234-8234-123456789012' } });
        return;
      }
      await route.continue();
    });
    await page.route('**/web-api/recording-catalog/recordings/recording-1', route => route.fulfill({ json: { item: recording } }));
    await page.route(/\/web-api\/recording-catalog(?:\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [recording], meta: { ...catalogMeta, ownerTotals: { recordings: 1, alerts: 0 }, hasNextPage: false, nextCursor: null },
        }),
      });
    });

    await page.goto('/en/recordings', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Corridor').first()).toBeVisible();
    await expect(page.getByText('Corridor - Camera 01').first()).toBeVisible();
    await expect(page.getByText('Corridoor')).toHaveCount(0);
    await expect(page.getByText('full-screen-cinemas-ground-cam-01')).toHaveCount(0);
    await expect(page.getByText(/^recordings\.page\./)).toHaveCount(0);
    await expect(page.locator('img[src$="/recording-1/thumbnail"]')).toHaveCount(0);
    const recordingCard = page.getByRole('button', {
      name: /Open player: Corridor - Camera 01/i,
    });
    await expect
      .poll(async () => (await recordingCard.boundingBox())?.height ?? 0)
      .toBeGreaterThanOrEqual(44);
    expect(mediaRequests).toEqual([]);

    await page.locator('#recordings-camera').click();
    await expect(page.getByRole('option', { name: 'Corridor - Camera 01' })).toBeVisible();
    await expect(page.getByText('cam-05')).toHaveCount(0);
    await page.keyboard.press('Escape');

    await recordingCard.focus();
    await page.keyboard.press('Enter');
    const recordingDialog = page.locator('#recordings-file-workspace');
    await expect(recordingDialog).toBeVisible();
    await expect.poll(() => thumbnailRequests.length).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const more = page.locator('summary', { hasText: 'More actions' });
    await expect(page.getByRole('link', { name: /Send to Forensics/i })).toBeHidden();
    await more.click();
    await expect(page.getByRole('link', { name: /Send to Forensics/i })).toBeVisible();
    await expect(recordingDialog.locator('video')).toHaveCount(0);
    expect(mediaRequests).toEqual([]);
    await recordingDialog.getByRole('button', { name: 'Play recording', exact: true }).click();
    await expect(recordingDialog.locator('video')).toHaveAttribute(
      'src',
      /\/web-api\/media\/recordings\/recording-1\/clip/,
    );
    await expect(page.getByText('/web-api/media/recordings/recording-1/clip')).toHaveCount(0);
    await expect(page.getByText(/storage\.example\.test/)).toHaveCount(0);
    expect(signedUrlRequests).toEqual([]);
    await expect.poll(() => mediaRequests.length).toBeGreaterThan(0);

    await page.getByRole('button', { name: /Delete recording/i }).click();
    await expect(page.getByText(/Type recording-1 to confirm/i)).toBeVisible();
    expect(deleteRequests).toEqual([]);

    await page.getByRole('button', { name: /^Cancel$/i }).click();
    expect(deleteRequests).toEqual([]);

    await page.getByRole('button', { name: /Delete recording/i }).click();
    await page.getByLabel(/Confirm recording delete/i).fill('recording-1');
    await page.getByRole('button', { name: /^Delete permanently$/i }).click();

    await expect.poll(() => deleteRequests.length).toBe(1);
    await expect(recordingDialog).not.toBeVisible();
  });
});
