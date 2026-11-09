import { TENANT_PURGE_COMMANDS } from '@veyviz/contracts';
import { HistoricalSessionService, type HistoricalSourceAuthority } from './historical-session.service';
import type { HistoricalSessionStore, HistoricalSessionRecord, NewHistoricalSession } from './historical-session.store';
import type { HistoricalControlGrant, HistoricalSourceCapability } from '@veyviz/contracts/dist/recording-historical-session';

const boot = '00000000-0000-4000-8000-000000000001';
/** Real session owner, with its external store/certificate/connector authorities controlled by this sequence fixture. */
function fixture(closeSucceeds: boolean) {
  const events: string[] = [];
  const rows = new Map<string, HistoricalSessionRecord>();
  const device = { certificateActive: true };
  const now = Date.now();
  const capability: HistoricalSourceCapability = { protocol: 'recording-historical-v1', binding: { tenantId: 'tenant', connectorId: 'connector', agentId: 'agent', connectorBootId: boot, cameraResourceId: 'canonical', cameraId: 'camera', sourceId: 'source', sourceVersion: 'v1', recorderId: 'recorder', channelId: '101' }, buildId: 'build', revision: 1, observedAt: now, expiresAt: now + 30000, available: true, from: now - 60000, to: now, maxRangeMs: 60000, maxSessions: 1, seek: true, pause: false, maxPauseMs: 0, rates: [1], codecs: ['h264'], routes: ['direct', 'turn'], livePriority: true };
  const store = {
    find: async (tenant: string, id: string) => structuredClone([...rows.values()].find(row => row.tenantId === tenant && row.id === id) ?? null),
    findRequest: async () => null,
    reserve: async (row: NewHistoricalSession) => { const saved = { ...row, slot: 0 }; rows.set(saved.id, structuredClone(saved)); return structuredClone(saved); },
    compareAndSet: async (row: HistoricalSessionRecord, patch: Partial<HistoricalSessionRecord>) => {
      if (rows.get(row.id)?.revision !== row.revision) return null;
      const saved = { ...row, ...patch, revision: row.revision + 1 }; rows.set(saved.id, structuredClone(saved)); return structuredClone(saved);
    },
    activeTenant: async (tenant: string) => structuredClone([...rows.values()].filter(row => row.tenantId === tenant && row.capacityLeaseActive)),
    due: async (_now: number, _limit: number, tenant?: string) => structuredClone([...rows.values()].filter(row => (!tenant || row.tenantId === tenant) && row.capacityLeaseActive && row.state === 'closing')),
    deleteClosedTenant: async (tenant: string) => { let count = 0; for (const row of rows.values()) if (row.tenantId === tenant && row.state === 'closed' && !row.capacityLeaseActive) { rows.delete(row.id); count++; } return count; },
  };
  const authority: HistoricalSourceAuthority = {
    readCapability: async () => capability,
    withActiveSource: async (_binding, write) => write(),
    verifyAcknowledgement: async proof => {
      if (!device.certificateActive || proof !== 'current-enrolled-certificate-proof') throw new Error('enrolled source proof denied');
      events.push('authenticated-physical-close');
    },
    purgeSources: async () => 1,
  };
  const reader = { close: async (command: HistoricalControlGrant) => {
    events.push('close-command');
    if (!closeSucceeds) return undefined;
    return { proof: 'current-enrolled-certificate-proof', acknowledgement: { sessionId: command.sessionId, commandId: command.commandId,
      revision: command.revision, binding: command.binding, state: 'closed', readerClosed: true, reason: 'none' } };
  } };
  const authorizer = { assertPurgeAllowed: async () => { events.push('phase-authorized'); } };
  const sessions = new HistoricalSessionService(store as unknown as HistoricalSessionStore, authority, reader, authorizer as never);
  const open = () => sessions.open({ tenantId: 'tenant', subject: 'reader', principalType: 'user', principalIds: ['reader'] },
    { cameraResourceId: 'canonical', sourceId: 'source', sourceVersion: 'v1', from: capability.from, to: capability.to, idempotencyKey: boot, acceptedCodecs: ['h264'] }, now);
  const runOwnerSequence = async () => {
    // This is the same source list the real Tenancy engine derives; its derive/order and
    // refusal-stops-the-walk behavior are exercised by tenancy/src/tenant-purge.spec.ts.
    for (const command of TENANT_PURGE_COMMANDS) {
      events.push(command);
      if (command === 'recordings.tenant.purge') await sessions.purgeTenant('tenant', 'approved-purge');
      if (command === 'device-identity.tenant.purge') {
        device.certificateActive = false; events.push('certificate-deleted');
      }
    }
  };
  return { sessions, open, runOwnerSequence, rows, events, device };
}

it('closes an active historical reader with current enrolled proof before the certificate owner is erased', async () => {
  const f = fixture(true); await f.open(); expect([...f.rows.values()][0].capacityLeaseActive).toBe(true);
  await f.runOwnerSequence();
  expect(f.events.indexOf('close-command')).toBeLessThan(f.events.indexOf('authenticated-physical-close'));
  expect(f.events.indexOf('authenticated-physical-close')).toBeLessThan(f.events.indexOf('certificate-deleted'));
  expect(f.device.certificateActive).toBe(false); expect(f.rows.size).toBe(0);
});
it('preserves certificate authority and the durable source binding when physical closure is not acknowledged', async () => {
  const f = fixture(false); await f.open();
  await expect(f.runOwnerSequence()).rejects.toMatchObject({ status: 409 });
  expect(f.device.certificateActive).toBe(true);
  expect(f.events).not.toContain('device-identity.tenant.purge'); expect(f.events).not.toContain('certificate-deleted');
  expect([...f.rows.values()][0]).toMatchObject({ state: 'closing', capacityLeaseActive: true });
});
