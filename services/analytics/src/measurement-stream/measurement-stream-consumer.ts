import { MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP, MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY, isMeasurementV2StreamId } from '@veyviz/shared/dist/domain/redis-publisher';
import { DurableMeasurementOutcomeSchema, type DurableMeasurementOutcome } from './measurement-transport';

type RedisPort = { call(...args: string[]): Promise<unknown> };
const READ_COUNT = 16;
const RETRY_MS = 1000;

/** Atomic observation/first setup, not rollback: any partial Redis error fences subsequent setup. */
export const MEASUREMENT_READER_INITIALIZE = `
if #KEYS~=2 or #ARGV~=2 or KEYS[1]~='analytics:measurements:v2' or KEYS[2]~='analytics:measurements:v2:reader-contract' then
  return {0,'measurement_reader_contract_invalid'}
end
local ms,seq=string.match(ARGV[1],'^(%d+)%-(%d+)$')
local function canonical(part)
  return part and #part<=20 and (#part==1 or string.sub(part,1,1)~='0') and (#part<20 or part<='18446744073709551615')
end
if not canonical(ms) or not canonical(seq) or ARGV[2]~='{"version":1,"stream":"analytics:measurements:v2","group":"analytics-measurements-v2-d2","startId":"'..ARGV[1]..'"}' then
  return {0,'measurement_reader_contract_invalid'}
end
local function kind(key) local value=redis.call('TYPE',key); return value.ok end
local streamType=kind(KEYS[1]); local markerType=kind(KEYS[2])
if (streamType~='none' and streamType~='stream') or (markerType~='none' and markerType~='string') then return {0,'measurement_reader_type_invalid'} end
local marker=nil; if markerType=='string' then marker=redis.call('GET',KEYS[2]) end
local groups={}; if streamType=='stream' then groups=redis.call('XINFO','GROUPS',KEYS[1]) end
if marker then
  if marker~=ARGV[2] then return {0,'measurement_reader_contract_changed'} end
  if #groups~=1 then return {0,'measurement_reader_group_missing_or_changed'} end
  local name=nil
  for i=1,#groups[1],2 do if groups[1][i]=='name' then name=groups[1][i+1] end end
  if name~='analytics-measurements-v2-d2' then return {0,'measurement_reader_group_changed'} end
  return {1,'existing'}
end
if #groups~=0 then return {0,'measurement_reader_contract_unrecorded'} end
redis.call('XGROUP','CREATE',KEYS[1],'analytics-measurements-v2-d2',ARGV[1],'MKSTREAM')
redis.call('SET',KEYS[2],ARGV[2],'NX')
if redis.call('GET',KEYS[2])~=ARGV[2] then return {0,'measurement_reader_marker_unconfirmed'} end
return {1,'created'}
`;

/** Separate D2 group/metrics; a failing tenant never blocks fresh deliveries for another tenant. */
export class MeasurementStreamConsumer {
  private stopped = false;
  private reclaimCursor = '0-0';
  private retainedPayloadGap = false;
  private readonly retryAt = new Map<string, number>();

  constructor(private readonly redis: RedisPort, private readonly consumer: string, private readonly startId: string,
    private readonly accept: (fields: string[], id: string) => Promise<DurableMeasurementOutcome>,
    private readonly failed: (id: string, code: string) => Promise<void> | void) {
    if (!isMeasurementV2StreamId(startId) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(consumer))
      throw new Error('Measurement consumer needs explicit numeric cutover and bounded worker identity');
  }

  stop() { this.stopped = true; }
  health() { return { retainedPayloadGap: this.retainedPayloadGap, retrying: this.retryAt.size }; }

  private async initialize() {
    const marker = JSON.stringify({ version: 1, stream: MEASUREMENT_V2_REDIS_STREAM, group: MEASUREMENT_V2_REDIS_GROUP, startId: this.startId });
    const result = await this.redis.call('EVAL', MEASUREMENT_READER_INITIALIZE, '2', MEASUREMENT_V2_REDIS_STREAM,
      MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY, this.startId, marker);
    if (!Array.isArray(result) || result[0] !== 1) throw new Error('measurement_reader_initialization_unavailable_operator_recovery_required');
  }

