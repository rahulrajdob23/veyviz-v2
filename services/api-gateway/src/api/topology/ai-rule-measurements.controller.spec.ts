import { GUARDS_METADATA, HTTP_CODE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ExactCrossingObservationV1Schema, ExactCrossingObservationReceiptV1Schema } from '@veyviz/shared/dist/domain/exact-crossing-observation';
import { InternalOrServiceClientMediaIngestGuard } from '../../auth/internal-or-service-client-media-ingest.guard';
import { AiRuleMeasurementsController } from './ai-rule-measurements.controller';

describe('crossing observation HTTP door', () => {
  it('requires the machine permission/camera guard on the versioned route', () => {
    const method = AiRuleMeasurementsController.prototype.ingestCrossingObservation;
    expect(Reflect.getMetadata(PATH_METADATA, method)).toBe('crossing-observations/v1');
    expect(Reflect.getMetadata(GUARDS_METADATA, method)).toContain(InternalOrServiceClientMediaIngestGuard);
  });
  it('passes the request machine principal without taking authority from the body', () => {
    const service = { ingestCrossingObservation: jest.fn().mockReturnValue({ data: { status: 'accepted' } }) };
    const controller = new AiRuleMeasurementsController(service as never);
    const body = ExactCrossingObservationV1Schema.parse({
      contractVersion: 'analytics.crossing-observation.v1', sourceEventId: 'crossing-1',
      registryId: 'camera-1', boundaryId: 'entrance', geometryId: 'entrance',
      calibrationVersion: 1, projectionSeq: 6, measurementBindingId: 'entrance-crossings',
      bindingRevisionId: 'binding-1', bindingHash: 'sha256:' + 'a'.repeat(64),
      geometryRevisionId: 'geometry-1', observedAt: '2026-10-30T07:00:09.000Z',
      entryDelta: 2, exitDelta: 0, observationSequence: 42,
      progress: { processedFrom: '2026-10-30T07:00:00.000Z',
        completeThrough: '2026-10-30T07:00:10.000Z', unknownIntervals: [] },
    });
    const user = { sub: 'verified-worker', tenantId: 'tenant-a', principalType: 'client',
      authnMethod: 'service-client-mtls' };
    controller.ingestCrossingObservation('tenant-a', body, { user } as never);
    expect(service.ingestCrossingObservation).toHaveBeenCalledWith('tenant-a', body, user);
  });
});


const observation = () => ({
  contractVersion: 'analytics.crossing-observation.v1', sourceEventId: 'crossing-42',
  registryId: 'camera-1', boundaryId: 'entrance', geometryId: 'entrance',
  calibrationVersion: 1, projectionSeq: 6, measurementBindingId: 'entrance-crossings',
  bindingRevisionId: 'binding-revision-1', bindingHash: 'sha256:' + 'a'.repeat(64),
  geometryRevisionId: 'geometry-revision-1', observedAt: '2026-10-30T07:00:09.000Z',
  entryDelta: 3, exitDelta: 1, observationSequence: 42,
  progress: { processedFrom: '2026-10-30T07:00:00.000Z',
    completeThrough: '2026-10-30T07:00:10.000Z', unknownIntervals: [] as Array<{ fromInclusive: string; toExclusive: string }> },
});

