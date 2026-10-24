import { useEffect } from 'react';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useAlertsStream } from '@/store/alertsStream';
import AlertsStreamConnector from './alerts-stream-connector';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';

jest.mock('react', () => ({ useEffect: jest.fn() }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: jest.fn() }));
jest.mock('@/store/alertsStream', () => ({ useAlertsStream: jest.fn() }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: jest.fn() }));

describe('alerts stream ticket access', () => {
  const connect = jest.fn();
  const disconnect = jest.fn();
  let cleanup: (() => void) | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    cleanup = undefined;
    jest.mocked(useAuthenticatedScope).mockReturnValue('tenant:actor:session-a');
    jest.mocked(useEffect).mockImplementation(effect => { cleanup = effect() ?? undefined; });
    (useAlertsStream as unknown as jest.Mock).mockImplementation(selector => selector({ connect, disconnect }));
  });

  it.each([
    { loading: true, permissions: ['ws.tickets.execute'], scopedPermissions: [] },
    { loading: false, permissions: ['camera.streams.read'], scopedPermissions: [] },
    { loading: false, permissions: [], scopedPermissions: ['ws.tickets.execute'] },
  ])('does not subscribe without settled direct ticket access: %j', state => {
    jest.mocked(useEffectiveAccess).mockReturnValue({ loading: state.loading, error: null, access: {
      principalType: 'user', principalIds: ['fixture'], roles: ['viewer'],
      permissions: state.permissions, scopedPermissions: state.scopedPermissions,
    } });
    AlertsStreamConnector();
    expect(connect).not.toHaveBeenCalled();
    expect(disconnect).not.toHaveBeenCalled();
    expect(cleanup).toBeUndefined();
  });

  it('subscribes with direct ticket access and releases only its own subscription', () => {
    jest.mocked(useEffectiveAccess).mockReturnValue({ loading: false, error: null, access: {
      principalType: 'user', principalIds: ['fixture'], roles: ['viewer'],
      permissions: ['ws.tickets.execute'], scopedPermissions: [],
    } });
    AlertsStreamConnector();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledWith('tenant:actor:session-a');
    cleanup?.();
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(disconnect).toHaveBeenCalledWith('tenant:actor:session-a');
  });

  it('does not connect while authenticated identity is unresolved', () => {
    jest.mocked(useAuthenticatedScope).mockReturnValue(null);
    jest.mocked(useEffectiveAccess).mockReturnValue({ loading: false, error: null, access: {
      principalType: 'user', principalIds: ['fixture'], roles: ['viewer'],
      permissions: ['ws.tickets.execute'], scopedPermissions: [],
    } });
    AlertsStreamConnector();
    expect(connect).not.toHaveBeenCalled();
  });
});
