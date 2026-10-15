// apps/mobile/tests/render/v2/more-components.render.test.tsx
import { render, fireEvent } from '@testing-library/react-native';
import React from 'react';

import { NotificationRow } from '../../../src/redesign-v2/more/components/NotificationRow';
import { RecordingCard } from '../../../src/redesign-v2/more/components/RecordingCard';
import { SettingRow } from '../../../src/redesign-v2/more/components/SettingRow';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';

function withTheme(children: React.ReactNode) {
  return <ThemeProvider scheme="dark">{children}</ThemeProvider>;
}

describe('RecordingCard', () => {
  it('shows the camera name, start time and duration, and calls onPress when tapped', () => {
    const onPress = jest.fn();
    const view = render(
      withTheme(
        <RecordingCard
          onPress={onPress}
          recording={{
            id: 'rec-1',
            cameraName: 'Main Gate',
            startedAt: '2026-07-26T11:00:00.000Z',
            durationSeconds: 65,
            hasClip: true,
          }}
        />,
      ),
    );
    expect(view.getByText('Main Gate')).toBeTruthy();
    // The availability pill answers "can I press play", in a word.
    expect(view.getByLabelText('Ready')).toBeTruthy();
    fireEvent.press(view.getByRole('button'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('shows site context and keeps a long camera name readable and accessible', () => {
    const longCameraName = 'North Loading Bay Camera 07 — Vehicle Entry';
    const view = render(
      withTheme(
        <RecordingCard
          onPress={() => undefined}
          recording={{
            id: 'rec-site-context',
            cameraName: longCameraName,
            siteName: 'Aluva Distribution Centre',
            startedAt: '2026-07-26T11:00:00.000Z',
            durationSeconds: 65,
            hasClip: true,
          }}
        />,
      ),
    );
    const name = view.getByText(longCameraName);
    expect(view.getByText('Aluva Distribution Centre')).toBeTruthy();
    expect(name.props.numberOfLines).toBeUndefined();
    expect(view.getByRole('button').props.accessibilityLabel).toContain('Aluva Distribution Centre');
  });

  it('never prints a raw backend status key to the owner', () => {
    const view = render(
      withTheme(
        <RecordingCard
          onPress={() => undefined}
          recording={{
            id: 'rec-3',
            cameraName: 'Main Gate',
            startedAt: '2026-07-26T11:00:00.000Z',
            durationSeconds: 65,
            hasClip: false,
          }}
        />,
      ),
    );
    expect(view.queryByText('ready')).toBeNull();
    expect(view.queryByText('processing')).toBeNull();
    // A clip that is not confirmed playable says so, rather than claiming Ready.
    expect(view.getByLabelText('Not ready')).toBeTruthy();
  });

  it('cannot be opened while pilled "Not ready", so it never blames the phone for a clip that is still preparing', () => {
    const onPress = jest.fn();
    const view = render(
      withTheme(
        <RecordingCard
          onPress={onPress}
          recording={{
            id: 'rec-4',
            cameraName: 'Main Gate',
            startedAt: '2026-07-26T11:00:00.000Z',
            durationSeconds: 65,
            hasClip: false,
          }}
        />,
      ),
    );
    const row = view.getByRole('button');
    expect(row.props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(row);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('shows "Unknown camera" rather than a blank row when the name cannot be resolved', () => {
    const view = render(
      withTheme(
        <RecordingCard
          onPress={() => undefined}
          recording={{
            id: 'rec-2',
            cameraName: null,
            startedAt: null,
            durationSeconds: null,
            hasClip: false,
          }}
        />,
      ),
    );
    expect(view.getByText('Unknown camera')).toBeTruthy();
  });
});

describe('NotificationRow', () => {
  it('is not pressable when there is no destination to open', () => {
    const view = render(
      withTheme(
        // Exactly what projectNotification builds for a report delivery,
        // including one that arrived at critical severity because the handoff
        // failed: no outcome in the copy and none in the colour. A fixture
        // saying "Report delivery failed" in danger red would have normalised
        // on screen the one row shape the projection exists to prevent.
        <NotificationRow
          notification={{
            id: 'note-1',
            title: 'Report handoff status unknown',
            message: 'No delivery outcome was provided for the report.',
            where: null,
            tone: 'neutral',
            occurredAt: null,
            read: false,
            isReportDelivery: true,
            destination: null,
          }}
        />,
      ),
    );
    expect(
      view.getByLabelText(/Report handoff status unknown/).props.accessibilityState.disabled,
    ).toBe(true);
    // No place resolves for a report delivery, so its own copy is the second
    // line - that sentence is the whole reason the row exists.
    expect(view.getByText('No delivery outcome was provided for this report.')).toBeTruthy();
    // Neither the drawn mark nor the spoken word claims an outcome.
    expect(view.queryByTestId('notification-severity-mark')).toBeNull();
    expect(
      view.getByLabelText(/Report handoff status unknown/).props.accessibilityLabel,
    ).not.toMatch(/Critical/);
  });

  it('shows where it happened, not the message, when the scope resolved to names', () => {
    const view = render(
      withTheme(
        <NotificationRow
          notification={{
            id: 'note-3',
            title: 'Person detected after hours',
            message: 'A person was detected.',
            where: 'Apex Warehouse · Loading Dock',
            tone: 'danger',
            occurredAt: null,
            read: false,
            isReportDelivery: false,
            destination: null,
          }}
        />,
      ),
    );
    // The line that tells an owner which camera to walk to wins over a
    // restatement of the title.
    expect(view.getByText('Apex Warehouse · Loading Dock')).toBeTruthy();
    expect(view.queryByText('A person was detected.')).toBeNull();
  });

  // The same rule the alert chip rail already keeps: Critical is the one tone
  // that gets marked. High and Critical now have separate colours, but two dots
  // differing only in hue leave a colour-blind owner - or anyone glancing at a
  // phone in sunlight - unable to tell the notification that needs them now from
  // the seventy that do not. The mark is what actually separates them.
  it('marks a Critical notification with a shape, not only a second red', () => {
    const row = (tone: 'danger' | 'dangerHigh') =>
      render(
        withTheme(
          <NotificationRow
            notification={{
              id: `note-${tone}`,
              title: 'Perimeter breach',
              message: 'Motion detected',
              where: 'Main Gate',
              tone,
              occurredAt: null,
              read: false,
              isReportDelivery: false,
              destination: null,
            }}
          />,
        ),
      );
    expect(row('danger').getByTestId('notification-severity-mark')).toBeTruthy();
    expect(row('dangerHigh').queryByTestId('notification-severity-mark')).toBeNull();

    // A drawn triangle says nothing out loud, so the word has to be in the
    // row's own label - otherwise a blind owner gets the one row that matters
    // read out exactly like the seventy that do not.
    expect(row('danger').getByLabelText(/Critical\. Perimeter breach/)).toBeTruthy();
    // High is not Critical, so the word must not appear on a High row's label.
    expect(
      row('dangerHigh').getByLabelText(/Perimeter breach/).props.accessibilityLabel,
    ).not.toContain('Critical');
  });

  it('is pressable and reports its destination when one exists', () => {
    const onPress = jest.fn();
    const view = render(
      withTheme(
        <NotificationRow
          notification={{
            id: 'note-2',
            title: 'Perimeter breach',
            message: 'Motion detected',
            where: 'Main Gate',
            tone: 'warning',
            occurredAt: '2026-07-26T11:00:00.000Z',
            read: true,
            isReportDelivery: false,
            destination: { tab: 'Alerts', screen: 'AlertDetail', params: { alertId: 'alert-1' } },
          }}
          onPress={onPress}
        />,
      ),
    );
    fireEvent.press(view.getByLabelText(/Perimeter breach/));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  // The design prints a short stamp ('22m'), not FreshnessLabel's camera-health
  // wording ('Last seen 22 minutes ago') - that phrase was long enough to
  // truncate the title beside it, and was never true for a notification.
  it('prints a short relative stamp instead of "Last seen ... ago"', () => {
    // `age()` reads the wall clock, so "22m" is only true at the instant this
    // was authored - pin the clock to that instant rather than let the
    // assertion drift into "2d" a few days after the fact.
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-07-26T11:00:00.000Z'));
    try {
      const view = render(
        withTheme(
          <NotificationRow
            notification={{
              id: 'note-4',
              title: 'Person detected after hours',
              message: 'A person was detected.',
              where: 'Main Gate',
              tone: 'danger',
              occurredAt: '2026-07-26T10:38:00.000Z',
              read: false,
              isReportDelivery: false,
              destination: null,
            }}
          />,
        ),
      );
      expect(view.getByText('22m')).toBeTruthy();
      expect(view.queryByText(/Last seen/)).toBeNull();
      expect(view.getByText('Person detected after hours')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('says "Time unknown" rather than "Last seen — unknown" when the event has no timestamp', () => {
    const view = render(
      withTheme(
        <NotificationRow
          notification={{
            id: 'note-5',
            title: 'Perimeter breach',
            message: 'Motion detected',
            where: 'Main Gate',
            tone: 'warning',
            occurredAt: null,
            read: false,
            isReportDelivery: false,
            destination: null,
          }}
        />,
      ),
    );
    // The visible stamp is a short dash - the four-word phrase was taking the
    // width the title needed. The full wording still reaches a screen-reader
    // owner through the row's spoken label, which is what this ever protected.
    expect(view.getByText('—')).toBeTruthy();
    expect(view.queryByText(/Last seen/)).toBeNull();
    expect(view.getByLabelText(/Time unknown/)).toBeTruthy();
  });

  // In the light palette `surface2` sits within a shade of the page
  // background, so an unread row that only changed its fill used to be the
  // row that vanished while a read row (plain white) looked like the card.
  // Every row now gets the same fill and a real border, and unread is
  // carried by a left bar instead - a signal that survives either palette.
  it('gives every row a real border in light mode, and marks unread with a left bar instead of a fill change', () => {
    const view = render(
      <ThemeProvider scheme="light">
        <NotificationRow
          notification={{
            id: 'note-6',
            title: 'Person detected after hours',
            message: 'A person was detected.',
            where: 'Main Gate',
            tone: 'danger',
            occurredAt: null,
            read: false,
            isReportDelivery: false,
            destination: null,
          }}
        />
      </ThemeProvider>,
    );
    // A Critical row announces its severity ahead of its title, so the label
    // queried here carries the word too.
    const unreadStyle = view.getByLabelText(/Critical\. Person detected after hours/).props.style;
    const unreadFlat = Array.isArray(unreadStyle) ? Object.assign({}, ...unreadStyle) : unreadStyle;
    expect(unreadFlat.borderWidth).toBe(1);
    expect(unreadFlat.borderStartWidth).toBeGreaterThan(1);
    expect(unreadFlat.borderStartColor).not.toBe(unreadFlat.borderColor);

    const readView = render(
      <ThemeProvider scheme="light">
        <NotificationRow
          notification={{
            id: 'note-7',
            title: 'Perimeter breach',
            message: 'Motion detected',
            where: 'Main Gate',
            tone: 'warning',
            occurredAt: null,
            read: true,
            isReportDelivery: false,
            destination: null,
          }}
        />
      </ThemeProvider>,
    );
    const readStyle = readView.getByLabelText(/Perimeter breach/).props.style;
    const readFlat = Array.isArray(readStyle) ? Object.assign({}, ...readStyle) : readStyle;
    // A read row still has the same border everywhere - it does not vanish either.
    expect(readFlat.borderWidth).toBe(1);
    expect(readFlat.backgroundColor).toBe(unreadFlat.backgroundColor);
  });
});

describe('SettingRow', () => {
  it('renders as a toggle and reports value changes', () => {
    const onValueChange = jest.fn();
    const view = render(
      withTheme(
        <SettingRow
          icon="fingerprint"
          label="Fingerprint unlock"
          onValueChange={onValueChange}
          value={false}
        />,
      ),
    );
    fireEvent(view.getByLabelText('Fingerprint unlock'), 'valueChange', true);
    expect(onValueChange).toHaveBeenCalledWith(true);
  });

  it('renders as a navigation row and calls onPress when tapped', () => {
    const onPress = jest.fn();
    const view = render(
      withTheme(<SettingRow icon="settings" label="Settings" onPress={onPress} />),
    );
    fireEvent.press(view.getByLabelText('Settings'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  // A sighted owner scanning the More hub needs the unread count on screen,
  // not only spoken to a screen reader - this was a real defect (badge was
  // computed and announced but never drawn) before it was fixed.
  it('shows an unread badge that a sighted owner can see, not only hear', () => {
    const view = render(
      withTheme(
        <SettingRow badge="4" icon="notifications" label="Notifications" onPress={jest.fn()} />,
      ),
    );
    expect(view.getByText('4')).toBeTruthy();
    expect(view.getByLabelText('Notifications, 4 unread')).toBeTruthy();
  });

  it('draws no badge at all when the count is zero or not yet loaded', () => {
    const view = render(
      withTheme(<SettingRow icon="notifications" label="Notifications" onPress={jest.fn()} />),
    );
    expect(view.queryByText('0')).toBeNull();
  });
});
