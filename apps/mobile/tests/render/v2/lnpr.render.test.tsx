// apps/mobile/tests/render/v2/lnpr.render.test.tsx
import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';
import { ScrollView, StyleSheet } from 'react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { LnprListScreen, maskPlateForList } from '../../../src/redesign-v2/insights/LnprListScreen';
import { VehicleVisitDetailScreen } from '../../../src/redesign-v2/insights/VehicleVisitDetailScreen';
import type { ProjectedVehicleVisit } from '../../../src/redesign-v2/insights/lnprProjection';
import type { ResourceState } from '../../../src/redesign-v2/state/resourceState';

jest.mock('@react-native-community/netinfo', () => ({
  addEventListener: jest.fn(() => jest.fn()),
  fetch: jest.fn().mockResolvedValue({ isConnected: true, isInternetReachable: true }),
}));

const baseServices = { sites: [], onOpenAccount: jest.fn() };

const wrap = (node: React.ReactElement, servicesOverride: Record<string, unknown> = {}) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={{ ...baseServices, ...servicesOverride } as never}>
        <ScopeProvider>{node}</ScopeProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

const watchlistVisit: ProjectedVehicleVisit = {
  id: 'visit-1',
  plateText: 'KA05 MH 2231',
  direction: 'Entry',
  disposition: 'watchlist',
  where: 'Skyline Towers · Main Gate',
  occurredAt: '2026-07-27T12:00:00.000Z',
};

const knownVisit: ProjectedVehicleVisit = {
  id: 'visit-2',
  plateText: 'KA01 AB 1234',
  direction: 'Exit',
  disposition: 'known',
  where: 'Skyline Towers · Side Gate',
  occurredAt: '2026-07-27T09:00:00.000Z',
};

