import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import {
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
