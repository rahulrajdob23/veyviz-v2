import { MeasurementStreamRuntime } from './measurement-stream-runtime';
import type { MeasurementV2Service } from '../services/measurement-v2.service';

const savedEnv = { ...process.env };
afterEach(() => { process.env = { ...savedEnv }; });
it('default-off runtime creates no consumer; enabling without issued owner mapping stays explicitly unavailable', async () => {
  delete process.env.MEASUREMENT_V2_REDIS_INGEST_ENABLED;
  const off = new MeasurementStreamRuntime({} as MeasurementV2Service);
  await off.onApplicationBootstrap(); expect(off.health()).toEqual({ enabled: false, unavailable: undefined, consumer: undefined });
  await off.onModuleDestroy();
  process.env.MEASUREMENT_V2_REDIS_INGEST_ENABLED = 'true';
  const held = new MeasurementStreamRuntime({} as MeasurementV2Service);
  await held.onApplicationBootstrap();
  expect(held.health()).toEqual({ enabled: true, unavailable: 'issued_broker_mapping_unavailable', consumer: undefined });
  await held.onModuleDestroy();
});
