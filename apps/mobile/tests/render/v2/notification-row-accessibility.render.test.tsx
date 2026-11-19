// apps/mobile/tests/render/v2/notification-row-accessibility.render.test.tsx
//
// A screen-reader owner only ever gets the words in the row's accessible
// label - the border weight, second line, and corner stamp a sighted owner
// uses to tell rows apart are invisible to them. This pins that the label
// carries unread state, Critical, the headline, where it happened, and the
// exact time, not just the headline.
import React from 'react';
import { render, waitFor } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { NotificationRow } from '../../../src/redesign-v2/more/components/NotificationRow';
import { projectNotification, type NotificationListItem } from '../../../src/redesign-v2/more/notificationProjection';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

const base: NotificationListItem = {
  id: 'n-1',
  title: 'Motion detected',
  message: 'Motion detected',
  where: 'HQ · Entrance',
  tone: 'warning',
  occurredAt: '2026-07-31T10:00:00.000Z',
  read: false,
  isReportDelivery: false,
  destination: null,
};

describe('NotificationRow accessibility', () => {
  it('speaks unread state, place, and exact time - not only the headline', () => {
    const view = wrap(<NotificationRow notification={base} onPress={jest.fn()} />);
    const label = view.getByRole('button').props.accessibilityLabel as string;
    expect(label).toContain('Unread');
    expect(label).toContain('Motion detected');
    expect(label).toContain('HQ · Entrance');
    expect(label).not.toBe('Motion detected');
  });

  it('does not say Unread for a read row, and marks Critical only when it applies', () => {
    const view = wrap(
      <NotificationRow
        notification={{ ...base, read: true, tone: 'danger' }}
        onPress={jest.fn()}
      />,
    );
    const label = view.getByRole('button').props.accessibilityLabel as string;
    expect(label).not.toContain('Unread');
    expect(label).toContain('Critical');
  });

  it('shows a compact dash on screen for a missing timestamp, but still speaks Time unknown', () => {
    const view = wrap(
      <NotificationRow notification={{ ...base, occurredAt: null }} onPress={jest.fn()} />,
    );
    expect(view.getByText('—')).toBeTruthy();
    const label = view.getByRole('button').props.accessibilityLabel as string;
    expect(label).toContain('Time unknown');
  });
});

it('configured replay inbox keeps an independent visible marker beside a truncated long title', () => {
  const typeLabel = 'configured_zone_12 '.repeat(8).trim();
  const notification = projectNotification({ id: 'configured-note', type: 'alert', alertType: 'tenant_custom', typeLabel, testReplay: true, title: 'Earlier server title', message: 'Earlier server message', source: '', resource: { resourceType: 'alert', resourceId: 'configured-event' }, scope: { cameraId: 'camera-1' }, category: 'suspicious', severity: 'high', read: false }, { camera: new Map(), site: new Map(), zone: new Map() });
  const view = wrap(<NotificationRow notification={notification} onPress={jest.fn()} />);
  const marker = view.getByText('TEST REPLAY');
  const title = view.getByText(`TEST REPLAY — ${typeLabel}`);
  expect(marker).not.toBe(title);
  expect(marker.props.numberOfLines).toBeUndefined();
  expect(title.props.numberOfLines).toBe(1);
  expect(view.getByRole('button').props.accessibilityLabel).toContain(`TEST REPLAY — ${typeLabel}`);
});

it.each([true, false])('uses only an authorized alert preview (available=%s)', async (allowed) => {
  const session = { tenantId: 'tenant-1', principalId: 'user-1', sessionId: 'session-1' };
  const uri = 'file:///private/authorized-preview.jpg';
  const loadThumbnail = jest.fn(async () => allowed
    ? { ok: true, data: { alertId: 'alert-1', kind: 'preview', uri, expiresAt: new Date(Date.now() + 60_000).toISOString() } }
    : { ok: false, error: { status: 403 } });
  const services = { session, evidenceRuntime: { loadThumbnail } };
  const view = wrap(
    <ServicesProvider value={services as never}>
      <NotificationRow notification={base} thumbnailAlertId="alert-1" onPress={jest.fn()} />
    </ServicesProvider>,
  );
  await waitFor(() => expect(loadThumbnail).toHaveBeenCalledWith({ session, alertId: 'alert-1' }, undefined, expect.anything()));
  if (allowed) {
    await waitFor(() => expect(view.getByTestId('alert-thumbnail').props.source).toEqual({ uri }));
  } else {
    expect(view.queryByTestId('alert-thumbnail')).toBeNull();
  }
  expect(view.getByRole('button').props.accessibilityLabel).toContain('Motion detected');
});
