import { expect, test } from '@playwright/test';
import { seedLocalSession } from './helpers/local-auth';
import { catalogItem, catalogMeta } from '../../components/recordings/catalog-test-data';
import {
  createAccessSummary,
  installForensicsBrowserStubs,
  mockForensicsApis,
} from './helpers/forensics-fixtures';

test.use({ serviceWorkers: 'block' });

for (const failure of ['storage outage', 'corrupt media'] as const) {
  test(`a reader retries ${failure} on the same recording without export permission`, async ({ page }) => {
    await seedLocalSession(page.context(), 'viewer');
    await installForensicsBrowserStubs(page);
    const access = createAccessSummary(['recording.files.read']);
    access.roles = ['viewer'];
    await mockForensicsApis(page, { accessSummary: access });
    await page.route(/\/web-api\/recording-catalog\?.*$/, (route) =>
      route.fulfill({ json: { data: [], meta: { ...catalogMeta, ownerTotals: { recordings: 0, alerts: 0 }, hasNextPage: false, nextCursor: null } } }),
    );
    await page.route('**/web-api/recording-catalog/recordings/recording-retry', (route) =>
      route.fulfill({
        json: {
          item: catalogItem({ id: 'recording-retry', cameraId: 'site-camera-001', siteId: null,
            capture: { from: 1782954000000, to: 1782954010000 }, sortAt: 1782954000000, actions: { export: false, delete: false } }),
        },
      }),
    );
    let attempts = 0;
    const mediaPaths: string[] = [];
    await page.route('**/web-api/media/recordings/recording-retry/clip*', (route) => {
      const url = new URL(route.request().url());
      expect(url.pathname).toBe('/web-api/media/recordings/recording-retry/clip');
      expect(['', '?retry=1']).toContain(url.search);
      mediaPaths.push(url.pathname + url.search);
      attempts += 1;
      if (failure === 'storage outage') {
        return route.fulfill({ status: 503, json: { error: 'media unavailable' } });
      }
      const body = Buffer.from('synthetic corrupt media bytes without an MP4 container');
      return route.fulfill({
        status: 206,
        contentType: 'video/mp4',
        headers: {
          'cache-control': 'private, no-store',
          'content-range': `bytes 0-${body.length - 1}/${body.length}`,
          'accept-ranges': 'bytes',
        },
        body,
      });
    });
    const scope =
      '/en/recordings?recordingId=recording-retry&cameraId=site-camera-001&from=1782954000000&to=1782954010000';
    await page.goto(scope);
    await expect(page.locator('video')).toHaveCount(0);
    expect(attempts).toBe(0);
    await page.getByRole('button', { name: 'Play recording', exact: true }).click();
    const unavailable = page.getByRole('alert').filter({ hasText: 'Playback is unavailable' });
    await expect(unavailable).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy private clip link' })).toHaveCount(0);
    const before = attempts;
    await page.getByRole('button', { name: 'Refresh link', exact: true }).click();
    await expect.poll(() => attempts).toBe(before + 1);
    await expect(unavailable).toBeVisible();
    expect(mediaPaths.slice(before)).toEqual([
      '/web-api/media/recordings/recording-retry/clip?retry=1',
    ]);
    await expect(page).toHaveURL(new RegExp(scope.replace(/[?]/g, '\\?')));
  });
}
