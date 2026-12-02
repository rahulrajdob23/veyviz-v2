import React from 'react';
import { Modal } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { I18nextProvider } from 'react-i18next';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { LanguagePicker } from '../../../src/redesign-v2/more/LanguagePicker';
import { changeAppLanguage, i18n } from '../../../src/redesign-v2/i18n/instance';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

const mockSetSelection = jest.fn(async (_value: 'system' | 'en' | 'ar') => undefined);
const mockLanguage = {
  selection: 'system' as 'system' | 'en' | 'ar',
  setSelection: mockSetSelection,
  ready: true,
  pendingRestart: false,
  language: 'en', locale: 'en-US', isRTL: false,
};
jest.mock('../../../src/redesign-v2/i18n', () => ({ useAppLanguage: () => mockLanguage }));

const node = (compact = false) => <I18nextProvider i18n={i18n}>
  <ThemeProvider scheme="dark"><LanguagePicker compact={compact} /></ThemeProvider>
</I18nextProvider>;

beforeEach(async () => {
  mockSetSelection.mockReset().mockResolvedValue(undefined);
  mockLanguage.selection = 'system';
  mockLanguage.pendingRestart = false;
  await changeAppLanguage('en', 'en-US');
});
afterEach(async () => { await changeAppLanguage('en', 'en-US'); });

test('selects a device preference and shows the currently saved radio choice', async () => {
  const view = render(node());
  expect(view.getByRole('radio', { name: 'System default' }).props.accessibilityState.checked).toBe(true);
  fireEvent.press(view.getByRole('radio', { name: 'العربية' }));
  await waitFor(() => expect(mockSetSelection).toHaveBeenCalledWith('ar'));
  mockLanguage.selection = 'ar';
  view.rerender(node());
  expect(view.getByRole('radio', { name: 'العربية' }).props.accessibilityState.checked).toBe(true);
  expect(view.getByRole('radio', { name: 'English' }).props.accessibilityState.checked).toBe(false);
});

test('compact signed-out control opens endonym choices and translates the restart notice', async () => {
  const view = render(node(true));
  expect(view.queryByRole('radio')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: 'Language, System default. Change language.' }));
  expect(view.getByRole('radio', { name: 'English' })).toBeTruthy();
  expect(view.getByRole('radio', { name: 'العربية' })).toBeTruthy();
  mockLanguage.pendingRestart = true;
  await act(async () => { await changeAppLanguage('ar', 'ar-EG'); });
  view.rerender(node(true));
  expect(view.getByText('تم حفظ اللغة. أغلق Veyviz وافتحه مجدداً لتطبيق اتجاه العرض الجديد.')).toBeTruthy();
  expect(view.getByRole('radio', { name: 'English' })).toBeTruthy();
  expect(view.getByRole('radio', { name: 'العربية' })).toBeTruthy();
});

test('compact language picker closes during a signed-in access check', () => {
  const tree = (checkingForegroundAccess: boolean) => (
    <ServicesProvider value={{ checkingForegroundAccess } as never}>{node(true)}</ServicesProvider>
  );
  const view = render(tree(false));
  fireEvent.press(view.getByRole('button', { name: 'Language, System default. Change language.' }));
  expect(view.getByRole('radio', { name: 'English' })).toBeTruthy();
  view.rerender(tree(true));
  expect(view.UNSAFE_queryByType(Modal)).toBeNull();
  view.rerender(tree(false));
  expect(view.queryByRole('radio')).toBeNull();
});
