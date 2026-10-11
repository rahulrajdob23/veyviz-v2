/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import SettingsPage from './page';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
const mockTranslate = (key: string) => key;
const mockToast = jest.fn();
const mockSave = jest.fn(async () => 'saved');
jest.mock('next-intl', () => ({ useTranslations: () => mockTranslate }));
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { tenant: 'tenant', user: { email: 'reader@example.test' } }, status: 'authenticated' }) }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { principalType: 'user', principalIds: ['reader'], roles: [], permissions: ['report.recipients.configure'] }, loading: false }) }));
jest.mock('@/components/providers/menu-config-provider', () => ({ useMenuConfig: () => ({ topLevel: { lnpr: false, reports: false } }) }));
jest.mock('@/components/layout/menu-route-gate', () => ({ MenuRouteGate: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/pwa/pwa-install-entry', () => ({ PwaInstallEntry: () => null }));
jest.mock('@/hooks/use-toast', () => ({ toast: (...args: unknown[]) => mockToast(...args) }));
jest.mock('@/hooks/use-mock-data', () => ({ useSites: () => ({ sites: [], loading: false }), useAgents: () => ({ agents: [] }), useInventoryCameras: () => ({ cameras: [] }) }));
jest.mock('@/hooks/use-report-recipients-offline', () => ({ useReportRecipientsOffline: () => ({ emails: [], recipientSites: [], loading: false, saving: false, pendingSync: false, queueCount: 0, loadRecipients: jest.fn(), saveRecipients: mockSave }) }));

it('announces one persistent associated error and clears it after correction and a valid save', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ items: [] }) } as Response));
  try {
    await act(async () => { root.render(React.createElement(SettingsPage)); });
    const input = container.querySelector<HTMLInputElement>('[data-testid="report-email-input"]')!;
    const add = container.querySelector<HTMLButtonElement>('[data-testid="report-email-add-button"]')!;
    const change = async (value: string) => { await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }); };
    await change('invalid'); await act(async () => { add.click(); });
    const error = container.querySelector('#report-email-error');
    expect(error?.getAttribute('role')).toBe('alert');
    expect(error?.textContent).toBe('validationInvalidEmailDescription');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(error!.id);
    expect(container.querySelectorAll('#report-email-error')).toHaveLength(1);
    expect(mockToast).not.toHaveBeenCalled(); expect(mockSave).not.toHaveBeenCalled();
    await change('still-invalid'); expect(container.querySelector('#report-email-error')).not.toBeNull();
    await change('valid@example.test');
    expect(container.querySelector('#report-email-error')).toBeNull();
    expect(input.hasAttribute('aria-invalid')).toBe(false); expect(input.hasAttribute('aria-describedby')).toBe(false);
    await act(async () => { add.click(); });
    expect(mockSave).toHaveBeenCalledTimes(1); expect(mockSave).toHaveBeenCalledWith(['valid@example.test']);
    expect(input.value).toBe(''); expect(container.querySelector('#report-email-error')).toBeNull();
    expect(mockToast).toHaveBeenCalledTimes(1);
  } finally { await act(async () => { root.unmount(); }); container.remove(); globalThis.fetch = originalFetch; }
});
