import { readAuthorizedCommandTowerCoreV3 } from './command-tower-authorized-read';

const tenantId = 'tenant-a';
const subject = 'actor-a';
const session = { kind: 'sid' as const, id: 'browser-session' };
const selection = {
  siteId: 'site-a', registryId: 'registry-a', incidentId: 'incident-a', eventId: 'event-a', cycleId: 'cycle-a',
};
const request = {
  version: 3, tenantId, coreWorkloadToken: 'core.fixture.token', browserAccessToken: 'access.fixture.token',
  resource: { kind: 'ticket', selection },
};

function fixture() {
  const browser = { tenantId, subject, session, expiresAt: Date.now() + 60_000 };
  const authority = {
    tenantId, subject, session, permissionId: 'operations.ledger.read', sessionActive: true,
    scope: {
      tenantId, expiresAt: browser.expiresAt + 1000, sites: [{
        siteId: selection.siteId, label: 'Site A',
        areas: [{ areaId: 'area-a', registryIds: [selection.registryId] }],
      }],
    },
  };
  const verifyCoreWorkload = jest.fn().mockResolvedValue(true);
  const verifyBrowserAccess = jest.fn().mockResolvedValue(browser);
  const resolve = jest.fn().mockResolvedValue(authority);
  const result = { available: true };
  const domain = { readCommandTowerTicketV3: jest.fn().mockResolvedValue(result), listCommandTowerSiteTicketsV3: jest.fn() };
  const deps = { enabled: true, verifyCoreWorkload, verifyBrowserAccess, currentAuthority: { resolve } };
  return { browser, authority, domain, deps, resolve, result };
}

it('requires accepted Core credentials before resolving browser authority', async () => {
  const { domain, deps, resolve } = fixture();
  const { coreWorkloadToken: _missing, ...missingCore } = request;
  await expect(readAuthorizedCommandTowerCoreV3(domain, missingCore, deps)).resolves.toBeNull();
  expect(deps.verifyCoreWorkload).not.toHaveBeenCalled();
  deps.verifyCoreWorkload.mockResolvedValueOnce(false);
  await expect(readAuthorizedCommandTowerCoreV3(domain, request, deps)).resolves.toBeNull();
  expect(deps.verifyCoreWorkload).toHaveBeenCalledWith(request.coreWorkloadToken);
  expect(deps.verifyBrowserAccess).not.toHaveBeenCalled();
  expect(resolve).not.toHaveBeenCalled();
  expect(domain.readCommandTowerTicketV3).not.toHaveBeenCalled();
});

it('rejects missing, foreign and expired browser authority before resolving IAM scope', async () => {
  const { browser, domain, deps, resolve } = fixture();
  deps.verifyBrowserAccess.mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...browser, tenantId: 'tenant-b' })
    .mockResolvedValueOnce({ ...browser, expiresAt: Date.now() - 1 });
  for (let attempt = 0; attempt < 3; attempt++) {
    await expect(readAuthorizedCommandTowerCoreV3(domain, request, deps)).resolves.toBeNull();
  }
  expect(deps.verifyBrowserAccess).toHaveBeenCalledWith(tenantId, request.browserAccessToken);
  expect(resolve).not.toHaveBeenCalled();
  expect(domain.readCommandTowerTicketV3).not.toHaveBeenCalled();
});

it('reads the exact ticket within the verified browser scope and discards it if scope changes', async () => {
  const { authority, browser, domain, deps, resolve, result } = fixture();
  await expect(readAuthorizedCommandTowerCoreV3(domain, request, deps)).resolves.toEqual(result);
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(resolve).toHaveBeenCalledWith({ tenantId, subject, session, permissionId: 'operations.ledger.read' },
    selection.siteId, browser.expiresAt);
  expect(domain.readCommandTowerTicketV3).toHaveBeenCalledWith({ ...authority.scope, expiresAt: browser.expiresAt },
    { tenantId, ...selection });
  expect(domain.listCommandTowerSiteTicketsV3).not.toHaveBeenCalled();

  resolve.mockResolvedValueOnce(authority).mockResolvedValueOnce({ ...authority, scope: {
    ...authority.scope, sites: [{ ...authority.scope.sites[0], areas: [
      { areaId: 'area-a', registryIds: [selection.registryId, 'registry-b'] },
    ] }],
  } });
  await expect(readAuthorizedCommandTowerCoreV3(domain, request, deps)).resolves.toBeNull();
  expect(domain.readCommandTowerTicketV3).toHaveBeenCalledTimes(2);
});

it('reports only the internal refusal phase without changing the read outcome', async () => {
  const { domain, deps, resolve, result } = fixture();
  const reportRefusal = jest.fn();

  deps.verifyCoreWorkload.mockResolvedValueOnce(false);
  deps.verifyBrowserAccess.mockResolvedValueOnce(null);
  resolve.mockRejectedValueOnce(new Error('internal fixture detail'));

  await expect(readAuthorizedCommandTowerCoreV3(domain, request, deps, reportRefusal)).resolves.toBeNull();
  await expect(readAuthorizedCommandTowerCoreV3(domain, request, deps, reportRefusal)).resolves.toBeNull();
  await expect(readAuthorizedCommandTowerCoreV3(domain, request, deps, reportRefusal)).resolves.toBeNull();
  await expect(readAuthorizedCommandTowerCoreV3(domain, request, deps, reportRefusal)).resolves.toEqual(result);

  expect(reportRefusal.mock.calls).toEqual([['workload'], ['session'], ['scope']]);
});
