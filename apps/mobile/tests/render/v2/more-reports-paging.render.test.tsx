// apps/mobile/tests/render/v2/more-reports-paging.render.test.tsx
//
// Two things were wrong with Reports. Its empty state told the owner reports
// appear "once a report has been requested" while offering no way to request
// one anywhere in the app, and it could only ever see the newest page of
// notifications - so a report that had scrolled past that page was gone for
// good while the screen still said there were none.
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { ReportsScreen } from '../../../src/redesign-v2/more/ReportsScreen';

const names = { camera: new Map(), site: new Map(), zone: new Map() };

function notification(id: string, type: 'alert' | 'report-delivery') {
  return {
    id,
    type,
    title: type === 'alert' ? 'Someone at the gate' : 'Weekly report',
    message: 'Something happened.',
    source: 'mobile',
    resource: { resourceType: type, resourceId: `${id}-resource` },
    scope: { cameraId: null },
    category: type,
    occurredAt: '2026-07-20T10:00:00.000Z',
    severity: 'low',
    read: false,
  };
}

function wrap(api: Record<string, unknown>) {
  const services = { api, session: {}, names };
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <ReportsScreen />
      </ServicesProvider>
    </ThemeProvider>,
  );
}

describe('the Reports screen', () => {
  it.each([false, true])('refreshes a no-report view through page one (other notifications: %s)', async (otherNotifications) => {
    const listNotifications = jest.fn()
      .mockResolvedValueOnce({ ok: true, data: otherNotifications ? [notification('n1', 'alert')] : [], meta: {} })
      .mockResolvedValue({ ok: true, data: [notification('n2', 'report-delivery')], meta: {} });
    const view = wrap({ listNotifications });
    await waitFor(() => expect(view.getByLabelText('Refresh')).toBeTruthy());
    expect(listNotifications).toHaveBeenCalledTimes(1);
    fireEvent.press(view.getByLabelText('Refresh'));
    await waitFor(() => expect(view.getByText('Report handoff status unknown')).toBeTruthy());
    expect(listNotifications).toHaveBeenCalledTimes(2);
    expect(listNotifications.mock.calls[1][1]?.cursor).toBeUndefined();
  });

  it('never tells the owner to request a report, because the phone cannot', async () => {
    const view = wrap({
      listNotifications: jest.fn(async () => ({ ok: true, data: [], meta: {} })),
    });
    await waitFor(() => expect(view.getByText('No reports yet')).toBeTruthy());
    // The old copy read "once a report has been requested" and there is no
    // request anywhere in the app; the sentence now names where reports come from.
    expect(view.queryByText(/has been requested/)).toBeNull();
    expect(view.getByText(/set up on the Veyviz website/)).toBeTruthy();
  });

  it('reaches a report that has already scrolled off the newest page', async () => {
    const listNotifications = jest.fn(async (_session: unknown, query?: { cursor?: string }) =>
      query?.cursor
        ? { ok: true, data: [notification('n2', 'report-delivery')], meta: {} }
        : {
            ok: true,
            data: [notification('n1', 'alert')],
            meta: { nextCursor: 'older-page' },
          },
    );
    const view = wrap({ listNotifications });

    // Page one is all alerts. The screen must not claim there are no reports
    // while it has only looked at the newest page.
    await waitFor(() => expect(view.getByText('No reports found yet')).toBeTruthy());
    expect(view.getByText(/older ones this screen has not looked at yet/)).toBeTruthy();

    fireEvent.press(view.getByLabelText('Look further back'));

    await waitFor(() => expect(view.getByText('Report handoff status unknown')).toBeTruthy());
    expect(view.queryByText(/accepted by mail provider/i)).toBeNull();
    expect(listNotifications).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ cursor: 'older-page' }),
      expect.any(AbortSignal),
    );
    // Nothing left to fetch, so the screen stops offering to look further.
    await waitFor(() => expect(view.queryByLabelText('Look further back')).toBeNull());
  });

  it('draws no outcome on the row, whatever severity the handoff arrived at', async () => {
    // A failed handoff reaches the phone as critical severity
    // (alert-fact-consumer.service.ts:240). The row must not say "Failed" -
    // in a word, a pill, or a colour - while its own copy says the outcome is
    // unknown. Rendered through the real projection so no fixture can encode
    // an outcome the wire cannot carry.
    const view = wrap({
      listNotifications: jest.fn(async () => ({
        ok: true,
        data: [{ ...notification('n1', 'report-delivery'), severity: 'critical' }],
        meta: {},
      })),
    });
    await waitFor(() => expect(view.getByText('Report handoff status unknown')).toBeTruthy());
    expect(view.queryByText(/delivered|failed|accepted|retry|submitted|generating/i)).toBeNull();
  });

  it('does not report a count of notifications as if it were a count of reports', async () => {
    const view = wrap({
      listNotifications: jest.fn(async () => ({
        ok: true,
        data: [notification('n1', 'report-delivery'), notification('n2', 'alert')],
        meta: { nextCursor: 'older-page' },
      })),
    });
    await waitFor(() => expect(view.getByText('RECENT REPORTS')).toBeTruthy());
    // Two notifications loaded, one of them a report. The shared truncation
    // banner would have said "Showing 2 · more not loaded" directly above a
    // single report row.
    expect(view.queryByText(/Showing 2/)).toBeNull();
    expect(view.getByLabelText('Look further back')).toBeTruthy();
  });
});
