import { CameraCalibrationsController } from './camera-calibrations.controller';

describe('historical camera calibration read', () => {
  it('forwards only a positive exact revision and keeps legacy reads unchanged', () => {
    const service = { get: jest.fn() };
    const controller = new CameraCalibrationsController(service as never);
    controller.get('camera-a', 'tenant-a');
    expect(service.get).toHaveBeenLastCalledWith('tenant-a', 'camera-a');
    controller.get('camera-a', 'tenant-a', '2');
    expect(service.get).toHaveBeenLastCalledWith('tenant-a', 'camera-a', undefined, 2);
    for (const value of ['', '0', '-1', '01', '1.0', '9007199254740992', ['1', '2']])
      expect(() => controller.get('camera-a', 'tenant-a', value)).toThrow('positive calibration revision');
    expect(service.get).toHaveBeenCalledTimes(2);
  });
});
