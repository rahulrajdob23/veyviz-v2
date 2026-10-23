/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { AlertReplayBadge } from './alert-replay-badge';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));

describe('English alert replay marker', () => {
  it('shows a complete separate marker after resource rename with replay beyond three tags', async () => {
    const host = document.createElement('div');
    const root = createRoot(host);
    await act(async () => { root.render(<AlertReplayBadge alert={{
      cameraName: 'Renamed current camera',
      alertTags: ['operator-one', 'operator-two', 'operator-three', 'test-replay'],
    }} />); });
    const badge = host.querySelector('span');
    expect(badge?.textContent).toBe('TEST REPLAY');
    expect(badge?.className).not.toMatch(/truncate|overflow-hidden|text-ellipsis|line-clamp/);
    expect(host.textContent).not.toContain('Renamed current camera');
    await act(async () => { root.unmount(); });
  });

  it('shows explicit replay flags and omits the marker for live events', async () => {
    const host = document.createElement('div');
    const root = createRoot(host);
    await act(async () => { root.render(<AlertReplayBadge alert={{ testReplay: true }} />); });
    expect(host.textContent).toBe('TEST REPLAY');
    await act(async () => { root.render(<AlertReplayBadge alert={{ testReplay: false, alertTags: ['restricted_zone'] }} />); });
    expect(host.textContent).toBe('');
    await act(async () => { root.unmount(); });
  });
});
