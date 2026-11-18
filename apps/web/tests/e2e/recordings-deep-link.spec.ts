import { expect, test } from '@playwright/test';
import { seedLocalSession } from './helpers/local-auth';
import { catalogItem, catalogMeta } from '../../components/recordings/catalog-test-data';
import {
  createAccessSummary,
  installForensicsBrowserStubs,
  mockForensicsApis,
} from './helpers/forensics-fixtures';

test.use({ serviceWorkers: 'block' });
const readPermissions = ['recording.files.read', 'camera.registry.read', 'topology.sites.read', 'topology.agents.read', 'topology.zones.read'];
const emptyPage = { data: [], meta: { ...catalogMeta, ownerTotals: { recordings: 0, alerts: 0 }, hasNextPage: false, nextCursor: null } };

test('opens the empty Video Player through its tab and returns to the same filtered directory', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  await installForensicsBrowserStubs(page);
  await mockForensicsApis(page, { accessSummary: createAccessSummary(readPermissions) });
  await page.route(/\/web-api\/recording-catalog\?.*$/, route => route.fulfill({ json: emptyPage }));
  await page.goto('/en/recordings?siteId=site-1&kind=continuous');
  await expect(page.locator('#recordings-site')).toHaveCount(0);
  const player = page.getByRole('button', { name: '2. Video Player', exact: true });
  await expect(player).toBeEnabled();
  await player.click();
  await expect(player).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('Choose a recording from the directory.')).toBeVisible();
  await expect(page.locator('video')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to Recordings Directory', exact: true }).click();
  await expect(page.getByRole('button', { name: /Recordings Directory/ })).toHaveAttribute('aria-current', 'page');
  expect(new URL(page.url()).searchParams.get('siteId')).toBe('site-1');
  expect(new URL(page.url()).searchParams.get('kind')).toBe('continuous');
});

test('opens an exact recording outside the list page and preserves camera/time scope', async ({
  page,
}) => {
  await seedLocalSession(page.context(), 'admin');
  await installForensicsBrowserStubs(page);
  await mockForensicsApis(page, { accessSummary: createAccessSummary(readPermissions) });
  const listQueries: URLSearchParams[] = [];
  await page.route(/\/web-api\/recording-catalog\?.*$/, async (route) => {
    listQueries.push(new URL(route.request().url()).searchParams);
    await route.fulfill({ json: emptyPage });
  });
  await page.route('**/web-api/recording-catalog/recordings/recording-linked', async (route) => {
    await route.fulfill({
      json: {
        item: catalogItem({ id: 'recording-linked', cameraId: 'site-camera-001', siteId: null,
          capture: { from: 1782954000000, to: 1782954010000 }, sortAt: 1782954000000, actions: { export: false, delete: false } }),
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
  await expect(dialog.locator('video')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Play recording', exact: true }).click();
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
  await mockForensicsApis(page, { accessSummary: createAccessSummary(readPermissions) });
  let attempts = 0;
  await page.route('**/web-api/recording-catalog/recordings/recording-linked', async (route) => {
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

test('uses one global site and drops incompatible camera scope when the header changes', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin');
  await installForensicsBrowserStubs(page);
  await mockForensicsApis(page, { accessSummary: createAccessSummary(readPermissions) });
  const queries: URLSearchParams[] = [];
  let releaseOld: (() => void) | undefined;
  const oldResponse = new Promise<void>((resolve) => { releaseOld = resolve; });
  await page.route(/\/web-api\/recording-catalog\?.*$/, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    queries.push(query);
    if (query.get('siteId') === 'site-1') await oldResponse;
    await route.fulfill({ json: emptyPage }).catch(() => undefined);
  });
  await page.goto('/en/recordings?siteId=site-1&cameraId=cam-entrance&floorId=floor-1&zoneId=zone-1&from=0&to=2000');
  await expect(page.getByRole('combobox', { name: 'HQ', exact: true })).toBeVisible();
  await expect(page.locator('#recordings-site')).toHaveCount(0);
  await expect.poll(() => queries.some((query) => query.get('siteId') === 'site-1' && query.get('cameraId') === 'cam-entrance'
    && query.get('floorId') === 'floor-1' && query.get('zoneId') === 'zone-1' && query.get('from') === '0')).toBe(true);
  await page.getByRole('combobox', { name: 'HQ', exact: true }).click();
  await page.getByRole('option', { name: 'Annex', exact: true }).click();
  await expect.poll(() => queries.some((query) => query.get('siteId') === 'site-2' && !query.has('cameraId') && !query.has('floorId') && !query.has('zoneId'))).toBe(true);
  releaseOld?.();
  await expect(page.getByRole('combobox', { name: 'Annex', exact: true })).toBeVisible();
  const url = new URL(page.url());
  expect(url.searchParams.get('siteId')).toBe('site-2');
  for (const key of ['cameraId', 'floorId', 'zoneId']) expect(url.searchParams.has(key)).toBe(false);
  expect(url.searchParams.get('from')).toBe('0');
  expect(url.searchParams.get('to')).toBe('2000');
  await expect(page.getByText('Annex Camera', { exact: true })).toBeVisible();
  await expect(page.getByText('Entrance Camera', { exact: true })).toHaveCount(0);
});

for (const locale of ['en', 'ar'] as const) {
  test(`${locale} recording details preserve resource names and safely label deleted resources`, async ({ page }) => {
    await seedLocalSession(page.context(), 'admin');
    await installForensicsBrowserStubs(page);
    await mockForensicsApis(page, { accessSummary: createAccessSummary(readPermissions) });
    let named = true;
    await page.route('**/web-api/recording-catalog/recordings/operator-name-proof', route => route.fulfill({ json: { item: catalogItem({
      id: 'operator-name-proof', cameraId: 'raw-private-camera', siteId: null, floorId: 'raw-private-floor', zoneId: 'raw-private-zone',
      cameraName: named ? 'North-East Gate' : null, capture: { from: 1782954000000, to: 1782954010000 }, sortAt: 1782954000000,
      media: { owner: 'recordings', sourceId: 'operator-name-proof', thumbnail: false, playback: false }, actions: { export: false, delete: false },
    }) } }));
    await page.route('**/web-api/agents*', route => route.fulfill({ json: { data: [{ id: 'raw-private-floor', name: named ? 'Floor-A' : undefined, siteId: 'site-1' }] } }));
    await page.route('**/web-api/zones*', route => route.fulfill({ json: { data: [{ id: 'raw-private-zone', name: named ? 'Entry-West' : undefined }] } }));
    await page.goto(`/${locale}/recordings?recordingId=operator-name-proof`);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('North-East Gate');
    await expect(dialog).toContainText('Floor-A');
    await expect(dialog).toContainText('Entry-West');
    await expect(dialog).not.toContainText(/raw-private-(camera|floor|zone)/);
    named = false;
    await page.reload();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(locale === 'ar' ? 'اسم الكاميرا غير متاح' : 'Camera name unavailable');
    await expect(dialog).toContainText(locale === 'ar' ? 'اسم الطابق غير متاح' : 'Floor name unavailable');
    await expect(dialog).toContainText(locale === 'ar' ? 'اسم المنطقة غير متاح' : 'Zone name unavailable');
    await expect(dialog).not.toContainText(/raw-private-(camera|floor|zone)/);
  });
}
