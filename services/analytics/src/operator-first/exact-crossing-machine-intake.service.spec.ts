import { HttpException } from '@nestjs/common';
import type { Connection } from 'mongoose';
import * as bridge from './exact-crossing-bridge-adapter';
import { ExactCrossingError } from './exact-crossing-ledger';
import { ExactCrossingMachineIntakeService } from './exact-crossing-machine-intake.service';

describe('machine crossing owner response boundary', () => {
  afterEach(() => jest.restoreAllMocks());
  const setup = () => {
    const acceptMachineObservation = jest.fn();
    const service = new ExactCrossingMachineIntakeService({} as Connection);
    Reflect.set(service, 'adapter', Promise.resolve({ acceptMachineObservation }));
    return { service, acceptMachineObservation };
  };

  it('advertises only a valid v2 assignment for the requested tenant', () => {
    const loader = jest.spyOn(bridge, 'loadExactCrossingAdapterConfig');
    const service = new ExactCrossingMachineIntakeService({} as Connection);
    loader.mockReturnValue(null);
    expect(service.supportsTenant('tenant-a')).toBe(false);
    const config = { contractVersion: 1, assignments: [{ tenantId: 'tenant-a', allowedContractVersions: [2] }] } as unknown as bridge.ExactCrossingAdapterConfig;
    loader.mockReturnValue(config);
    expect(service.supportsTenant('tenant-a')).toBe(false);
    config.contractVersion = 2;
    config.assignments[0].allowedContractVersions = [1];
    expect(service.supportsTenant('tenant-a')).toBe(false);
    config.assignments[0].allowedContractVersions = [2];
    expect(service.supportsTenant('tenant-b')).toBe(false);
    expect(service.supportsTenant('tenant-a')).toBe(true);
    loader.mockImplementation(() => { throw new Error('invalid configuration'); });
    expect(service.supportsTenant('tenant-a')).toBe(false);
  });

  it('commissions only a matching camera with required issued configuration', () => {
    const service = new ExactCrossingMachineIntakeService({} as Connection);
    const assignment = { tenantId: 'tenant-a', canonicalCameraId: 'camera-a', boundaryId: 'line',
      allowedContractVersions: [2], requireIssuedConfiguration: true };
    jest.spyOn(bridge, 'loadExactCrossingAdapterConfig').mockReturnValue({
      contractVersion: 2, assignments: [assignment, { ...assignment, boundaryId: 'legacy-line',
        requireIssuedConfiguration: undefined }],
    } as unknown as bridge.ExactCrossingAdapterConfig);
    expect(service.commissioningBoundaries('tenant-a', 'camera-a')).toEqual(['line']);
    expect(service.commissioningBoundaries('tenant-a', 'camera-b')).toEqual([]);
    expect(service.commissioningBoundaries('tenant-b', 'camera-a')).toEqual([]);
  });

  it('returns the committed owner receipt with authenticated authority unchanged', async () => {
    const s = setup(), body = { sourceEventId: 'event' }, receipt = { status: 'accepted', sourceEventId: 'event' };
    s.acceptMachineObservation.mockResolvedValue(receipt);
    expect(await s.service.submit('tenant-a', 'client-a', body)).toBe(receipt);
    expect(s.acceptMachineObservation).toHaveBeenCalledWith({ tenantId: 'tenant-a', publisherId: 'client-a' }, body);
  });

  it.each([
    ['unresolved_scope', 403], ['invalid_item', 400], ['configuration_stale', 409],
    ['configuration_unavailable', 409], ['configuration_invalid', 409],
  ] as const)('maps known adapter %s to safe %s', async (code, status) => {
    const s = setup(); s.acceptMachineObservation.mockRejectedValue(new bridge.ExactCrossingAdapterError(code));
    try { await s.service.submit('tenant-a', 'client-a', {}); throw new Error('Expected rejection'); }
    catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(status);
      expect((error as HttpException).getResponse()).toMatchObject({ code, retryable: false });
    }
  });

  it.each([['content_conflict', 409], ['forbidden', 403], ['unsafe_total', 400]] as const)
  ('preserves ledger %s without leaking persistence details', async (code, status) => {
    const s = setup(); s.acceptMachineObservation.mockRejectedValue(new ExactCrossingError(code));
    await expect(s.service.submit('tenant-a', 'client-a', {})).rejects.toMatchObject({ status });
  });

  it.each([new ExactCrossingError('persistence_unavailable', true), new Error('private Mongo connection and document')])
  ('keeps unknown commit/persistence outcomes retryable with a stable public error', async failure => {
    const s = setup(); s.acceptMachineObservation.mockRejectedValue(failure);
    try { await s.service.submit('tenant-a', 'client-a', {}); throw new Error('Expected rejection'); }
    catch (error) {
      expect((error as HttpException).getStatus()).toBe(503);
      expect((error as HttpException).getResponse()).toEqual({ code: 'crossing_intake_unavailable', retryable: true });
      expect(JSON.stringify((error as HttpException).getResponse())).not.toContain('private');
    }
  });

  it('does not claim acceptance while the exact writer is disabled', async () => {
    jest.spyOn(bridge, 'loadExactCrossingAdapterConfig').mockReturnValue(null);
    const initialize = jest.spyOn(bridge.ExactCrossingBridgeAdapter, 'initialize');
    const service = new ExactCrossingMachineIntakeService({} as Connection);
    await expect(service.submit('tenant-a', 'client-a', {})).rejects.toMatchObject({ status: 503 });
    expect(initialize).not.toHaveBeenCalled();
  });

  it('retries a failed initialization using the existing connection instead of caching failure', async () => {
    jest.spyOn(bridge, 'loadExactCrossingAdapterConfig').mockReturnValue({} as bridge.ExactCrossingAdapterConfig);
    const receipt = { status: 'accepted', sourceEventId: 'event' };
    const writer = { acceptMachineObservation: jest.fn(async () => receipt) } as unknown as bridge.ExactCrossingBridgeAdapter;
    const initialize = jest.spyOn(bridge.ExactCrossingBridgeAdapter, 'initialize')
      .mockRejectedValueOnce(new bridge.ExactCrossingAdapterError('activation_unavailable'))
      .mockResolvedValueOnce(writer);
    const connection = {} as Connection, service = new ExactCrossingMachineIntakeService(connection);
    await expect(service.submit('tenant-a', 'client-a', {})).rejects.toMatchObject({ status: 503 });
    expect(await service.submit('tenant-a', 'client-a', {})).toBe(receipt);
    expect(initialize).toHaveBeenCalledTimes(2);
    expect(initialize).toHaveBeenLastCalledWith({}, connection);
  });
});
