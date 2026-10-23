import { toTopologySyncCamera } from './topology-sync.utils';

describe('topology sync camera serialization', () => {
  it('publishes assigned AI rule intents without leaking stream secrets', () => {
    const camera = {
      id: 'agent-1-cam-01',
      agentId: 'agent-1',
      cameraId: 'cam-01',
      siteId: 'site-1',
      zoneId: 'zone-1',
      name: 'Entrance Camera',
      permitted: true,
      labels: ['entry'],
      rtspUrl: 'rtsp://must-not-leak',
      enabledAiRuleIntents: ['queue_zone', 'restricted_zone'],
      lnprEnabled: false,
      gateControlEnabled: false,
      lprFlowRole: 'bidirectional',
      streamPolicy: {
        aiHdEnabled: true,
        version: 3,
      },
    } as unknown as Parameters<typeof toTopologySyncCamera>[0];
    const result = toTopologySyncCamera(camera);

    expect(result).toEqual(
      expect.objectContaining({
        id: 'agent-1-cam-01',
        enabledAiRuleIntents: ['queue_zone', 'restricted_zone'],
        streamPolicy: expect.objectContaining({
          aiHdEnabled: true,
          version: 3,
        }),
      }),
    );
    expect(result).not.toHaveProperty('rtspUrl');
    expect(JSON.stringify(result)).not.toContain('rtsp://must-not-leak');
  });
});


it('machine opt-in retains exact native compiled identities while the strict legacy payload stays unchanged', () => {
  const fixture=require('../../../../artifacts/workflow-recovery-20261001/execution/drawing/D07-retained-compiled-fixture.json');
  const {toTopologySyncCameraCalibration}=require('./topology-sync.utils');
  const {CameraCalibrationSchema,CameraCalibrationCompiledSchema}=require('@veyviz/shared/dist/domain/camera-calibration');
  const model={...fixture.calibration,...fixture.calibration.audit,measurementConfigProjection:fixture.projection};
  const legacy=JSON.parse(JSON.stringify(toTopologySyncCameraCalibration(model)));
  const old=JSON.parse(JSON.stringify(toTopologySyncCameraCalibration({...model,measurementConfigProjection:undefined})));
  expect(legacy).toEqual(old);expect(CameraCalibrationSchema.safeParse(legacy).success).toBe(true);
  const opted=JSON.parse(JSON.stringify(toTopologySyncCameraCalibration(model,true)));
  expect(opted.measurementConfigProjection).toEqual(fixture.projection);
  expect(CameraCalibrationSchema.safeParse(opted).success).toBe(false);
  expect(CameraCalibrationCompiledSchema.safeParse(opted).success).toBe(true);
  expect(()=>toTopologySyncCameraCalibration({...model,measurementConfigProjection:{...fixture.projection,tenantId:'foreign'}},true)).toThrow();
  expect(()=>toTopologySyncCameraCalibration({...model,measurementConfigProjection:{...fixture.projection,rules:[{...fixture.projection.rules[0],ruleHash:'invalid'}]}},true)).toThrow();
});
