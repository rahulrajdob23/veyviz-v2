import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AttentionCard } from '../../../src/redesign-v2/home/components/AttentionCard';
import { AlertCard } from '../../../src/redesign-v2/alerts/components/AlertCard';
import { attentionFromAlert } from '../../../src/redesign-v2/home/attentionRanking';
import { projectAlert } from '../../../src/redesign-v2/alerts/alertProjection';
import { buildNameMaps } from '../../../src/redesign-v2/state/records';
import { changeAppLanguage } from '../../../src/redesign-v2/i18n/instance';

const names = buildNameMaps({ cameras: [{ id: 'camera-7', name: 'North Gate' }], sites: [{ id: 'site-2', name: 'Warehouse' }], zones: [] });
const row = { id: 'event-offline-7', typeKey: 'cameras_offline', title: 'cameras_offline', severity: 'high', status: 'new', cameraId: 'camera-7', siteId: 'site-2', hasPreview: false, hasClip: false };
afterEach(async () => { await changeAppLanguage('en', 'en-US'); });

it.each(['home', 'alerts'])('updates an existing %s standard card EN to AR to EN with its original target and names', async (surface) => {
  const onPress = jest.fn();
  const data = surface === 'home' ? attentionFromAlert(names, row)! : projectAlert(row, names)!;
  const view = render(<ThemeProvider scheme="dark">{surface === 'home' ? <AttentionCard item={data as ReturnType<typeof attentionFromAlert> & {}} onPress={onPress} /> : <AlertCard alert={data as ReturnType<typeof projectAlert> & {}} onPress={onPress} />}</ThemeProvider>);
  expect(view.getByText('Cameras offline')).toBeTruthy();
  await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
  expect(view.getByText('الكاميرات غير متصلة')).toBeTruthy();
  expect(view.queryByText('Cameras offline')).toBeNull();
  expect(view.getByRole('button').props.accessibilityLabel).toContain('الكاميرات غير متصلة');
  expect(view.getByRole('button').props.accessibilityLabel).toContain('Warehouse');
  fireEvent.press(view.getByRole('button'));
  expect(onPress).toHaveBeenCalledWith(data);
  await act(async () => { await changeAppLanguage('en', 'en-US'); });
  expect(view.getByText('Cameras offline')).toBeTruthy();
});

it('preserves an authored Home card title that coincides with an English product label', async () => {
  await changeAppLanguage('ar', 'ar-SA');
  const data = attentionFromAlert(names, { ...row, title: 'Cameras offline' })!;
  const view = render(<ThemeProvider scheme="dark"><AttentionCard item={data} onPress={jest.fn()} /></ThemeProvider>);
  expect(view.getByText('Cameras offline')).toBeTruthy();
  expect(view.queryByText('الكاميرات غير متصلة')).toBeNull();
});
