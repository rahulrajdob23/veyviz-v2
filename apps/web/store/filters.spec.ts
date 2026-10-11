import { buildGlobalSiteSearch, resolveGlobalSiteId, useFiltersStore } from './filters';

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
