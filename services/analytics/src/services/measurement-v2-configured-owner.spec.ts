import type { Connection } from 'mongoose';
import { of } from 'rxjs';
import { MeasurementConfiguredEvaluationOwner } from './measurement-v2-configured-owner';
import { ConfiguredEvaluationUnavailable } from './measurement-v2-configured-authority';
import type { MeasurementWorkFence } from '@veyviz/contracts/dist/ai-measurement-work-v1';

describe('configured issuer Device Identity client contract', () => {
  const oldEnv = { ...process.env };
  const fence: MeasurementWorkFence = { tenantId: 'tenant-a', registryId: 'camera-a', assignmentId: 'assignment-a',
    measurementBindingIds: ['binding-a'], publisherId: 'publisher-a', installationRef: 'installation-a', sessionEpoch: 1,
    sourceInstanceId: 'source-a', workGeneration: 1, state: 'active', expiresAt: '2099-01-01T00:00:00.000Z' };
  const request = { tenantId: 'tenant-a', registryId: 'camera-a', publisherId: 'publisher-a', fence,
    projectionSeq: 1, calibrationVersion: 1 };
  afterEach(() => { process.env = { ...oldEnv }; });
  it('uses the dedicated Device Identity credential and exact owner selector envelope', async () => {
    delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'dedicated-fixture-token';
    process.env.INTERNAL_SERVICE_TOKEN = 'shared-decoy-fixture-token';
    const data = { fence, authorityEventId: 'authority-a', projectionSeq: 1, calibrationVersion: 1 };
    const send = jest.fn().mockReturnValue(of({ data }));
    const owner = new MeasurementConfiguredEvaluationOwner({} as Connection);
    (owner as any).client = { send };
    expect(await (owner as any).resolveWork(request)).toEqual(data);
    expect(send).toHaveBeenCalledWith({ cmd: 'device_identity.ai-work.resolve.v1' }, {
      tenantId: 'tenant-a', registryId: 'camera-a', publisherId: 'publisher-a', assignmentId: 'assignment-a',
      measurementBindingIds: ['binding-a'], installationRef: 'installation-a', sessionEpoch: 1,
      sourceInstanceId: 'source-a', internalToken: 'dedicated-fixture-token',
    });
  });
  it('refuses before any RPC when only the shared credential is present', async () => {
    delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
    delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'shared-decoy-fixture-token';
    const send = jest.fn(); const owner = new MeasurementConfiguredEvaluationOwner({} as Connection);
    (owner as any).client = { send };
    await expect((owner as any).resolveWork(request)).rejects.toBeInstanceOf(ConfiguredEvaluationUnavailable);
    expect(send).not.toHaveBeenCalled();
  });
});
