import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import type { MobileAlertListItem } from '@veyviz/contracts';
import {
  AlertCard,
  AlertListState,
  AlertMediaMessage,
  AlertTopBar,
  SeverityBadge,
  SeveritySummary,
} from './AlertPresentationPrimitives';

it('renders owner severity totals and selects the canonical severity filter', () => {
  const onSelect = jest.fn();
  const result = render(
    <SeveritySummary
      rows={[
        { severity: 'critical', count: 2 },
        { severity: 'high', count: 4 },
      ]}
      total={6}
      onSelect={onSelect}
    />,
  );
  expect(result.getByLabelText('Critical alerts 2')).toBeTruthy();
  expect(result.getByLabelText('High alerts 4')).toBeTruthy();
  expect(result.getByLabelText('Total alerts 6')).toBeTruthy();
  fireEvent.press(result.getByLabelText('Critical alerts 2'));
  expect(onSelect).toHaveBeenCalledWith('critical');
});

it('keeps evidence states honest and renders no fabricated media', () => {
  const result = render(<AlertMediaMessage message="No evidence was attached to this alert." />);
  expect(result.getByText('No evidence was attached to this alert.')).toBeTruthy();
  expect(result.queryByRole('image')).toBeNull();
  expect(result.queryByText(/download|share/i)).toBeNull();
});

it('provides bounded accessible navigation and severity semantics', () => {
  const onBack = jest.fn();
  const result = render(
    <>
      <AlertTopBar title="Alert Detail" subtitle="Main Entrance" onBack={onBack} />
      <SeverityBadge severity="critical" />
    </>,
  );
  fireEvent.press(result.getByLabelText('Back'));
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(result.getByText('CRITICAL')).toBeTruthy();
});

const alertFixture: MobileAlertListItem = {
  alertId: 'alert-1',
  camera: { resourceId: 'kgf-studio-hq-floor-1-cam-01' },
  location: { cameraName: 'Main Entrance', siteName: 'HQ', floorName: 'Floor 1' },
  title: 'Intrusion Detection',
  severity: 'critical',
  status: 'open',
  category: 'intrusion',
  occurredAt: '2026-07-25T08:42:15.000Z',
  evidence: { state: 'missing', availability: 'unavailable', hasStill: false, hasClip: false },
};

it('renders the alert card from owner fields only and opens the alert once', () => {
  const onPress = jest.fn();
  const result = render(
    <AlertCard alert={alertFixture} onPress={onPress} thumbnail={<Text>No still evidence</Text>} />,
  );
  expect(result.getByText('Intrusion Detection')).toBeTruthy();
  expect(result.getByText('Main Entrance')).toBeTruthy();
  expect(result.getByText('HQ / Floor 1')).toBeTruthy();
  expect(result.getByText('OPEN')).toBeTruthy();
  expect(result.getByText('No still evidence')).toBeTruthy();
  fireEvent.press(
    result.getByLabelText(
      /^Critical severity alert\. Intrusion Detection\. Main Entrance\. HQ \/ Floor 1\. Open\./,
    ),
  );
  expect(onPress).toHaveBeenCalledTimes(1);
});

it('reports an alert queue failure as an alert with a working retry', () => {
  const onRetry = jest.fn();
  const result = render(
    <AlertListState
      kind="error"
      message="Alerts are unavailable."
      onRetry={onRetry}
      retryLabel="Retry"
      title="Alerts unavailable"
    />,
  );
  expect(result.getByText('Alerts are unavailable.')).toBeTruthy();
  fireEvent.press(result.getByLabelText('Retry'));
  expect(onRetry).toHaveBeenCalledTimes(1);
});

it('marks a missing severity facet as unknown rather than zero', () => {
  const result = render(
    <SeveritySummary rows={[{ severity: 'critical', count: 3 }]} onSelect={jest.fn()} />,
  );
  expect(result.getByLabelText('Medium alerts')).toBeTruthy();
  expect(result.queryAllByText('0')).toHaveLength(0);
  expect(result.getAllByText('—').length).toBeGreaterThan(0);
});
