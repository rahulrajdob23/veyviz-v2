import type { ExactCrossingAdapterConfig } from '../operator-first/exact-crossing-bridge-adapter';
import type { MongoCrossingProgressStore } from './crossing-progress.store';
import { CrossingCoverageOwner } from './crossing-coverage.owner';

const config = {
  contractVersion: 2,
  limits: { maxAssignments: 10 },
  assignments: [
    { tenantId: 'tenant', publisherId: 'publisher', publisherGeneration: 'boot',
      sourceStream: 'tenant:tenant:publisher:publisher:analytics:footfall',
      canonicalCameraId: 'camera-1', boundaryId: 'door-1', allowedContractVersions: [2] },
    { tenantId: 'tenant', publisherId: 'publisher', publisherGeneration: 'boot',
      sourceStream: 'tenant:tenant:publisher:publisher:analytics:footfall',
      canonicalCameraId: 'camera-2', boundaryId: 'door-2', allowedContractVersions: [2] },
  ],
} as ExactCrossingAdapterConfig;
const request = {
  tenantId: 'tenant', siteId: 'site', timePolicyVersion: 1,
  assignments: [{ cameraId: 'camera-1', boundaryId: 'door-1' },
    { cameraId: 'camera-2', boundaryId: 'door-2' }],
  fromInclusive: '2026-09-25T10:00:00.000Z',
  toExclusive: '2026-09-25T10:00:30.000Z',
};

it('uses the slowest approved exterior assignment and refuses a missing member', async () => {
  const latest = jest.fn(async (access: { cameraId: string }, siteId: string) => {
    expect(siteId).toBe('site');
    return access.cameraId === 'camera-1'
      ? '2026-09-25T10:00:40.000Z' : '2026-09-25T10:00:30.000Z';
  });
  const read = jest.fn(async (access: { cameraId: string }) =>
    access.cameraId === 'camera-1'
      ? { completeThrough: '2026-09-25T10:00:40.000Z', observationSequence: 2 }
      : { completeThrough: '2026-09-25T10:00:30.000Z', observationSequence: 1 });
  const owner = new CrossingCoverageOwner(config, { latest, read } as unknown as MongoCrossingProgressStore);
  expect(await owner.latest(request)).toBe(request.toExclusive);
  expect(await owner.read(request)).toMatchObject({ quality: 'good', completeThrough: request.toExclusive });
  read.mockResolvedValueOnce(null as never);
  expect(await owner.read(request)).toBeNull();
  expect(await owner.read({ ...request, assignments: [
    { cameraId: 'camera-1', boundaryId: 'wrong' }, request.assignments[1],
  ] })).toBeNull();
});
