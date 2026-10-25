import { expect, test } from '@playwright/test';
import { seedLocalSession } from '@/tests/e2e/helpers/local-auth';
import { mockWorkspaceApis, workspaceEventTime } from '@/tests/e2e/helpers/alerts-workspace-fixture';

test.use({ serviceWorkers: 'block' });

test('explicit Dashboard scopes override remembered state; unscoped entry restores this session scope', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin'); await mockWorkspaceApis(page);
  await page.goto('/en/alerts?siteId=kgf-studio&severity=critical');
  await expect(page.getByTestId('alerts-site-scope')).toContainText('Kgf Studio');
  await expect(page.getByRole('button', { name: 'critical alerts', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('veyviz:alerts:last-url:v2:')))).toBe(true);
  const remembered = await page.evaluate(() => Object.keys(localStorage).find((key) => key.startsWith('veyviz:alerts:last-url:v2:')));
  expect(remembered).toBeTruthy();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), remembered!)).toContain('siteId=kgf-studio');
  await page.evaluate((key) => localStorage.setItem(key, 'siteId=kgf-studio&severity=high'), remembered!);
  await page.goto('/en/alerts');
  await expect.poll(() => new URL(page.url()).searchParams.get('severity')).toBe('high');
  await page.goto('/en/alerts?siteId=kgf-studio&severity=critical');
  await expect.poll(() => new URL(page.url()).searchParams.get('severity')).toBe('critical');
  await expect(page.getByRole('button', { name: 'critical alerts', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('an unknown site stays restricted through history and reload, and can be replaced from the location catalogue', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin'); const { requests } = await mockWorkspaceApis(page);
  await page.setViewportSize({ width: 1707, height: 880 });
  await page.goto('/en/alerts?siteId=site-unavailable&severity=critical');
  await expect(page.getByRole('alert')).toContainText('site-unavailable');
  await expect(page.getByTestId('alert-row-event-entrance')).toHaveCount(0);
  expect(requests).toHaveLength(0);
  await page.getByRole('button', { name: /^All \d+ →$/ }).click();
  await page.getByRole('dialog', { name: 'All Permitted Locations' }).getByRole('button').filter({ hasText: 'Kgf Studio' }).first().click();
  await expect.poll(() => new URL(page.url()).searchParams.get('siteId')).toBe('kgf-studio');
  await expect(page.getByTestId('alerts-site-scope')).toContainText('Kgf Studio');
  expect(new URL(page.url()).searchParams.get('severity')).toBe('critical');
  await page.goBack();
  await expect(page.getByRole('alert')).toContainText('site-unavailable');
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('site-unavailable');
  expect(new URL(page.url()).searchParams.get('siteId')).toBe('site-unavailable');
});

test('Analytics navigation retains its actual event-time window and overrides remembered Alerts filters', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin'); const { json, requests } = await mockWorkspaceApis(page);
  await page.route('**/web-api/analytics/infrastructure*', (route) => route.fulfill(json({ floors: 1, stores: 0, storesPerFloor: 0, alertsByFloor: [], alertsByZone: [] })));
  await page.route('**/web-api/analytics/queue-breaches*', (route) => route.fulfill({ status: 403, contentType: 'application/json', body: '{}' }));
  await page.route('**/web-api/analytics/operator-facts*', (route) => route.fulfill({ status: 403, contentType: 'application/json', body: '{}' }));
  await page.setViewportSize({ width: 1707, height: 880 });
  await page.goto('/en/analytics');
  await page.getByRole('combobox').filter({ hasText: 'All sites' }).click();
  await page.getByRole('option', { name: 'Kgf Studio', exact: true }).click();
  await page.getByRole('button', { name: 'Ground Floor', exact: true }).click();
  await page.getByRole('button', { name: 'Operational', exact: true }).click();
  const link = page.getByRole('link', { name: 'Open Alerts', exact: true });
  await expect(link).toHaveAttribute('title', /separate from the aggregate count/);
  const target = new URL((await link.getAttribute('href'))!, page.url());
  for (const [key, value] of Object.entries({ siteId: 'kgf-studio', floorId: 'ground-floor', category: 'operational', view: 'incidents', timeBasis: 'detection_event_time' })) expect(target.searchParams.get(key)).toBe(value);
  await link.click();
  await expect(page.getByTestId('alerts-site-scope')).toContainText('Kgf Studio');
  for (const key of ['siteId', 'floorId', 'category', 'timeBasis', 'from', 'to']) expect(new URL(page.url()).searchParams.get(key)).toBe(target.searchParams.get(key));
  await expect.poll(() => requests.some((url) => url.searchParams.get('timeBasis') === 'detection_event_time')).toBe(true);
  const request = requests.find((url) => url.searchParams.get('timeBasis') === 'detection_event_time')!;
  expect(request.searchParams.get('from')).toBe(target.searchParams.get('from'));
  expect(request.searchParams.get('to')).toBe(target.searchParams.get('to'));
});

test('registry and camera aliases resolve one named catalogue entry without broadening the request', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin'); const { requests } = await mockWorkspaceApis(page);
  await page.setViewportSize({ width: 1707, height: 880 });
  await page.goto('/en/alerts?cameraId=cam-05');
  await expect(page.getByTestId('alerts-site-scope')).toContainText('Main Gate Camera');
  await expect.poll(() => requests.some((url) => url.searchParams.get('cameraId') === 'registry-cam-05')).toBe(true);
  expect(new URL(page.url()).searchParams.get('cameraId')).toBe('cam-05');
  await page.getByRole('button', { name: /^All \d+ →$/ }).click();
  const catalogue = page.getByRole('dialog', { name: 'All Permitted Locations' });
  await expect(catalogue.getByRole('button').filter({ hasText: 'Main Gate Camera' })).toHaveCount(1);
  await catalogue.getByRole('button').filter({ hasText: 'Main Gate Camera' }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('topologyId')).toBe('registry-cam-05');
  await page.reload();
  await expect(page.getByTestId('alerts-site-scope')).toContainText('Main Gate Camera');
});

