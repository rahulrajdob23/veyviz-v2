import { cameraIdentity, resolveAlertScopeCameraIds, type AlertScopeCameraOption } from './alert-scope-picker';

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

const cameras: AlertScopeCameraOption[] = [
  { id: 'edge-a-replay', cameraId: 'replay', name: 'A', agentId: 'edge-a', siteId: 'site-a' },
  { id: 'edge-b-replay', cameraId: 'replay', name: 'B', agentId: 'edge-b', siteId: 'site-b' },
];

describe('alert scope canonical camera identity', () => {
  it('uses the registry ID for newly selected camera options', () => {
    expect(cameraIdentity(cameras[0])).toBe('edge-a-replay');
  });
  it('migrates a legacy selection only through its saved site and agent inventory', () => {
    expect(resolveAlertScopeCameraIds({ cameraIds: ['replay'], siteIds: ['site-a'], agentIds: ['edge-a'] }, cameras))
      .toEqual({ scope: { cameraIds: ['edge-a-replay'], siteIds: ['site-a'], agentIds: ['edge-a'] }, unresolved: false });
  });

  it('retains ambiguous legacy restrictions and refuses saving them', () => {
    expect(resolveAlertScopeCameraIds({ cameraIds: ['replay'] }, cameras))
      .toEqual({ scope: { cameraIds: ['replay'] }, unresolved: true });
  });

  it('does not turn missing or out-of-scope camera selections into all cameras', () => {
    for (const cameraIds of [['missing'], ['edge-b-replay']]) {
      const scope = { cameraIds, siteIds: ['site-a'] };
      expect(resolveAlertScopeCameraIds(scope, cameras)).toEqual({ scope, unresolved: true });
    }
  });

  it('preserves canonical IDs and narrows a unique legacy alias without altering other filters', () => {
    const scope = { cameraIds: ['edge-a-replay'], agentIds: ['edge-a'], zoneIds: ['entrance'] };
    expect(resolveAlertScopeCameraIds(scope, [{ ...cameras[0], zoneId: 'entrance' }]))
      .toEqual({ scope, unresolved: false });
    expect(resolveAlertScopeCameraIds({ cameraIds: ['replay'] }, [cameras[0]]))
      .toEqual({ scope: { cameraIds: ['edge-a-replay'] }, unresolved: false });
  });

  it('does not reinterpret a canonical ID as another camera legacy alias', () => {
    expect(resolveAlertScopeCameraIds({ cameraIds: ['edge-a-replay'] },
      [...cameras, { id: 'third', cameraId: 'edge-a-replay', name: 'Third' }]))
      .toEqual({ scope: { cameraIds: ['edge-a-replay'] }, unresolved: false });
  });
});
