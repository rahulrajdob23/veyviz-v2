import { expect, test } from '@playwright/test';
import { seedLocalSession } from './helpers/local-auth';
import {
  createAccessSummary,
  installForensicsBrowserStubs,
  mockForensicsApis,
} from './helpers/forensics-fixtures';

test.use({ serviceWorkers: 'block' });

test('a reader sees media failure and retries the same recording without export permission', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'viewer');
  await installForensicsBrowserStubs(page);
  const access = createAccessSummary(['recording.files.read']);
  access.roles = ['viewer'];
  await mockForensicsApis(page, { accessSummary: access });
  await page.route(/\/web-api\/recordings\?.*$/, (route) =>
    route.fulfill({ json: { data: [] } }),
  );
  await page.route('**/web-api/recordings/recording-retry', (route) =>
    route.fulfill({
      json: {
        data: {
          id: 'recording-retry',
          cameraId: 'site-camera-001',
          tStart: 1782954000000,
          tEnd: 1782954010000,
          hasMedia: true,
        },
      },
    }),
  );
  let attempts = 0;
  await page.route('**/web-api/media/recordings/recording-retry/clip', (route) => {
    attempts += 1;
    return route.fulfill({ status: 503, json: { error: 'media unavailable' } });
  });
  const scope =
    '/en/recordings?recordingId=recording-retry&cameraId=site-camera-001&from=1782954000000&to=1782954010000';
  await page.goto(scope);
  const unavailable = page.getByRole('alert').filter({ hasText: 'Playback is unavailable' });
  await expect(unavailable).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy private clip link' })).toHaveCount(0);
  const before = attempts;
  await page.getByRole('button', { name: 'Refresh link', exact: true }).click();
  await expect.poll(() => attempts).toBeGreaterThan(before);
  await expect(unavailable).toBeVisible();
  await expect(page).toHaveURL(new RegExp(scope.replace(/[?]/g, '\\?')));
});
