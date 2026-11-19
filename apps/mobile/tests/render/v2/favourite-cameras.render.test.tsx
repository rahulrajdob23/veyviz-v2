import React from 'react';
import { FlatList, Pressable, StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import type { AuthSession } from '../../../src/services/veyvizPorts';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { usePins } from '../../../src/redesign-v2/live/usePins';
import { LiveGridScreen } from '../../../src/redesign-v2/live/LiveGridScreen';
import { CameraDetailScreen } from '../../../src/redesign-v2/live/CameraDetailScreen';
import { projectCameraDetail } from '../../../src/redesign-v2/live/cameraDetailProjection';
import { buildNameMaps } from '../../../src/redesign-v2/state/records';
import type { LiveCamera } from '../../../src/redesign-v2/live/liveProjection';

jest.mock('../../../src/redesign-v2/live/useLiveVideoSession', () => ({ useLiveVideoSession: () => ({ status: 'idle' }) }));
jest.mock('../../../src/redesign-v2/live/useCameraDetail', () => ({
  useCameraDetail: () => ({ status: 'ready', data: mockDetail, error: null, truncated: null, reload: jest.fn() }),
}));
jest.mock('expo-secure-store', () => ({ getItemAsync: () => Promise.resolve(null), setItemAsync: () => Promise.resolve() }));
const mockDetail = projectCameraDetail({
  cameraId: 'edge-source', camera: { id: 'registry-A', name: 'Dock A' },
  names: buildNameMaps({ cameras: [], sites: [], zones: [] }), business: null,
  alerts: [], alertsCapped: false, recordings: [], recordingsCapped: false, unavailable: [],
});
const actor = (principalId = 'person-A', tenantId = 'tenant-A'): AuthSession => ({ accessToken: 'test', principalId, tenantId });
const ok = <T,>(data: T) => ({ ok: true as const, data, meta: {} });
const failure = { ok: false as const, error: { code: 'MOBILE_LOCAL_FAILURE', message: 'Not persisted', retryable: true }, meta: {} };
function fixture() {
  const stored = new Map<string, Set<string>>();
  const key = (session: AuthSession) => `${session.tenantId}|${session.principalId}`;
  const api = {
    listPins: jest.fn(async (session: AuthSession) => ok([...stored.get(key(session)) ?? []].map((targetId) => ({ targetType: 'camera' as const, targetId })))),
    upsertPin: jest.fn(async (session: AuthSession, input: { targetType: string; targetId: string }) => {
      const ids = new Set(stored.get(key(session))); ids.add(input.targetId); stored.set(key(session), ids); return ok(input);
    }),
    deletePin: jest.fn(async (session: AuthSession, input: { targetType: string; targetId: string }) => {
      const ids = new Set(stored.get(key(session))); ids.delete(input.targetId); stored.set(key(session), ids); return ok({ deleted: true });
    }),
  };
  return { api, stored, key };
}
function tree(node: React.ReactNode, api: ReturnType<typeof fixture>['api'], session = actor()) {
  return <ThemeProvider scheme="light"><ServicesProvider value={{ api, session, activeWorkspaceId: session.tenantId, sites: [], workspaces: [], onOpenAccount: jest.fn() } as never}><ScopeProvider>{node}</ScopeProvider></ServicesProvider></ThemeProvider>;
}
function OtherProbe({ active }: { active: boolean }) {
  const pins = usePins(active);
  return <Text testID="other-pin-state">{JSON.stringify(pins.ids ? [...pins.ids] : null)}</Text>;
}
function Probe() {
  const pins = usePins();
  return <><Text testID="pin-state">{JSON.stringify({ ids: pins.ids ? [...pins.ids] : null, pending: pins.pending, error: pins.error })}</Text><Pressable accessibilityRole="button" accessibilityLabel="Toggle pin" onPress={() => pins.toggle(' registry-A ')} /><Pressable accessibilityRole="button" accessibilityLabel="Retry pin" onPress={pins.retry} /></>;
}
const camera = (id: string, name: string): LiveCamera => ({ id, resourceId: id, cameraId: 'edge-source', name, agentId: null, streamable: false, site: null, floor: null, zone: null, location: '', health: 'online' });

describe('camera favourites', () => {
  it('preserves unchanged pins across focus changes and ignores writes while inactive', async () => {
    const f = fixture();
    const session = actor();
    const observe = jest.fn();
    function FocusProbe({ active }: { active: boolean }) {
      observe(usePins(active));
      return null;
    }
    const view = render(tree(<FocusProbe active />, f.api, session));
    await waitFor(() => expect(observe.mock.lastCall?.[0].ids).toEqual(new Set()));
    const { ids, toggle } = observe.mock.lastCall![0];
    view.rerender(tree(<FocusProbe active={false} />, f.api, session));
    expect(observe.mock.lastCall?.[0].toggle).toBe(toggle);
    await act(async () => { toggle('registry-A'); });
    expect(f.api.upsertPin).not.toHaveBeenCalled();
    await act(async () => { view.rerender(tree(<FocusProbe active />, f.api, session)); });
    expect(f.api.listPins).toHaveBeenCalledTimes(2);
    expect(observe.mock.lastCall?.[0].ids).toBe(ids);
    expect(observe.mock.lastCall?.[0].toggle).toBe(toggle);
  });

  it('does not invent a favourite after a failed save, and retries the intended canonical ID', async () => {
    const f = fixture();
    f.api.upsertPin.mockImplementationOnce(async () => failure as never);
    const view = render(tree(<Probe />, f.api));
    await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('"ids":[]'));
    fireEvent.press(view.getByLabelText('Toggle pin'));
    await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('Could not confirm'));
    expect(view.getByTestId('pin-state').props.children).toContain('"ids":[]');
    expect(f.api.upsertPin).toHaveBeenCalledWith(actor(), { targetType: 'camera', targetId: 'registry-A' });
    fireEvent.press(view.getByLabelText('Retry pin'));
    await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('"ids":["registry-A"]'));
    fireEvent.press(view.getByLabelText('Toggle pin'));
    await waitFor(() => expect(f.api.deletePin).toHaveBeenCalledWith(actor(), { targetType: 'camera', targetId: 'registry-A' }));
    await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('"ids":[]'));
  });
  it('holds the previous selection during a pending save and rejects a repeated tap', async () => {
    const f = fixture();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const save = f.api.upsertPin.getMockImplementation()!;
    f.api.upsertPin.mockImplementationOnce(async (session, input) => { await wait; return save(session, input); });
    const view = render(tree(<Probe />, f.api));
    try {
      await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('"ids":[]'));
      fireEvent.press(view.getByLabelText('Toggle pin')); fireEvent.press(view.getByLabelText('Toggle pin'));
      await waitFor(() => expect(f.api.upsertPin).toHaveBeenCalledTimes(1));
      expect(view.getByTestId('pin-state').props.children).toContain('"pending":"registry-A"');
      expect(view.getByTestId('pin-state').props.children).toContain('"ids":[]');
      await act(async () => { release(); });
      await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('"ids":["registry-A"]'));
    } finally { await act(async () => { release(); }); view.unmount(); }
  });
  it('reloads the returning grid only after an in-flight detail save has committed', async () => {
    const f = fixture();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const save = f.api.upsertPin.getMockImplementation()!;
    f.api.upsertPin.mockImplementationOnce(async (session, input) => { await wait; return save(session, input); });
    const view = render(tree(<><Probe /><OtherProbe active={false} /></>, f.api));
    try {
      await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('"ids":[]'));
      fireEvent.press(view.getByLabelText('Toggle pin'));
      await waitFor(() => expect(f.api.upsertPin).toHaveBeenCalledTimes(1));
      view.rerender(tree(<><Probe /><OtherProbe active /></>, f.api));
      expect(view.getByTestId('other-pin-state').props.children).toBe('null');
      await act(async () => { release(); });
      await waitFor(() => expect(view.getByTestId('other-pin-state').props.children).toBe('["registry-A"]'));
    } finally { await act(async () => { release(); }); view.unmount(); }
  });
  it('discards a late save result after a principal/tenant switch without exposing the old pins', async () => {
    const f = fixture();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const save = f.api.upsertPin.getMockImplementation()!;
    f.api.upsertPin.mockImplementationOnce(async (session, input) => { await wait; return save(session, input); });
    const view = render(tree(<Probe />, f.api));
    try {
      await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('"ids":[]'));
      fireEvent.press(view.getByLabelText('Toggle pin'));
      await waitFor(() => expect(f.api.upsertPin).toHaveBeenCalledTimes(1));
      view.rerender(tree(<Probe />, f.api, actor('person-B', 'tenant-B')));
      await waitFor(() => expect(f.api.listPins).toHaveBeenCalledWith(actor('person-B', 'tenant-B'), { targetType: 'camera' }));
      await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('"ids":[]'));
      expect(view.getByTestId('pin-state').props.children).not.toContain('registry-A');
      await act(async () => { release(); });
      await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('"ids":[]'));
      expect(view.getByTestId('pin-state').props.children).not.toContain('registry-A');
      expect(f.stored.get('tenant-B|person-B')).toBeUndefined();
    } finally { await act(async () => { release(); }); view.unmount(); }
  });
  it('filters only currently authorized camera rows and keeps the favourite control below video', async () => {
    const f = fixture(); f.stored.set(f.key(actor()), new Set(['registry-A', 'inaccessible-camera']));
    const onOpenCamera = jest.fn();
    const view = render(tree(<LiveGridScreen state={{ status: 'ready', data: [camera('registry-A', 'Dock A'), camera('registry-B', 'Dock B')], error: null, truncated: null }} search="" onSearchChange={jest.fn()} onOpenCamera={onOpenCamera} onRetry={jest.fn()} />, f.api));
    const selected = await view.findByRole('checkbox', { name: 'Dock A. Remove from favourites' });
    expect(selected.props.accessibilityState.checked).toBe(true);
    expect(within(view.getAllByTestId('camera-preview-media-frame')[0]).queryByRole('checkbox')).toBeNull();
    expect(within(view.getAllByTestId('camera-favourite-caption')[0]).getByRole('checkbox')).toBeTruthy();
    expect(view.queryByRole('checkbox', { name: 'Show favourite cameras only' })).toBeNull();
    fireEvent.press(view.getByRole('button', { name: 'Filter cameras' }));
    const toggle = view.getByRole('checkbox', { name: 'Show favourite cameras only' });
    expect(toggle.props.accessibilityHint).toBe('Favourites are saved on this device.');
    expect(StyleSheet.flatten(toggle.props.style).minHeight).toBe(48);
    expect(view.queryByText('Favourites are saved on this device.')).toBeNull();
    expect(view.queryByText('Favourites in this scope, saved on this device.')).toBeNull();
    fireEvent.press(view.getByRole('checkbox', { name: 'Show favourite cameras only' }));
    expect(view.getByText('Favourites in this scope, saved on this device.')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    const rows = view.UNSAFE_getByType(FlatList).props.data;
    const cameras = rows.filter((row: { kind: string }) => row.kind === 'tiles').flatMap((row: { cameras: LiveCamera[] }) => row.cameras);
    expect(cameras.map((row: LiveCamera) => row.resourceId)).toEqual(['registry-A']);
    expect(view.getByTestId('live-filter-active-dot')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Filter cameras. Filter is active' }));
    expect(view.getByRole('checkbox', { name: 'Show favourite cameras only' }).props.accessibilityState.checked).toBe(true);
    fireEvent.press(view.getByRole('button', { name: 'Clear all filters' }));
    expect(view.queryByText('Favourites in this scope, saved on this device.')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    expect(view.queryByText('Favourites are saved on this device.')).toBeNull();
    const restored = view.UNSAFE_getByType(FlatList).props.data
      .filter((row: { kind: string }) => row.kind === 'tiles')
      .flatMap((row: { cameras: LiveCamera[] }) => row.cameras);
    expect(restored.map((row: LiveCamera) => row.resourceId)).toEqual(['registry-A', 'registry-B']);
    expect(onOpenCamera).not.toHaveBeenCalled();
  });
  it('saves a compact grid favourite independently and preserves location while favourites narrow the scope', async () => {
    const f = fixture();
    const open = jest.fn();
    const dock = { ...camera('registry-A', 'Dock A'), site: 'Warehouse', floor: 'Level 2', zone: 'North bay' };
    const view = render(tree(<LiveGridScreen state={{ status: 'ready', data: [dock], error: null, truncated: null }}
      search="" onSearchChange={jest.fn()} onOpenCamera={open} onRetry={jest.fn()} />, f.api));
    fireEvent.press(await view.findByRole('checkbox', { name: 'Dock A. Add to favourites' }));
    await waitFor(() => expect(f.api.upsertPin).toHaveBeenCalledWith(actor(), { targetType: 'camera', targetId: 'registry-A' }));
    await view.findByRole('checkbox', { name: 'Dock A. Remove from favourites' });
    expect(open).not.toHaveBeenCalled();
    fireEvent.press(view.getByRole('button', { name: 'Filter cameras' }));
    fireEvent.press(view.getByRole('checkbox', { name: 'Show favourite cameras only' }));
    fireEvent.press(view.getByRole('button', { name: 'Apply filters' }));
    expect(view.getByText('Level 2 · North bay · Warehouse')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: /Dock A.*Warehouse.*Level 2.*North bay/ }));
    expect(open).toHaveBeenCalledWith(dock);
    expect(f.api.upsertPin).toHaveBeenCalledTimes(1);
  });
  it('binds detail favourite writes to its freshly resolved registry ID, not the Live source alias', async () => {
    const f = fixture();
    const view = render(tree(<CameraDetailScreen cameraId="edge-source" onBack={jest.fn()} onOpenLive={jest.fn()} onOpenRecording={jest.fn()} />, f.api));
    fireEvent.press(await view.findByRole('checkbox', { name: 'Dock A. Add to favourites' }));
    await waitFor(() => expect(f.api.upsertPin).toHaveBeenCalledWith(actor(), { targetType: 'camera', targetId: 'registry-A' }));
    expect(mockDetail.resourceId).toBe('registry-A');
    expect(await view.findByRole('checkbox', { name: 'Dock A. Remove from favourites' })).toBeTruthy();
  });
  it.each([['person-B', 'tenant-A'], ['person-A', 'tenant-B']])('rekeys pins for principal %s / tenant %s', async (principal, tenant) => {
    const f = fixture(); f.stored.set(f.key(actor()), new Set(['registry-A']));
    const view = render(tree(<Probe />, f.api));
    await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('registry-A'));
    view.rerender(tree(<Probe />, f.api, actor(principal, tenant)));
    expect(view.getByTestId('pin-state').props.children).not.toContain('registry-A');
    await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('"ids":[]'));
  });
  it('marks selection unknown when save commits but confirmation fails, then retries idempotently', async () => {
    const f = fixture();
    const view = render(tree(<Probe />, f.api));
    await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('"ids":[]'));
    f.api.listPins.mockImplementationOnce(async () => failure as never);
    fireEvent.press(view.getByLabelText('Toggle pin'));
    await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('Could not confirm'));
    expect(view.getByTestId('pin-state').props.children).toContain('"ids":null');
    expect(f.stored.get(f.key(actor()))?.has('registry-A')).toBe(true);
    fireEvent.press(view.getByLabelText('Retry pin'));
    await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('"ids":["registry-A"]'));
    expect(f.api.deletePin).not.toHaveBeenCalled();
  });
  it('exposes a retryable unavailable state for malformed pin rows instead of claiming an empty selection', async () => {
    const f = fixture(); f.api.listPins.mockImplementationOnce(async () => ok([{ targetType: 'camera', targetId: '' }]));
    const view = render(tree(<Probe />, f.api));
    await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('Could not load'));
    expect(view.getByTestId('pin-state').props.children).toContain('"ids":null');
    fireEvent.press(view.getByLabelText('Retry pin'));
    await waitFor(() => expect(view.getByTestId('pin-state').props.children).toContain('"ids":[]'));
  });
});
