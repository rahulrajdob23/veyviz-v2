import type { ClientProxy } from '@nestjs/microservices';
import { of } from 'rxjs';
import {
  TOPOLOGY_OPERATOR_FACT_CONFIGURATION_COMMAND,
  TopologyOperatorFactConfigurationOwner,
  parseTopologyOperatorFactOwnerSnapshot,
} from './topology-operator-fact-configuration.owner';

const target = { tenantId: 'tenant-a', siteId: 'site-a' };
const policy = {
  contractVersion: 'site.business-time.v1' as const,
  ...target,
  version: 2,
  ianaTimezone: 'Asia/Kolkata',
  businessDayStartsAt: '07:00',
  boundaryDisambiguation: 'reject' as const,
  source: 'admin_confirmed' as const,
  effectiveFrom: '2026-09-01T01:30:00.000Z',
  confirmedBy: 'admin-a',
};
const reply = {
  authority: {
    ...target,
    siteLabel: 'Example Mall',
    policy,
    areas: [],
    boundarySets: [],
  },
  approvals: [],
};

describe('TopologyOperatorFactConfigurationOwner', () => {
  const v2Area = { cameraId: 'resource-a', areaId: 'geometry-a', label: 'People',
    calibrationVersion: 4, calibrationId: 'geometry-a', objectClass: 'person',
    effectiveFrom: '2026-09-06T01:30:00.000Z', measurementV2: {
      measurementBindingId: 'crowd', bindingRevisionId: 'revision-a', bindingHash: 'sha256:binding-a', projectionSeq: 2,
    } };
  it('accepts exact owner-issued V2 binding identity without changing legacy areas', () => {
    const result = parseTopologyOperatorFactOwnerSnapshot({ ...reply,
      authority: { ...reply.authority, areas: [v2Area] } }, target);
    expect(result.authority.areas).toEqual([v2Area]);
  });
  it.each([{ projectionSeq: 0 }, { bindingRevisionId: '' }, { extra: 'untrusted' }])('rejects malformed V2 identity %j', patch => {
    expect(() => parseTopologyOperatorFactOwnerSnapshot({ ...reply,
      authority: { ...reply.authority, areas: [{ ...v2Area, measurementV2: { ...v2Area.measurementV2, ...patch } }] } }, target)).toThrow();
  });

  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const originalTokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;

  beforeEach(() => {
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
  });

  afterEach(() => {
    if (originalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    if (originalTokenFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    else process.env.INTERNAL_SERVICE_TOKEN_FILE = originalTokenFile;
    jest.restoreAllMocks();
  });

  it('requests the exact site from Topology and accepts an honest configuration-only reply', async () => {
    const send = jest.fn().mockReturnValue(of(reply));
    const close = jest.fn().mockResolvedValue(undefined);
    const owner = new TopologyOperatorFactConfigurationOwner({
      send,
      close,
    } as unknown as ClientProxy);

    await expect(owner.read(target)).resolves.toEqual(reply);
    expect(send).toHaveBeenCalledWith(
      { cmd: TOPOLOGY_OPERATOR_FACT_CONFIGURATION_COMMAND },
      { ...target, internalToken: 'test-token' },
    );
    await owner.onModuleDestroy();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('rejects another customer/site and malformed policy instead of trusting the service reply', () => {
    expect(() =>
      parseTopologyOperatorFactOwnerSnapshot(
        {
          ...reply,
          authority: { ...reply.authority, tenantId: 'tenant-b' },
        },
        target,
      ),
    ).toThrow('mismatched customer or site');
    expect(() =>
      parseTopologyOperatorFactOwnerSnapshot(
        {
          ...reply,
          authority: { ...reply.authority, policy: { ...policy, ianaTimezone: 'Bad/Zone' } },
        },
        target,
      ),
    ).toThrow('invalid reporting policy');
  });

  it.each([{ allowedCameraIds: [] }, { allowedCameraIds: ['canonical-camera-a'] }])('forwards the exact authorized camera scope %j', async ({ allowedCameraIds }) => {
    const send = jest.fn().mockReturnValue(of(reply));
    const owner = new TopologyOperatorFactConfigurationOwner({ send } as unknown as ClientProxy);
    await expect(owner.read({ ...target, allowedCameraIds })).resolves.toEqual(reply);
    expect(send).toHaveBeenCalledWith(
      { cmd: TOPOLOGY_OPERATOR_FACT_CONFIGURATION_COMMAND },
      { ...target, allowedCameraIds, internalToken: 'test-token' },
    );
  });

  it('does not mistake absent owner records for zero or complete exterior coverage', () => {
    const parsed = parseTopologyOperatorFactOwnerSnapshot(reply, target);
    expect(parsed.authority.areas).toEqual([]);
    expect(parsed.authority.boundarySets).toEqual([]);
    expect(parsed.approvals).toEqual([]);
    expect(parsed.authority.policy).toEqual(policy);
  });
});
