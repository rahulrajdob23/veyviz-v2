/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { IncidentSummaryDetails } from './incident-summary-details';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockAccess = { roles: ['viewer'], permissions: ['alerts.alerts.read'] };
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: mockAccess }) }));
jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));

describe('incident troubleshooting disclosure', () => {
  it.each([
    [['viewer'], ['alerts.alerts.read'], false],
    [['admin'], [], false],
    [['admin'], ['alerts.alerts.read'], true],
  ])('requires admin role and alert read access: %j, %j', async (roles, permissions, visible) => {
    mockAccess = { roles: roles as string[], permissions: permissions as string[] };
    const host = document.createElement('div');
    const root = createRoot(host);
    await act(async () => { root.render(<IncidentSummaryDetails summary="Operator summary" payload={{ aiRule: { ruleId: 'internal-rule-id' }, sourceSystem: 'internal-source' }} />); });
    expect(host.textContent).toContain('Operator summary');
    expect(Boolean(host.querySelector('details'))).toBe(visible);
    expect(host.textContent?.includes('internal-rule-id')).toBe(visible);
    expect(host.querySelector('details')?.hasAttribute('open') ?? false).toBe(false);
    await act(async () => { root.unmount(); });
  });
});
