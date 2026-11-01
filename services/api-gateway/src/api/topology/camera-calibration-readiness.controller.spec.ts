import { CameraCalibrationReadinessController } from './camera-calibration-readiness.controller';

describe('readiness authenticated worker receipt', () => {
  it('binds worker identity to the service principal instead of the caller payload', () => {
    const ingest = jest.fn();
    const controller = new CameraCalibrationReadinessController({
      ingest,
    } as any);
    controller.ingest(
      'tenant-a',
      { workerId: 'impersonated-worker', registryId: 'camera-a' } as any,
      {
        user: {
          sub: 'authenticated-client',
          tenantId: 'tenant-a',
          principalType: 'client',
        },
      } as any,
    );
    expect(ingest).toHaveBeenCalledWith('tenant-a', {
      registryId: 'camera-a',
      workerId: 'authenticated-client',
    },expect.objectContaining({sub:'authenticated-client'}),undefined);
  });
});
