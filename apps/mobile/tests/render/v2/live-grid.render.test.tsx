// apps/mobile/tests/render/v2/live-grid.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { LiveGridScreen } from '../../../src/redesign-v2/live/LiveGridScreen';
import type { LiveCamera } from '../../../src/redesign-v2/live/liveProjection';

const services = { sites: [{ id: 'site-1', name: 'Apex Warehouse' }], onOpenAccount: jest.fn() };

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="light">
      <ServicesProvider value={services as never}>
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

  it('groups cameras by zone and shows each camera name, never a raw id', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [
            camera({ id: 'a', cameraId: 'a', name: 'Loading Dock C', zone: 'Loading bay' }),
            camera({
              id: 'b',
              cameraId: 'b',
              name: 'Main Entrance',
              zone: 'Entrance',
              health: 'offline',
            }),
          ],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('Loading bay')).toBeTruthy();
    expect(view.getByText('Entrance')).toBeTruthy();
    expect(view.getByText('Loading Dock C')).toBeTruthy();
    expect(view.getByText('Main Entrance')).toBeTruthy();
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
    expect(view.getByText('Camera unavailable')).toBeTruthy();
  });

  it('reads Live view not available for a camera with no agent id, not Camera unavailable', () => {
    const view = wrap(
      <LiveGridScreen
        {...baseProps}
        state={{
          status: 'ready',
          data: [camera({ agentId: null, streamable: false })],
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('Live view not available')).toBeTruthy();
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
    fireEvent.press(view.getByRole('button', { name: /Loading Dock C/ }));
    expect(onOpenCamera).toHaveBeenCalledWith(singleCamera);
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
