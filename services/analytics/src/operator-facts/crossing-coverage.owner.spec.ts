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

it('creates independent request readers and keeps all operations on their selected backend', async () => {
  const makeProgress = () => ({
    latest: jest.fn().mockResolvedValue(request.toExclusive),
    read: jest.fn().mockResolvedValue({ completeThrough: request.toExclusive, observationSequence: 2 }),
    times: jest.fn().mockResolvedValue([request.toExclusive]),
  });
  const first = makeProgress(), second = makeProgress();
  const forRead = jest.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
  const owner = new CrossingCoverageOwner(config, { ...makeProgress(), forRead } as never);
  const read = owner.forRead();
  expect(await read.latest(request)).toBe(request.toExclusive);
  expect(await read.read(request)).toMatchObject({ quality: 'good' });
  expect(await read.times(request)).toEqual([request.toExclusive]);
  expect(forRead).toHaveBeenCalledTimes(1);
  expect(first.latest).toHaveBeenCalledTimes(2);
  expect(first.read).toHaveBeenCalledTimes(2);
  expect(first.times).toHaveBeenCalledTimes(2);
  await owner.forRead().latest(request);
  expect(forRead).toHaveBeenCalledTimes(2);
  expect(second.latest).toHaveBeenCalledTimes(2);
});

it('retains only the common verified prefix and refuses any missing source or changed receipt', async () => {
  const through = '2026-09-25T10:00:10.000Z';
  const contiguousThrough = jest.fn(async (access: { cameraId: string }) =>
    access.cameraId === 'camera-1' ? through : request.toExclusive);
  const read = jest.fn().mockResolvedValue({ completeThrough: request.toExclusive, observationSequence: 3 });
  const owner = new CrossingCoverageOwner(config, { contiguousThrough, read } as never);
  expect(await owner.contiguousThrough(request)).toBe(through);
  expect(read).toHaveBeenCalledWith(expect.objectContaining({ cameraId: 'camera-2' }),
    expect.objectContaining({ fromInclusive: request.fromInclusive, toExclusive: through }), 'site');
  read.mockResolvedValueOnce(null);
  expect(await owner.contiguousThrough(request)).toBeNull();
  contiguousThrough.mockResolvedValueOnce(null as never);
  expect(await owner.contiguousThrough(request)).toBeNull();
  expect(await owner.contiguousThrough({ ...request, tenantId: 'wrong-tenant' })).toBeNull();
  expect(await owner.contiguousThrough({ ...request, assignments: [request.assignments[0], request.assignments[0]] })).toBeNull();
});

it('reuses proofs only when every source qualified the exact same prefix', async () => {
  const contiguousThrough = jest.fn().mockResolvedValue(request.toExclusive);
  const read = jest.fn();
  const owner = new CrossingCoverageOwner(config, { contiguousThrough, read } as never);
  expect(await owner.contiguousThrough(request)).toBe(request.toExclusive);
  expect(contiguousThrough).toHaveBeenCalledTimes(2);
  expect(read).not.toHaveBeenCalled();
  contiguousThrough.mockResolvedValueOnce(null as never);
  expect(await owner.contiguousThrough(request)).toBeNull();
});
