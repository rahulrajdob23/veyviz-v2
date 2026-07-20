import { cameraCustomerStatus, dashboardCountPresentation, exactCameraTimeIntent, topologyDisplayLocation } from '../../src/native/presenters/cameraNavigationPresentation';

describe('camera and exact navigation presentation', () => {
  it.each([
    [{ registration: 'registered', agentConnected: true, sourceAvailable: true }, 'online'],
    [{ registration: 'registered', agentConnected: false, sourceAvailable: true }, 'offline'],
    [{ registration: 'registered', agentConnected: true, sourceAvailable: false }, 'offline'],
    [{ registration: 'unregistered' }, 'unavailable'],
    [{ registration: 'unknown' }, 'unknown'],
    [{ registration: 'registered' }, 'unknown'],
  ] as const)('maps independent status facts without fabricating degraded (%j)', (input, expected) => {
    expect(cameraCustomerStatus(input)).toBe(expected);
  });

  it('uses human topology names and never falls back to identifiers', () => {
    expect(topologyDisplayLocation({ siteName: 'Pukalakkatt', floorName: 'First floor', zoneName: 'Stairs' })).toBe('Pukalakkatt ? First floor ? Stairs');
    expect(topologyDisplayLocation({})).toBe('Location unavailable');
  });

  it('preserves exact camera, site, time, and recording intents', () => {
    const intent = exactCameraTimeIntent({ cameraResourceId: 'camera-resource-1', siteId: 'site-1', from: '2026-07-20T10:00:00Z', to: '2026-07-20T11:00:00Z', recordingId: 'recording-1' });
    expect(intent).toEqual({ cameraResourceId: 'camera-resource-1', siteId: 'site-1', from: '2026-07-20T10:00:00Z', to: '2026-07-20T11:00:00Z', recordingId: 'recording-1' });
    expect(() => exactCameraTimeIntent({ cameraResourceId: ' ', from: '2026-07-20T10:00:00Z' })).toThrow('camera_resource_id_required');
    expect(() => exactCameraTimeIntent({ cameraResourceId: 'c1', from: '2026-07-20T12:00:00Z', to: '2026-07-20T11:00:00Z' })).toThrow('camera_time_window_invalid');
  });

  it('keeps total, returned, and displayed counters distinct', () => {
    expect(dashboardCountPresentation({ total: 50, returned: 12, displayed: 2, noun: 'cameras' })).toEqual({ total: 50, returned: 12, displayed: 2, label: '2 displayed ? 12 returned ? 50 cameras total' });
    expect(dashboardCountPresentation({ returned: 7, displayed: 2, noun: 'incidents' }).label).toBe('2 displayed ? 7 returned ? total unavailable');
  });
});