describe('machine crossing observation wire contract', () => {
  it('accepts directional zero and zero-heartbeat progress without inventing a crossing', () => {
    expect(ExactCrossingObservationV1Schema.parse({ ...observation(), entryDelta: 0, exitDelta: 0 }))
      .toMatchObject({ entryDelta: 0, exitDelta: 0, observationSequence: 42 });
  });
  it.each(['tenantId', 'publisherId', 'publisherGeneration', 'producerGeneration', 'sourceStream', 'source_message_id', 'siteId'])
    ('rejects caller-supplied authority %s', (key) => {
      expect(ExactCrossingObservationV1Schema.safeParse({ ...observation(), [key]: 'forged' }).success).toBe(false);
    });
  it.each(['entryDelta', 'exitDelta', 'observationSequence', 'projectionSeq', 'calibrationVersion'])
    ('rejects unsafe, fractional and negative %s', (key) => {
      for (const value of [Number.MAX_SAFE_INTEGER + 1, -1, 1.5, Infinity])
        expect(ExactCrossingObservationV1Schema.safeParse({ ...observation(), [key]: value }).success).toBe(false);
    });
  it.each(['2026-10-30T07:00:09Z', '2026-10-30T12:30:09.000+05:30', '2026-02-30T07:00:09.000Z'])
    ('requires the same canonical UTC millisecond instant as the progress owner: %s', (observedAt) => {
      expect(ExactCrossingObservationV1Schema.safeParse({ ...observation(), observedAt }).success).toBe(false);
    });
  it('requires observation time before the exclusive progress cutoff', () => {
    const body = observation(); body.observedAt = body.progress.completeThrough;
    expect(ExactCrossingObservationV1Schema.safeParse(body).success).toBe(false);
  });
  it('bounds unknown intervals without rejecting the owner-supported overlapping representation', () => {
    const body = observation();
    const gap = { fromInclusive: '2026-10-30T07:00:01.000Z', toExclusive: '2026-10-30T07:00:03.000Z' };
    body.progress.unknownIntervals = [gap, gap];
    expect(ExactCrossingObservationV1Schema.safeParse(body).success).toBe(true);
    body.progress.unknownIntervals = Array(257).fill(gap);
    expect(ExactCrossingObservationV1Schema.safeParse(body).success).toBe(false);
    for (const interval of [{ ...gap, fromInclusive: '2026-10-30T06:59:59.000Z' },
      { ...gap, toExclusive: '2026-10-30T07:00:11.000Z' }, { ...gap, toExclusive: gap.fromInclusive }]) {
      body.progress.unknownIntervals = [interval];
      expect(ExactCrossingObservationV1Schema.safeParse(body).success).toBe(false);
    }
  });
  it('requires a closed durable accepted receipt rather than a transport or invented duplicate result', () => {
    const body = observation();
    const receipt = { contractVersion: 'analytics.crossing-observation.receipt.v1', status: 'accepted',
      sourceEventId: body.sourceEventId, registryId: body.registryId, boundaryId: body.boundaryId,
      observationSequence: body.observationSequence, observedAt: body.observedAt,
      completeThrough: body.progress.completeThrough };
    expect(ExactCrossingObservationReceiptV1Schema.safeParse(receipt).success).toBe(true);
    expect(ExactCrossingObservationReceiptV1Schema.safeParse({ ...receipt, status: 'duplicate' }).success).toBe(false);
    expect(ExactCrossingObservationReceiptV1Schema.safeParse({ ...receipt, transportId: 'redis-42' }).success).toBe(false);
  });
});


describe('measurement batch HTTP door', () => {
  it('uses the machine guard and forwards the actual actor and forbidden shared header to the service', () => {
    const method = AiRuleMeasurementsController.prototype.ingestFrameBatch;
    expect(Reflect.getMetadata(PATH_METADATA, method)).toBe('measurement-frames/v2/batch');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, method)).toBe(200);
    expect(Reflect.getMetadata(GUARDS_METADATA, method)).toContain(InternalOrServiceClientMediaIngestGuard);
    const service = { ingestFrameBatch: jest.fn().mockReturnValue({ data: { version: 1, results: [] } }) };
    const controller = new AiRuleMeasurementsController(service as never);
    const user = { sub: 'worker-a', tenantId: 'tenant-a', principalType: 'client', authnMethod: 'service-client-mtls' };
    const body = { version: 1 as const, items: [{ frame: {}, workClaim: {} }] };
    expect(controller.ingestFrameBatch('tenant-a', body, { user } as never, 'header')).toEqual({ data: { version: 1, results: [] } });
    expect(service.ingestFrameBatch).toHaveBeenCalledWith('tenant-a', body, user, 'header');
  });
});

describe('assigned frame boundary',()=>{
  it('forwards the trusted request user and work header to the separate assigned route',()=>{
    const service={ingestAssignedFrame:jest.fn().mockReturnValue({data:'pending'})};
    const controller=new AiRuleMeasurementsController(service as never);
    const user={sub:'worker',tenantId:'tenant',principalType:'client',authnMethod:'service-client-mtls',roles:[],permissions:[],raw:{}};
    const body={eventId:'frame'};
    expect(controller.ingestAssignedFrame('tenant',body as never,{user} as never,'claim')).toEqual({data:'pending'});
    expect(service.ingestAssignedFrame).toHaveBeenCalledWith('tenant',body,user,'claim');
  });
});