describe('v2 LnprListScreen (F5)', () => {
  const readyState: ResourceState<ProjectedVehicleVisit[]> = {
    status: 'ready',
    data: [watchlistVisit, knownVisit],
    error: null,
    truncated: null,
  };

  it('explains unreported status without adding it to the classified Unknown filter', () => {
    const unreported = { ...knownVisit, id: 'unreported', disposition: null };
    const unknown = { ...knownVisit, id: 'unknown', disposition: 'unknown' as const };
    const onOpenVisit = jest.fn();
    const view = wrap(<LnprListScreen onOpenVisit={onOpenVisit} onRetry={jest.fn()} state={{ ...readyState, data: [unreported, unknown] }} />);
    expect(view.getByText('Visit status not reported')).toBeTruthy();
    fireEvent.press(view.getByLabelText(/^Visit status not reported\. Plate ending 34/));
    expect(onOpenVisit).toHaveBeenCalledWith(unreported);
    fireEvent.press(view.getAllByText('Unknown')[0]);
    expect(view.queryByText('Visit status not reported')).toBeNull();
    expect(view.getByLabelText(/^Unknown\. Plate ending 34/)).toBeTruthy();
  });

  it('shows the design copy: title, search, filters, and the plate rows', () => {
    const view = wrap(
      <LnprListScreen onOpenVisit={jest.fn()} onRetry={jest.fn()} state={readyState} />,
    );
    // The design's own heading (Veyviz Mobile v2.dc.html line 415). The screen
    // used to read "Vehicles · LNPR" - an acronym the design system's language
    // rule keeps off screen.
    expect(view.getByText('Number plates')).toBeTruthy();
    // This assertion used to demand a second, bigger "Plate activity" heading
    // under the first. That was wrong about the design, not about the code:
    // the prototype's Plates panel (Veyviz Mobile v2.dc.html line 420) draws
    // exactly one heading, "Number plates", and nothing called "Plate
    // activity" appears anywhere in it. Two stacked screen names is a defect,
    // so the assertion is inverted rather than dropped.
    expect(view.queryByText('Plate activity')).toBeNull();
    // Insights is a top-bar button on this tab, not a tab of its own.
    expect(view.getByLabelText('Insights')).toBeTruthy();
    // The instruction lives inside the box as placeholder text with a
    // magnifier beside it, the way the design draws it - not as a caption
    // stranded above an empty box. It is still named for a screen reader.
    expect(view.getByPlaceholderText('Search a plate number')).toBeTruthy();
    expect(view.getByLabelText('Search a plate number')).toBeTruthy();
    expect(view.getByText('All')).toBeTruthy();
    expect(view.getAllByText('Watchlist').length).toBeGreaterThan(0);
    expect(view.getByText('Unknown')).toBeTruthy();
    expect(view.getAllByText('Known').length).toBeGreaterThan(0);
    // Plates are masked on this glance-past list; the full registration only
    // travels with the visit into the detail screen.
    expect(view.getByText('•••• •• ••31')).toBeTruthy();
    expect(view.queryByText('KA05 MH 2231')).toBeNull();
    expect(view.getByText('Skyline Towers · Main Gate')).toBeTruthy();
  });

  it('narrows to the Known tab without dropping the Watchlist row from data', async () => {
    const onOpenVisit = jest.fn();
    const view = wrap(
      <LnprListScreen onOpenVisit={onOpenVisit} onRetry={jest.fn()} state={readyState} />,
    );
    fireEvent.press(view.getAllByText('Known')[0]);
    await waitFor(() => expect(view.queryByText('•••• •• ••31')).toBeNull());
    expect(view.getByText('•••• •• ••34')).toBeTruthy();
    fireEvent.press(view.getByText('•••• •• ••34'));
    // The row still hands the whole visit over, unmasked plate included, so
    // the detail screen is not left guessing which vehicle was tapped.
    expect(onOpenVisit).toHaveBeenCalledWith(knownVisit);
  });

  // A search box that only grepped the fifty rows this screen already had
  // answered "No plates match" for a plate that existed but sat on page two -
  // true of the page, false of the fleet (worklist 2.5). The fix moves the
  // search to the server (PlatesNavigator's useVehicleVisits, which the
  // server's own `plateText` filter answers), so this screen's only job is to
  // report what was typed and render whatever the server came back with -
  // never to filter a page of its own.
  it('reports what the owner types instead of filtering the page itself', () => {
    const onSearchChange = jest.fn();
    const view = wrap(
      <LnprListScreen
        onOpenVisit={jest.fn()}
        onRetry={jest.fn()}
        onSearchChange={onSearchChange}
        state={readyState}
      />,
    );
    fireEvent.changeText(view.getByPlaceholderText('Search a plate number'), 'KA05 MH 2231');
    expect(onSearchChange).toHaveBeenCalledWith('KA05 MH 2231');
    // Nothing was filtered locally - both rows the caller handed it are
    // still on screen, because the caller is the one that asks the server.
    expect(view.getByText('•••• •• ••31')).toBeTruthy();
    expect(view.getByText('•••• •• ••34')).toBeTruthy();
  });

  it('renders the server-side search result, and never quotes the typed registration back', () => {
    const searchState: ResourceState<ProjectedVehicleVisit[]> = {
      status: 'ready',
      data: [watchlistVisit],
      error: null,
      truncated: null,
    };
    const view = wrap(
      <LnprListScreen
        onOpenVisit={jest.fn()}
        onRetry={jest.fn()}
        search="KA05 MH 2231"
        state={searchState}
      />,
    );
    expect(view.getByText('•••• •• ••31')).toBeTruthy();
    expect(view.queryByText('•••• •• ••34')).toBeNull();
  });

  it.each(['ready', 'empty'] as const)(
    'says a %s search found nothing without reprinting the full registration',
    (status) => {
      const emptySearchState: ResourceState<ProjectedVehicleVisit[]> = {
        status,
        data: [],
        error: null,
        truncated: null,
      };
      const view = wrap(
        <LnprListScreen
          onOpenVisit={jest.fn()}
          onRetry={jest.fn()}
          search="KA99 ZZ 0000"
          state={emptySearchState}
        />,
      );
      // The failure message would otherwise be the one unmasked plate on a
      // screen that masks every other.
      expect(view.getByText(status === 'empty' ? 'No plates match that search.' : 'No matching plates in the loaded pages.')).toBeTruthy();
      expect(view.queryByText('No plate activity yet')).toBeNull();
      expect(view.queryByText('Once a vehicle is read at a gate camera, it appears here.')).toBeNull();
      expect(view.queryByText(/No plates match "/)).toBeNull();
    },
  );

  it('lets a tap on a row land while the keyboard is up', () => {
    // jest cannot raise a soft keyboard, so the two settings that decide what
    // a tap does while it is up are read off the scroller itself. Without
    // "handled", the first tap after typing a search was swallowed closing
    // the keyboard and the row did not open until tapped a second time.
    const view = wrap(
      <LnprListScreen onOpenVisit={jest.fn()} onRetry={jest.fn()} state={readyState} />,
    );
    const scroller = view.UNSAFE_getByType(ScrollView);
    expect(scroller.props.keyboardShouldPersistTaps).toBe('handled');
    // And dragging the list puts the keyboard away, so it stops covering the
    // matches the owner is scrolling through.
    expect(scroller.props.keyboardDismissMode).toBe('on-drag');
  });

  it('shows an honest empty state, never a fabricated row', () => {
    const emptyState: ResourceState<ProjectedVehicleVisit[]> = {
      status: 'empty',
      data: [],
      error: null,
      truncated: null,
    };
    const view = wrap(
      <LnprListScreen onOpenVisit={jest.fn()} onRetry={jest.fn()} state={emptyState} />,
    );
    expect(view.getByText('No plate activity yet')).toBeTruthy();
    expect(view.getByText('Once a vehicle is read at a gate camera, it appears here.')).toBeTruthy();
    fireEvent.press(view.getByText('Unknown'));
    expect(view.getByText('No matching plates')).toBeTruthy();
    expect(view.getByText('No matching plates in the loaded pages.')).toBeTruthy();
    expect(view.getByText('Category filters apply to loaded visits only.')).toBeTruthy();
    expect(view.queryByText('No plate activity yet')).toBeNull();
    fireEvent.press(view.getByText('All'));
    expect(view.getByText('No plate activity yet')).toBeTruthy();
  });

  // worklist: masking is the default, last 2 characters only, with no length
  // exemption and no group left fully exposed.
  it('masks every character of a plate short enough to have been shown in full before', () => {
    expect(maskPlateForList('KA1')).toBe('•A1');
    expect(maskPlateForList('AB12')).toBe('••12');
  });

  it('masks the leading group of a spaced plate, not just the trailing one', () => {
    expect(maskPlateForList('KA05 MH 2231')).toBe('•••• •• ••31');
  });

  it('leaves nothing to mask on a plate of two characters or fewer', () => {
    expect(maskPlateForList('A1')).toBe('A1');
  });

  it('speaks a row without reading the masked bullets, and names the watchlist status', () => {
    const view = wrap(
      <LnprListScreen onOpenVisit={jest.fn()} onRetry={jest.fn()} state={readyState} />,
    );
    // Not "bullet bullet bullet ..." - a screen reader must say something a
    // person can act on, not narrate the redaction - and it must lead with
    // disposition, the one fact this row exists to surface.
    const row = view.getByLabelText(/^Watchlist\. Plate ending 31\./);
    expect(row).toBeTruthy();
    expect(row.props.accessibilityLabel).not.toMatch(/•/);
  });

  it('says a plate could not be read instead of speaking an em dash', () => {
    const unreadVisit: ProjectedVehicleVisit = {
      id: 'visit-3',
      plateText: null,
      direction: 'Entry',
      disposition: 'unknown',
      where: 'Skyline Towers · Main Gate',
      occurredAt: '2026-07-27T12:00:00.000Z',
    };
    const state: ResourceState<ProjectedVehicleVisit[]> = {
      status: 'ready',
      data: [unreadVisit],
      error: null,
      truncated: null,
    };
    const view = wrap(<LnprListScreen onOpenVisit={jest.fn()} onRetry={jest.fn()} state={state} />);
    expect(view.getByLabelText(/Plate not read/)).toBeTruthy();
  });
});

describe('v2 VehicleVisitDetailScreen (F6)', () => {
  const detailVisit = {
    id: 'visit-1',
    plateText: 'KA05 MH 2231',
    siteId: 'site-1',
  };

  function makeServices(overrides: Record<string, unknown> = {}) {
    return {
      ...baseServices,
      session: { token: 'test' },
      api: {
        getLnprVisitDetail: jest.fn().mockResolvedValue({ ok: true, data: detailVisit }),
        listSites: jest.fn().mockResolvedValue({ ok: true, data: [] }),
        listZones: jest.fn().mockResolvedValue({ ok: true, data: [] }),
        getCameras: jest.fn().mockResolvedValue({ ok: true, data: [] }),
        getVehicleHistory: jest.fn().mockResolvedValue({
          ok: true,
          data: [
            {
              id: 'h1',
              plateText: 'KA05 MH 2231',
              direction: 'Entry',
              cameraName: 'Main Gate',
              occurredAt: '2026-07-27T21:04:00.000Z',
            },
            {
              id: 'h2',
              plateText: 'KA05 MH 2231',
              direction: 'Exit',
              cameraName: 'Main Gate',
              occurredAt: '2026-07-26T18:22:00.000Z',
            },
          ],
        }),
        ...overrides,
      },
    };
  }

  it('shows the design copy: plate, where, direction/time, visit history rows', async () => {
    const view = wrap(
      <VehicleVisitDetailScreen
        onBack={jest.fn()}
        onOpenEvidence={jest.fn()}
        onOpenRelatedAlert={jest.fn()}
        visitId="visit-1"
      />,
      makeServices(),
    );
    expect(view.getByText('Vehicle visit')).toBeTruthy();
    await waitFor(() => expect(view.getByText('KA05 MH 2231')).toBeTruthy());
    expect(view.getByText('Visit history')).toBeTruthy();
    expect(view.getByText('Entry · Main Gate')).toBeTruthy();
    expect(view.getByText('Exit · Main Gate')).toBeTruthy();
    expect(view.getByText('Visit status not reported')).toBeTruthy();
    for (const [label, occurredAt] of [
      ['Entry · Main Gate', '2026-07-27T21:04:00.000Z'],
      ['Exit · Main Gate', '2026-07-26T18:22:00.000Z'],
    ]) {
      const description = view.getByText(label);
      const timestamp = view.getByText(new Date(occurredAt).toLocaleString('en-US', { calendar: 'gregory' }));
      // getByText returns a host Text inside the native Text component wrapper.
      let row = description.parent;
      while (row && row.type !== 'View') row = row.parent;
      expect(row).not.toBeNull();
      expect(StyleSheet.flatten(row?.props.style).flexDirection).not.toBe('row');
      const lines = row?.findAll((node) => node.type === 'Text');
      expect(lines).toEqual([description, timestamp]);
      expect(StyleSheet.flatten(timestamp.props.style).fontSize).toBe(StyleSheet.flatten(description.props.style).fontSize);
    }
  });

  it('never invents an evidence claim: no evidence field means nothing is said about it', async () => {
    const view = wrap(
      <VehicleVisitDetailScreen
        onBack={jest.fn()}
        onOpenEvidence={jest.fn()}
        onOpenRelatedAlert={jest.fn()}
        visitId="visit-1"
      />,
      makeServices(),
    );
    await waitFor(() => expect(view.getByText('KA05 MH 2231')).toBeTruthy());
    expect(view.queryByText('View evidence')).toBeNull();
    expect(view.queryByText('Related alert')).toBeNull();
  });
});
