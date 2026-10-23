import { buildGlobalSiteHref, buildGlobalSiteSearch, resolveGlobalSiteId, useFiltersStore } from './filters';

it('carries URL-first site scope in ordinary navigation and cold/new-tab destinations', () => {
  const siteId = resolveGlobalSiteId('site-b', 'stale-site-a');
  expect(buildGlobalSiteHref('/recordings', siteId)).toBe('/recordings?siteId=site-b');
  expect(buildGlobalSiteHref('/forensics?cameraId=cam&from=10#results', siteId))
    .toBe('/forensics?cameraId=cam&from=10&siteId=site-b#results');
  expect(buildGlobalSiteHref('/', 'all')).toBe('/?siteId=all');
  expect(buildGlobalSiteHref('/recordings?siteId=all#player', siteId))
    .toBe('/recordings?siteId=all#player');
  expect(buildGlobalSiteHref('/recordings?site=site-c&cameraId=cam-c', siteId))
    .toBe('/recordings?site=site-c&cameraId=cam-c');
  expect(buildGlobalSiteHref('/analytics', 'site / b')).toBe('/analytics?siteId=site%20%2F%20b');
  expect(buildGlobalSiteHref('/alerts', siteId)).toBe('/alerts');
});

it.each(['/login', '/register?next=%2Frecordings', '/logout', '/ar/login', '/auth/callback',
  'https://example.test/recordings', '//example.test/recordings', 'mailto:help@example.test'])(
  'leaves auth and external navigation unchanged: %s', (href) => {
    expect(buildGlobalSiteHref(href, 'site-b')).toBe(href);
  },
);

it('uses an explicit URL site including all before remembered scope', () => {
  expect(resolveGlobalSiteId('site-b', 'site-a')).toBe('site-b');
  expect(resolveGlobalSiteId('all', 'site-a')).toBe('all');
  expect(resolveGlobalSiteId(null, 'site-a')).toBe('site-a');
  expect(resolveGlobalSiteId('', 'site-a')).toBe('all');
});

it('changes only site and incompatible coordinates while preserving the time window', () => {
  const params = new URLSearchParams(buildGlobalSiteSearch(
    'site=old&cameraId=cam&floorId=f&zoneId=z&recordingId=r&alertId=a&searchId=s&ruleId=q&page=9&cursor=c&from=10&to=20&severity=high', 'site-b',
  ));
  expect(Object.fromEntries(params)).toEqual({ siteId: 'site-b', from: '10', to: '20', severity: 'high' });
});

it('honors a drawing guard and does not let an old cleanup remove a newer guard', () => {
  const state = useFiltersStore.getState();
  state.setSiteId('site-a');
  const releaseOld = state.registerSiteChangeGuard(() => true);
  const deny = jest.fn(() => false);
  const releaseNew = state.registerSiteChangeGuard(deny);
  releaseOld();
  expect(state.requestSiteChange('site-b')).toBe(false);
  expect(useFiltersStore.getState().siteId).toBe('site-a');
  releaseNew();
  expect(state.requestSiteChange('site-b')).toBe(true);
  expect(useFiltersStore.getState().siteId).toBe('site-b');
  state.resetSiteFilter();
});