test('an unavailable camera stays in the URL, reports an error, and never displays another camera incident', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin'); const { requests } = await mockWorkspaceApis(page);
  await page.goto('/en/alerts?cameraId=camera-from-another-site');
  await expect(page.getByRole('alert')).toContainText('camera-from-another-site');
  expect(new URL(page.url()).searchParams.get('cameraId')).toBe('camera-from-another-site');
  await expect(page.getByTestId('alert-row-event-entrance')).toHaveCount(0);
  expect(requests).toHaveLength(0);
});

test('cursor loading binds to the established window, deduplicates incidents, and facet history survives back/forward', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin'); const { requests } = await mockWorkspaceApis(page);
  await page.setViewportSize({ width: 1707, height: 880 });
  await page.goto(`/en/alerts?category=operational&severity=critical&siteId=kgf-studio&cameraId=cam-05&type=queue_threshold_exceeded&from=${workspaceEventTime - 3_600_000}&to=${workspaceEventTime + 3_600_000}&query=Gate`);
  await expect(page.getByTestId('alert-row-event-entrance')).toBeVisible();
  await page.getByRole('button', { name: 'Load more incidents' }).click();
  await expect.poll(() => requests.some((url) => url.searchParams.has('cursor'))).toBe(true);
  const next = requests.find((url) => url.searchParams.has('cursor'))!;
  expect(next.searchParams.get('cursor')).toBe('owned-next-cursor');
  expect(next.searchParams.get('from')).toBe(String(workspaceEventTime - 3_600_000));
  expect(next.searchParams.get('to')).toBe(String(workspaceEventTime + 3_600_000));
  expect(next.searchParams.get('pagination')).toBe('cursor');
  expect(next.searchParams.has('page')).toBe(false);
  await expect(page.getByTestId('alert-row-event-entrance')).toHaveCount(1);
  await page.getByRole('button', { name: 'high alerts', exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('severity')).toBe('high');
  await page.goBack(); await expect.poll(() => new URL(page.url()).searchParams.get('severity')).toBe('critical');
  await page.goForward(); await expect.poll(() => new URL(page.url()).searchParams.get('severity')).toBe('high');
  await page.reload(); await expect(page.getByRole('button', { name: 'high alerts', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('inspector links keep filter context and the exact source-event recording window', async ({ page }) => {
  await seedLocalSession(page.context(), 'admin'); await mockWorkspaceApis(page);
  await page.setViewportSize({ width: 1707, height: 880 });
  await page.goto(`/en/alerts?category=operational&severity=critical&siteId=kgf-studio&cameraId=cam-05&type=queue_threshold_exceeded&from=${workspaceEventTime - 3_600_000}&to=${workspaceEventTime + 3_600_000}&query=Gate`);
  await page.getByTestId('alert-row-event-entrance').click();
  const inspector = page.getByTestId('alerts-inspector'); await expect(inspector).toBeVisible();
  const cameraUrl = new URL((await inspector.getByRole('link', { name: 'Open Live Feed', exact: true }).getAttribute('href'))!, page.url());
  const recordingUrl = new URL((await inspector.getByRole('link', { name: 'Find recording near this alert' }).getAttribute('href'))!, page.url());
  const ruleUrl = new URL((await inspector.getByRole('link', { name: 'Gate queue rule', exact: true }).getAttribute('href'))!, page.url());
  expect(cameraUrl.searchParams.get('cameraId')).toBe('cam-05'); expect(cameraUrl.searchParams.get('siteId')).toBe('kgf-studio');
  for (const [key, value] of Object.entries({ category: 'operational', severity: 'critical', siteId: 'kgf-studio', cameraId: 'cam-05', type: 'queue_threshold_exceeded', query: 'Gate', from: String(workspaceEventTime - 90_000), to: String(workspaceEventTime + 90_000) })) expect(recordingUrl.searchParams.get(key)).toBe(value);
  expect(ruleUrl.searchParams.get('ruleId')).toBe('queue-rule'); expect(ruleUrl.searchParams.get('siteId')).toBe('kgf-studio');
});