  async pollOnce() {
    if (this.stopped || this.retainedPayloadGap) return;
    try {
      await this.initialize();
      const groups = await this.redis.call('XINFO', 'GROUPS', MEASUREMENT_V2_REDIS_STREAM);
      if (!Array.isArray(groups) || groups.length !== 1 || !Array.isArray(groups[0]) ||
        groups[0].indexOf('name') < 0 || groups[0][groups[0].indexOf('name') + 1] !== MEASUREMENT_V2_REDIS_GROUP)
        throw new Error('measurement_required_reader_set_changed');
      await this.read(false);
      if (this.stopped || this.retainedPayloadGap) return;
      const reclaimed = await this.redis.call('XAUTOCLAIM', MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP,
        this.consumer, String(RETRY_MS), this.reclaimCursor, 'COUNT', String(READ_COUNT));
      if (!Array.isArray(reclaimed) || typeof reclaimed[0] !== 'string' || !isMeasurementV2StreamId(reclaimed[0]))
        throw new Error('invalid_measurement_reclaim_response');
      this.reclaimCursor = reclaimed[0];
      if (Array.isArray(reclaimed[2]) && reclaimed[2].length) {
        this.retainedPayloadGap = true;
        for (const id of reclaimed[2]) await this.failed(String(id), 'measurement_retained_payload_missing');
        return;
      }
      await this.process(reclaimed[1]);
      if (!this.stopped && !this.retainedPayloadGap) await this.read(true);
    } catch (error) {
      if (error instanceof Error && error.message.includes('NOGROUP')) {
        this.retainedPayloadGap = true; await this.failed('', 'measurement_reader_group_lost_operator_recovery_required');
      }
      throw error;
    }
  }

  private async read(fresh: boolean) {
    const response = await this.redis.call('XREADGROUP', 'GROUP', MEASUREMENT_V2_REDIS_GROUP, this.consumer,
      'COUNT', String(READ_COUNT), ...(fresh ? ['BLOCK', '1000'] : []), 'STREAMS', MEASUREMENT_V2_REDIS_STREAM, fresh ? '>' : '0');
    if (response === null) return;
    if (!Array.isArray(response)) throw new Error('invalid_measurement_read_response');
    for (const batch of response) {
      if (!Array.isArray(batch) || batch[0] !== MEASUREMENT_V2_REDIS_STREAM) throw new Error('invalid_measurement_read_response');
      await this.process(batch[1]);
    }
  }

  private async process(entries: unknown) {
    if (!Array.isArray(entries) || entries.length > READ_COUNT) throw new Error('invalid_measurement_entry_batch');
    for (const entry of entries) {
      if (this.stopped || this.retainedPayloadGap) return;
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !isMeasurementV2StreamId(entry[0])) throw new Error('invalid_measurement_entry');
      const [id, fields] = entry;
      if (fields === null) { this.retainedPayloadGap = true; await this.failed(id, 'measurement_retained_payload_missing'); return; }
      if (!Array.isArray(fields) || fields.some(value => typeof value !== 'string')) throw new Error('invalid_measurement_fields');
      if ((this.retryAt.get(id) ?? 0) > Date.now()) continue;
      try {
        const outcome = DurableMeasurementOutcomeSchema.parse(await this.accept(fields, id));
        if (outcome.disposition === 'retry') { await this.retry(id, outcome.code); continue; }
        const ack = await this.redis.call('XACK', MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP, id);
        if (ack !== 0 && ack !== 1) throw new Error('invalid_measurement_ack_response');
        this.retryAt.delete(id);
      } catch { await this.retry(id, 'measurement_accept_or_ack_unconfirmed'); }
    }
  }

  private async retry(id: string, code: string) {
    if (!this.retryAt.has(id) && this.retryAt.size >= 128) throw new Error('measurement_retry_backlog_exceeded');
    this.retryAt.set(id, Date.now() + RETRY_MS);
    await this.failed(id, code);
  }
}
