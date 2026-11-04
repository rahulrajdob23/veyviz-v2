/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { OperationsLedgerEntry } from './operations-ledger-entry';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let permissions = ['operations.ledger_visits.read'];
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { roles: ['viewer'], permissions, scopedPermissions: [] }, loading: false, error: null }) }));
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
jest.mock('./operations-ledger-workspace', () => ({ OperationsLedgerWorkspace: () => <p>Legacy Ledger</p> }));
jest.mock('./alerts-triage-audit', () => ({ AlertsTriageAudit: () => <p>Legacy audit</p> }));
jest.mock('./manual-guest-desk', () => ({ ManualGuestDesk: () => <p>Guest desk</p> }));
jest.mock('@/components/supervision/supervision-workspace', () => ({ SupervisionWorkspace: () => <p>Supervision workspace</p> }));

it('allows guest-only access without mounting legacy Ledger or incident audit', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<OperationsLedgerEntry hasIncident={false} />));
  expect(host.textContent).toContain('Guest desk'); expect(host.textContent).not.toContain('Legacy Ledger');
  await act(async () => root.render(<OperationsLedgerEntry hasIncident incidentId="incident" />));
  expect(host.textContent).not.toContain('Legacy audit'); expect(host.textContent).toContain('unavailable');
  permissions = ['operations.ledger.read'];
  await act(async () => root.render(<OperationsLedgerEntry hasIncident={false} />));
  expect(host.textContent).toContain('Legacy Ledger'); expect(host.textContent).toContain('Supervision workspace'); expect(host.textContent).not.toContain('Guest desk');
  await act(async () => root.unmount()); permissions = ['operations.ledger_visits.read'];
});
