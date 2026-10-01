import { expect, test } from '@playwright/test';
import { seedLocalSession } from './helpers/local-auth';
import {
  createAccessSummary,
  installForensicsBrowserStubs,
  mockForensicsApis,
} from './helpers/forensics-fixtures';

test.use({ serviceWorkers: 'block' });

test('opens an exact recording outside the list page and preserves camera/time scope', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await installForensicsBrowserStubs(page);
  await mockForensicsApis(page, { accessSummary: createAccessSummary(['recording.files.read']) });
  const listQueries: URLSearchParams[] = [];
  await page.route(/\/web-api\/recordings\?.*$/, async (route) => {
    listQueries.push(new URL(route.request().url()).searchParams);
    await route.fulfill({ json: { data: [] } });
  });
  await page.route('**/web-api/recordings/recording-linked', async (route) => {
    await route.fulfill({
      json: {
        data: {
          id: 'recording-linked',
          cameraId: 'site-camera-001',
          tStart: 1782954000000,
          tEnd: 1782954010000,
          hasMedia: true,
        },
      },
    });
  });
  await page.route('**/web-api/media/recordings/recording-linked/clip', (route) =>
    route.fulfill({ status: 206, contentType: 'video/mp4', body: 'test-media' }),
  );
  await page.goto(
    '/en/recordings?recordingId=recording-linked&cameraId=site-camera-001&from=1782954000000&to=1782954010000',
  );
  const dialog = page.getByRole('dialog', { name: /Recording segment/i });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('video')).toHaveAttribute(
    'src',
    '/web-api/media/recordings/recording-linked/clip',
  );
  await expect.poll(() => listQueries.length).toBeGreaterThan(0);
  expect(
    listQueries.every(
      (query) =>
        query.get('cameraId') === 'site-camera-001' &&
        query.get('from') === '1782954000000' &&
        query.get('to') === '1782954010000',
    ),
  ).toBe(true);
});

test('shows a linked recording failure and retries without opening a different recording', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await installForensicsBrowserStubs(page);
  await mockForensicsApis(page, { accessSummary: createAccessSummary(['recording.files.read']) });
  let attempts = 0;
  await page.route('**/web-api/recordings/recording-linked', async (route) => {
    attempts += 1;
    await route.fulfill({ status: 404, json: { error: 'not found' } });
  });
  await page.goto('/en/recordings?recordingId=recording-linked');
  await expect(
    page.getByRole('alert').filter({ hasText: 'The linked recording is unavailable' }),
  ).toBeVisible();
  await expect(page.getByRole('dialog', { name: /Recording segment/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect.poll(() => attempts).toBe(2);
});
