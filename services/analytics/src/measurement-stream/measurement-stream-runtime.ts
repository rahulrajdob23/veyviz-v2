import { Inject, Injectable, Logger, Optional, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import Redis from 'ioredis';
import { readMeasurementV2Flags } from '@veyviz/shared/dist/domain/measurement-v2-flags';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import { isMeasurementV2StreamId } from '@veyviz/shared/dist/domain/redis-publisher';
import { MeasurementV2Service } from '../services/measurement-v2.service';
import { MeasurementStreamAuthority, type MeasurementStreamAuthorityPorts } from './measurement-stream-authority';
import { MeasurementStreamAdapter } from './measurement-stream-adapter';
import { MeasurementStreamConsumer } from './measurement-stream-consumer';

export const MEASUREMENT_STREAM_AUTHORITY_PORTS = Symbol('MEASUREMENT_STREAM_AUTHORITY_PORTS');

@Injectable()
export class MeasurementStreamRuntime implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MeasurementStreamRuntime.name);
  private redis?: Redis;
  private consumer?: MeasurementStreamConsumer;
  private timer?: ReturnType<typeof setTimeout>;
  private inFlight?: Promise<void>;
  private stopped = false;
  private unavailable?: string;
  private lastWarning = 0;

  constructor(private readonly writer: MeasurementV2Service,
    @Optional() @Inject(MEASUREMENT_STREAM_AUTHORITY_PORTS) private readonly ports?: MeasurementStreamAuthorityPorts) {}

  async onApplicationBootstrap() {
    if (!readMeasurementV2Flags(process.env).redisIngestEnabled) return;
    if (!this.ports) { this.unavailable = 'issued_broker_mapping_unavailable'; this.warn(); return; }
    const cutover = process.env.MEASUREMENT_V2_REDIS_START_ID ?? '';
    if (!isMeasurementV2StreamId(cutover)) {
      this.unavailable = 'measurement_numeric_cutover_missing'; this.warn(); return;
    }
    const url = resolveSecretEnvValue({ valueKeys: ['REDIS_URL'], fileKeys: ['REDIS_URL_FILE'], readFile: path => readFileSync(path, 'utf8') });
    if (!url) { this.unavailable = 'measurement_broker_unavailable'; this.warn(); return; }
    this.redis = new Redis(url, { lazyConnect: true, commandTimeout: 5000, maxRetriesPerRequest: 1 });
    this.redis.on('error', () => { this.unavailable = 'measurement_broker_unavailable'; });
    const adapter = new MeasurementStreamAdapter(this.writer, new MeasurementStreamAuthority(this.ports), cutover);
    this.consumer = new MeasurementStreamConsumer({ call: (...args) => this.redis!.call(args[0], ...args.slice(1)) },
      process.env.HOSTNAME?.trim() || 'analytics-measurement-worker', cutover,
      (fields, id) => adapter.accept(fields, id), (_id, code) => { this.unavailable = code; this.warn(); },
      (fields, id) => adapter.verify(fields,id));
    this.schedule();
  }

  health() { return { enabled: readMeasurementV2Flags(process.env).redisIngestEnabled,
    unavailable: this.unavailable, consumer: this.consumer?.health() }; }

  private schedule() {
    if (this.stopped || !this.consumer) return;
    this.timer = setTimeout(() => {
      this.inFlight = this.consumer!.pollOnce().then(() => {
        const health = this.consumer!.health();
        if (health.operatorRecoveryHold) this.unavailable = health.operatorRecoveryHold;
        else if (!health.retainedPayloadGap && health.retrying === 0) this.unavailable = undefined;
      })
        .catch(error => {
          if (this.consumer!.health().retainedPayloadGap) this.unavailable = 'measurement_retained_payload_or_reader_group_missing';
          else this.unavailable = error instanceof Error && [
            'measurement_reader_initialization_unavailable_operator_recovery_required', 'measurement_required_reader_set_changed',
          ].includes(error.message) ? error.message : 'measurement_broker_or_owner_unavailable';
          this.warn();
        })
        .finally(() => { this.inFlight = undefined; this.schedule(); });
    }, 1000);
    this.timer.unref();
  }
  private warn() {
    if (Date.now() - this.lastWarning < 60_000) return;
    this.lastWarning = Date.now(); this.logger.error(`measurement_stream_pending:${this.unavailable}`);
  }
  async onModuleDestroy() {
    this.stopped = true; if (this.timer) clearTimeout(this.timer);
    this.consumer?.stop(); await this.inFlight; this.redis?.disconnect();
  }
}
