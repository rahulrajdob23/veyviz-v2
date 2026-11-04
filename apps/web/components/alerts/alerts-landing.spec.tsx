/** @jest-environment jsdom */
import React, { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { AlertsLanding } from './alerts-landing';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));

it('mounts only the authorized Alerts child and holds both during access refresh or error', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const alertsRequest = jest.fn(); const policiesRequest = jest.fn();
  function Alerts() { useEffect(() => { alertsRequest(); }, []); return <p>Incidents</p>; }
  function Policies() { useEffect(() => { policiesRequest(); }, []); return <p>Policies</p>; }
  const host = document.createElement('div'); const root = createRoot(host);
  const render = async (loading: boolean, error: boolean, canReadAlerts: boolean, canReadPolicies: boolean) => {
    await act(async () => root.render(<AlertsLanding loading={loading} error={error} canReadAlerts={canReadAlerts} canReadPolicies={canReadPolicies}
      alerts={<Alerts />} policies={<Policies />} unavailable={<p>Unavailable</p>} />));
  };
  await render(true, false, true, true); expect(alertsRequest).not.toHaveBeenCalled(); expect(policiesRequest).not.toHaveBeenCalled();
  await render(false, true, true, true); expect(alertsRequest).not.toHaveBeenCalled(); expect(policiesRequest).not.toHaveBeenCalled();
  await render(false, false, false, true); expect(host.textContent).toContain('Policies'); expect(alertsRequest).not.toHaveBeenCalled(); expect(policiesRequest).toHaveBeenCalledTimes(1);
  await render(false, false, true, true); expect(host.textContent).toContain('Incidents'); expect(alertsRequest).toHaveBeenCalledTimes(1);
  await render(false, false, false, false); expect(host.textContent).toContain('Unavailable');
  await act(async () => root.unmount());
});
