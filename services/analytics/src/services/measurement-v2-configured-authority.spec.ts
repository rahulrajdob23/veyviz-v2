import { transportFixture } from '../measurement-stream/measurement-stream.fixture';
import { CONFIGURED_EVALUATION_CONTRACT, resolveConfiguredEvaluation, type ConfiguredEvaluationAuthorityPort } from './measurement-v2-configured-authority';
import { MeasurementV2Service } from './measurement-v2.service';

it('default new seam and caller-selected ready fields cannot bypass missing actual issued capability authority', async () => {
  const f = transportFixture('camera-a'), model = jest.fn(), writer = new MeasurementV2Service({ model } as never);
  await expect(writer.submitConfigured('tenant-a', 'worker-a', f.frame, f.fence,
    { contractVersion: CONFIGURED_EVALUATION_CONTRACT, authorityRef: 'pretend-issued', ready: true })).rejects.toMatchObject({ status: 503 });
  expect(await writer.submitConfiguredDurable('tenant-a', 'worker-a', f.frame, f.fence,
    { contractVersion: CONFIGURED_EVALUATION_CONTRACT, authorityRef: 'pretend-issued' }))
    .toEqual({ version: 1, disposition: 'retry', code: 'configured_evaluation_issued_authority_unavailable' });
  expect(model).not.toHaveBeenCalled();
});

it.each(['camera', 'generation', 'version', 'projection', 'expired'])('strictly refuses %s proof even from the fixture port', async kind => {
  const f = transportFixture('camera-a');
  const proof = { contractVersion: CONFIGURED_EVALUATION_CONTRACT, capabilityVersion: 1, authorityRef: 'issued-test-only', fence: f.fence,
    calibrationVersion: 1, projectionSeq: 1, expiresAt: f.fence.expiresAt };
  const changed = kind === 'camera' ? { ...proof, fence: { ...f.fence, registryId: 'camera-b' } } :
    kind === 'generation' ? { ...proof, fence: { ...f.fence, workGeneration: 2 } } :
    kind === 'version' ? { ...proof, capabilityVersion: 2 } : kind === 'projection' ? { ...proof, projectionSeq: 2 } :
      { ...proof, expiresAt: new Date(0).toISOString() };
  const port: ConfiguredEvaluationAuthorityPort = { resolveCurrent: async () => changed };
  await expect(resolveConfiguredEvaluation(port, 'tenant-a', 'worker-a', f.frame as never, f.fence,
    { contractVersion: CONFIGURED_EVALUATION_CONTRACT, authorityRef: 'issued-test-only' })).rejects.toThrow('configured_evaluation_issued_authority_unavailable');
});
