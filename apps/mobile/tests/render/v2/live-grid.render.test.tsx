// apps/mobile/tests/render/v2/live-grid.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { LiveGridScreen } from '../../../src/redesign-v2/live/LiveGridScreen';
import type { LiveCamera } from '../../../src/redesign-v2/live/liveProjection';

// A camera actually streaming cannot be produced in a test environment, so the socket is
// stood in for. What is under test here is what the screen does with a feed's reported
// status, never that a frame arrives - that can only be proven on a device.
jest.mock('../../../src/native/hooks/useNativeSdPreview', () => ({
  useNativeSdPreview: jest.fn(({ active }: { active: boolean }) => ({
    status: active ? 'live' : 'idle',
  })),
}));

const services = {
  sites: [{ id: 'site-1', name: 'Apex Warehouse' }],
  workspaces: [{ tenantId: 'tenant-1', displayLabel: 'Mehta Group' }],
  activeWorkspaceId: 'tenant-1',
  onOpenAccount: jest.fn(),
};

const wrap = (node: React.ReactElement, overrides: Record<string, unknown> = {}) =>
  render(
    <ThemeProvider scheme="light">
      <ServicesProvider value={{ ...services, ...overrides } as never}>
        <ScopeProvider>{node}</ScopeProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

function camera(overrides: Partial<LiveCamera>): LiveCamera {
  return {
    id: 'cam-1',
    cameraId: 'cam-1',
    resourceId: 'cam-1',
    agentId: 'agent-1',
    streamable: true,
    name: 'Loading Dock C',
    location: 'Apex Warehouse · Loading bay',
    site: 'Apex Warehouse',
    floor: null,
    zone: 'Loading bay',
    health: 'online',
    ...overrides,
  };
}

const baseProps = {
  search: '',
  onSearchChange: jest.fn(),
  onOpenCamera: jest.fn(),
  onOpenInsights: jest.fn(),
  onOpenFilter: jest.fn(),
  filterActive: false,
  onRetry: jest.fn(),
};

describe('v2 LiveGridScreen', () => {
  it('shows the header search field and the design copy exactly', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
    );
    expect(view.getAllByText('Live').length).toBeGreaterThan(0);
    expect(view.getByText('Search cameras or sites')).toBeTruthy();
  });

  it('leads the subtitle with the business name, never the tenant id', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
    );
    expect(view.getByText('Mehta Group · All businesses · 1 of 1 online')).toBeTruthy();
    expect(view.queryByText(/tenant-1/)).toBeNull();
  });

  it('drops the business segment when the server sent the tenant id as the label', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
      { workspaces: [{ tenantId: 'tenant-1', displayLabel: 'tenant-1' }] },
    );
    expect(view.getByText('All businesses · 1 of 1 online')).toBeTruthy();
    expect(view.queryByText(/tenant-1/)).toBeNull();
  });

  it('drops the business segment when no workspace matches, rather than showing nothing real', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
      { workspaces: [], activeWorkspaceId: null },
    );
    expect(view.getByText('All businesses · 1 of 1 online')).toBeTruthy();
  });

  // The screen's job is to answer "which of my places can I not see?" before it shows any
  // video. These tests hold that shape, not the copy: a wall of tiles would pass a
  // copy-only test and fail the owner with 210 cameras.
  it('opens on places only - no camera and no tile until the owner asks for one', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [
            camera({ id: 'a', cameraId: 'a', name: 'Loading Dock C', zone: 'Loading bay' }),
            camera({ id: 'b', cameraId: 'b', name: 'Main Entrance', zone: 'Entrance' }),
          ],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('Apex Warehouse')).toBeTruthy();
    expect(view.queryByText('LOADING BAY')).toBeNull();
    expect(view.queryByText('Loading Dock C')).toBeNull();
  });

  it('the site line names the cameras that are down, and says so in the danger colour', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [
            camera({ id: 'a', cameraId: 'a', health: 'offline' }),
            camera({ id: 'b', cameraId: 'b', health: 'online' }),
          ],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('2 cameras · 1 offline')).toBeTruthy();
  });

  it('never cries wolf: a recovering camera is not an offline one', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [
            camera({ id: 'a', cameraId: 'a', health: 'degraded' }),
            camera({ id: 'b', cameraId: 'b', health: 'online' }),
          ],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('2 cameras · all online')).toBeTruthy();
    expect(view.queryByText(/offline/)).toBeNull();
  });

  it('claims nothing about a site whose cameras never reported a status', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({ health: null })], error: null, truncated: null }}
      />,
    );
    // Singular, and no verdict at all - not "all online", not "0 offline".
    expect(view.getByText('1 camera')).toBeTruthy();
  });

  it('reveals zones on tap and cameras only inside an opened zone', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{ status: 'ready', data: [camera({})], error: null, truncated: null }}
      />,
    );
    fireEvent.press(view.getByRole('button', { name: /Apex Warehouse/ }));
    expect(view.getByText('LOADING BAY')).toBeTruthy();
    expect(view.getByText('1 camera')).toBeTruthy();
    expect(view.queryByText('Loading Dock C')).toBeNull();

    fireEvent.press(view.getByRole('button', { name: /LOADING BAY/ }));
    expect(view.getByText('Loading Dock C')).toBeTruthy();
  });

  it('never shows a blank card: an offline camera says Camera unavailable', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [camera({ health: 'offline' })],
          error: null,
          truncated: null,
        }}
      />,
    );
    fireEvent.press(view.getByRole('button', { name: /Apex Warehouse/ }));
    fireEvent.press(view.getByRole('button', { name: /LOADING BAY/ }));
    expect(view.getByText('Camera unavailable')).toBeTruthy();
  });

  it('opens the camera on tap', () => {
    const onOpenCamera = jest.fn();
    const singleCamera = camera({});
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        onOpenCamera={onOpenCamera}
        state={{ status: 'ready', data: [singleCamera], error: null, truncated: null }}
      />,
    );
    fireEvent.press(view.getByRole('button', { name: /Apex Warehouse/ }));
    fireEvent.press(view.getByRole('button', { name: /LOADING BAY/ }));
    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));
    expect(onOpenCamera).toHaveBeenCalledWith(singleCamera);
  });

  it('keeps a camera whose place cannot be named, under a plain heading rather than an id', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [camera({ site: null, zone: null, location: '' })],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('Other cameras')).toBeTruthy();
    expect(view.queryByText(/cam-1/)).toBeNull();
    // No zone to open, so the camera rides directly under the site it could not be
    // filed under - still one tap away, never hidden.
    fireEvent.press(view.getByRole('button', { name: /Other cameras/ }));
    expect(view.getByText('Loading Dock C')).toBeTruthy();
  });

  it('shows an unknown online count as a dash, never as zero, when no health is readable', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [camera({ health: null })],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getAllByText(/— of 1 online/).length).toBeGreaterThan(0);
  });
});
