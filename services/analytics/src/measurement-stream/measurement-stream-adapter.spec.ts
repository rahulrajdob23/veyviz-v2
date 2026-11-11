import { MeasurementStreamAdapter } from './measurement-stream-adapter';
import { MeasurementStreamAuthority } from './measurement-stream-authority';
import { MeasurementBrokerEnvelopeSchema, DurableMeasurementOutcomeSchema } from './measurement-transport';
import { transportFixture } from './measurement-stream.fixture';

it('default-unavailable issued mapping never becomes caller-selected authority', async () => {
  const fixture = transportFixture('camera-a');
  const writer = { submitDurable: jest.fn(), recordTransportRejection: jest.fn() };
  expect(await new MeasurementStreamAdapter(writer, new MeasurementStreamAuthority(), '0-0').accept(fixture.fields(), '2000-0'))
    .toEqual({ version: 1, disposition: 'retry', code: 'issued_broker_mapping_unavailable' });
  expect(writer.submitDurable).not.toHaveBeenCalled(); expect(writer.recordTransportRejection).not.toHaveBeenCalled();
});

it('uses the issued logical producer and freshly resolves the unchanged claim for every redelivery', async () => {
  const fixture = transportFixture('camera-a');
  const resolveCurrentWork = jest.fn(fixture.ports.resolveCurrentWork);
  const submitDurable = jest.fn(async (_tenant: string, _publisher: string, _input: unknown, _assignment: unknown, _delivery: unknown) => ({ version: 1 as const, disposition: 'committed' as const,
    receipt: { eventId: fixture.frame.eventId, result: 'accepted' as const } }));
  const adapter = new MeasurementStreamAdapter({ submitDurable, recordTransportRejection: jest.fn() },
    new MeasurementStreamAuthority({ ...fixture.ports, resolveCurrentWork }), '0-0');
  await adapter.accept(fixture.fields(), '2000-0'); await adapter.accept(fixture.fields(), '2001-0');
  expect(resolveCurrentWork).toHaveBeenCalledTimes(2);
  expect(resolveCurrentWork).toHaveBeenLastCalledWith(fixture.route, 'camera-a', fixture.workClaim);
  expect(submitDurable).toHaveBeenLastCalledWith('tenant-a', 'worker-a', fixture.frame, fixture.fence, expect.objectContaining({cut:'0-0',deliveryId:'2001-0'}));
  expect(submitDurable.mock.calls[0][2]).not.toHaveProperty('workClaim');
});

it.each(['tenant', 'camera', 'claim'])('refuses changed %s authority without a business writer call', async kind => {
  const fixture = transportFixture('camera-a');
  const changed = { ...fixture.fence, ...(kind === 'tenant' ? { tenantId: 'tenant-b' } :
    kind === 'camera' ? { registryId: 'camera-b' } : { workGeneration: 2 }) };
  const writer = { submitDurable: jest.fn(), recordTransportRejection: jest.fn() };
  const adapter = new MeasurementStreamAdapter(writer, new MeasurementStreamAuthority({ ...fixture.ports,
    resolveCurrentWork: async () => ({ ...fixture.authority, fence: changed }) }), '0-0');
  expect((await adapter.accept(fixture.fields(), '2000-0')).disposition).toBe('retry');
  expect(writer.submitDurable).not.toHaveBeenCalled();
});

it('composes strict nested schemas and only records malformed content through the issued owner port', async () => {
  const fixture = transportFixture('camera-a');
  const bad = { version: 1, frame: { ...fixture.frame, forgedTenantAuthority: true }, workClaim: fixture.workClaim };
  expect(MeasurementBrokerEnvelopeSchema.safeParse(bad).success).toBe(false);
  expect(MeasurementBrokerEnvelopeSchema.safeParse({ version: 1, frame: fixture.frame,
    workClaim: { ...fixture.workClaim, tenantId: 'tenant-b' } }).success).toBe(false);
  const recordTransportRejection = jest.fn(async (..._args: unknown[]) => ({ version: 1 as const, disposition: 'rejection-recorded' as const,
    receipt: { eventId: `transport:${'a'.repeat(64)}`, result: 'rejected' as const, reason: 'schema_invalid' as const } }));
  const writer = { submitDurable: jest.fn(), recordTransportRejection };
  expect((await new MeasurementStreamAdapter(writer, new MeasurementStreamAuthority(fixture.ports), '0-0').accept(fixture.fields(bad), '2000-0')).disposition)
    .toBe('rejection-recorded');
  expect(writer.submitDurable).not.toHaveBeenCalled();
  expect(recordTransportRejection.mock.calls[0].slice(0, 3)).toEqual(['tenant-a', 'worker-a', fixture.sourceIdentity]);
  expect(JSON.stringify(recordTransportRejection.mock.calls[0])).not.toContain('forgedTenantAuthority');
  expect(DurableMeasurementOutcomeSchema.safeParse({ version: 1, disposition: 'committed',
    receipt: { eventId: 'wrong', result: 'accepted', forgedAuthority: true } }).success).toBe(false);
});

it('accepts the actual current-work response without inventing a stream variant', async () => {
  const fixture = transportFixture('camera-a');
  const { streamVariant: _streamVariant, ...current } = fixture.authority;
  const authority = new MeasurementStreamAuthority({ ...fixture.ports, resolveCurrentWork: async () => current });
  const frame=MeasurementBrokerEnvelopeSchema.parse({version:1,frame:fixture.frame,workClaim:fixture.workClaim}).frame;
  const resolved = await authority.currentWork(fixture.route, frame, fixture.workClaim);
  expect(resolved).not.toHaveProperty('streamVariant'); expect(resolved.fence).toEqual(fixture.fence);
  const submitDurable = jest.fn(async () => ({ version: 1 as const, disposition: 'committed' as const,
    receipt: { eventId: fixture.frame.eventId, result: 'accepted' as const } }));
  expect((await new MeasurementStreamAdapter({ submitDurable, recordTransportRejection: jest.fn() }, authority, '0-0')
    .accept(fixture.fields(), '2000-0')).disposition).toBe('committed');
  expect(submitDurable).toHaveBeenCalledWith('tenant-a', 'worker-a', fixture.frame, fixture.fence, expect.objectContaining({cut:'0-0',deliveryId:'2000-0'}));
});
