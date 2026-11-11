import { MEASUREMENT_V2_REDIS_STREAM, MEASUREMENT_V2_REDIS_GROUP, MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY, isMeasurementV2StreamId } from '@veyviz/shared/dist/domain/redis-publisher';
import { MEASUREMENT_V2_LIMITS } from '@veyviz/shared/dist/domain/measurement-v2';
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

/** Sole-reader terminal cleanup; caller has already confirmed the exact Mongo disposition.
 * Prevalidation precedes writes. A runtime error may leave partial progress and must be retried. */
export const MEASUREMENT_TERMINAL_ACK_DELETE = `
if #KEYS~=2 or #ARGV~=2 or KEYS[1]~='analytics:measurements:v2' or KEYS[2]~='analytics:measurements:v2:reader-contract' then
  return {0,'measurement_terminal_contract_invalid'}
end
local function parts(id)
  local ms,seq=string.match(id,'^(%d+)%-(%d+)$')
  local function valid(part)
    return part and #part<=20 and (#part==1 or string.sub(part,1,1)~='0') and (#part<20 or part<='18446744073709551615')
  end
  if valid(ms) and valid(seq) then return ms,seq end
end
local ms,seq=parts(ARGV[1]); local startMs,startSeq=parts(ARGV[2])
if not ms or not startMs then return {0,'measurement_terminal_contract_invalid'} end
local function before(am,as,bm,bs)
  if #am~=#bm then return #am<#bm end
  if am~=bm then return am<bm end
  if #as~=#bs then return #as<#bs end
  return as<bs
end
if not before(startMs,startSeq,ms,seq) then return {0,'measurement_terminal_entry_not_delivered'} end
local streamType=redis.call('TYPE',KEYS[1]); local markerType=redis.call('TYPE',KEYS[2])
if streamType.ok~='stream' or markerType.ok~='string' then return {0,'measurement_terminal_contract_unavailable'} end
local expected='{"version":1,"stream":"analytics:measurements:v2","group":"analytics-measurements-v2-d2","startId":"'..ARGV[2]..'"}'
if redis.call('GET',KEYS[2])~=expected then return {0,'measurement_terminal_contract_changed'} end
local groups=redis.call('XINFO','GROUPS',KEYS[1])
if #groups~=1 then return {0,'measurement_terminal_reader_set_changed'} end
local name=nil; local last=nil
for i=1,#groups[1],2 do
  if groups[1][i]=='name' then name=groups[1][i+1] end
  if groups[1][i]=='last-delivered-id' then last=groups[1][i+1] end
end
if name~='analytics-measurements-v2-d2' or not last then return {0,'measurement_terminal_reader_set_changed'} end
local lm,ls=parts(last)
if not lm then return {0,'measurement_terminal_reader_set_changed'} end
if before(lm,ls,ms,seq) then return {0,'measurement_terminal_entry_not_delivered'} end
local pending=redis.call('XPENDING',KEYS[1],name,ARGV[1],ARGV[1],1)
local payload=redis.call('XRANGE',KEYS[1],ARGV[1],ARGV[1],'COUNT',1)
if #pending>0 and #payload==0 then return {0,'measurement_terminal_payload_missing'} end
if #pending==0 and #payload==0 then return {1,'already_removed'} end
if not redis.acl_check_cmd or not redis.acl_check_cmd('XACK',KEYS[1],name,ARGV[1]) or not redis.acl_check_cmd('XDEL',KEYS[1],ARGV[1]) then
  return {0,'measurement_terminal_acl_unavailable'}
end
if #pending>0 and redis.call('XACK',KEYS[1],name,ARGV[1])~=1 then return {0,'measurement_terminal_ack_unconfirmed'} end
if redis.call('XDEL',KEYS[1],ARGV[1])~=1 then return {0,'measurement_terminal_delete_unconfirmed'} end
return {1,'removed'}
`;

/** Read one bounded retained payload without changing transport state. */
export const MEASUREMENT_RETAINED_TERMINAL_FIELDS = `
if #KEYS~=1 or #ARGV~=1 or KEYS[1]~='analytics:measurements:v2' then return {0,'contract_unavailable'} end
local rows=redis.call('XRANGE',KEYS[1],ARGV[1],ARGV[1],'COUNT',1)
if #rows~=1 or rows[1][1]~=ARGV[1] then return {0,'payload_unavailable'} end
local fields=rows[1][2]
if #fields>16 or #fields%2~=0 then return {0,'bounds_unavailable'} end
local bytes=0;for _,field in ipairs(fields) do bytes=bytes+#field end
if bytes>${MEASUREMENT_V2_LIMITS.maxFrameBytes + 8192} then return {0,'bounds_unavailable'} end
return {1,fields}
`;

/** Startup detection only; retained rows require an independently verified durable proof. */
export const MEASUREMENT_READER_RETENTION_AUDIT = `
if #KEYS~=2 or #ARGV~=1 or KEYS[1]~='analytics:measurements:v2' or KEYS[2]~='analytics:measurements:v2:reader-contract' then return {0,'contract_unavailable'} end
local function less(a,b)
  local am,as=string.match(a,'^(%d+)%-(%d+)$'); local bm,bs=string.match(b,'^(%d+)%-(%d+)$')
  if not am or not bm or #am>20 or #as>20 or #bm>20 or #bs>20 then return nil end
  if #am~=#bm then return #am<#bm end
  if am~=bm then return am<bm end
  if #as~=#bs then return #as<#bs end
  return as<bs
end
if less(ARGV[1],ARGV[1])==nil then return {0,'contract_unavailable'} end
local st=redis.call('TYPE',KEYS[1]); local mt=redis.call('TYPE',KEYS[2])
if st.ok~='stream' or mt.ok~='string' then return {0,'contract_unavailable'} end
local expected='{"version":1,"stream":"analytics:measurements:v2","group":"analytics-measurements-v2-d2","startId":"'..ARGV[1]..'"}'
if redis.call('GET',KEYS[2])~=expected then return {0,'contract_unavailable'} end
local groups=redis.call('XINFO','GROUPS',KEYS[1])
if #groups~=1 then return {0,'contract_unavailable'} end
local name=nil; local last=nil
for i=1,#groups[1],2 do
  if groups[1][i]=='name' then name=groups[1][i+1] end
  if groups[1][i]=='last-delivered-id' then last=groups[1][i+1] end
end
if name~='analytics-measurements-v2-d2' or not last or less(last,last)==nil or less(last,ARGV[1]) then return {0,'contract_unavailable'} end
if redis.call('XLEN',KEYS[1])>128 then return {0,'bounds_unavailable'} end
local summary=redis.call('XPENDING',KEYS[1],name)
if summary[1]>128 then return {0,'bounds_unavailable'} end
local pending=redis.call('XPENDING',KEYS[1],name,'-','+',128)
if #pending~=summary[1] then return {0,'bounds_unavailable'} end
local pendingIds={}; for _,entry in ipairs(pending) do pendingIds[entry[1]]=true end
local rows=redis.call('XRANGE',KEYS[1],'-','+','COUNT',128); local retained={}; local orphan=nil
for _,row in ipairs(rows) do
  retained[row[1]]=true
  if less(row[1],row[1])==nil then return {0,'contract_unavailable'} end
  if less(ARGV[1],row[1]) and not less(last,row[1]) and not pendingIds[row[1]] and not orphan then orphan=row end
end
for id,_ in pairs(pendingIds) do if not retained[id] then return {0,'retained_payload_missing',id} end end
if orphan then
  if #orphan[2]>16 or #orphan[2]%2~=0 then return {0,'bounds_unavailable'} end
  local bytes=0; for _,field in ipairs(orphan[2]) do bytes=bytes+#field end
  if bytes>${MEASUREMENT_V2_LIMITS.maxFrameBytes + 8192} then return {0,'bounds_unavailable'} end
  return {0,'terminal_partial_cleanup',orphan}
end
return {1,'consistent'}
`;

/** Separate D2 group/metrics; a failing tenant never blocks fresh deliveries for another tenant. */
export class MeasurementStreamConsumer {
  private stopped = false;
  private reclaimCursor = '0-0';
  private retainedPayloadGap = false;
  private startupAudited = false;
  private operatorRecoveryHold?: string;
  private readonly retryAt = new Map<string, number>();
  private readonly terminalCleanup = new Set<string>();

  constructor(private readonly redis: RedisPort, private readonly consumer: string, private readonly startId: string,
    private readonly accept: (fields: string[], id: string) => Promise<DurableMeasurementOutcome>,
    private readonly failed: (id: string, code: string) => Promise<void> | void,
    private readonly verify?: (fields: string[], id: string) => Promise<boolean>) {
    if (!isMeasurementV2StreamId(startId) || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(consumer))
      throw new Error('Measurement consumer needs explicit numeric cutover and bounded worker identity');
  }

  stop() { this.stopped = true; }
  health() { return { retainedPayloadGap: this.retainedPayloadGap, retrying: this.retryAt.size,
    ...(this.operatorRecoveryHold ? { operatorRecoveryHold: this.operatorRecoveryHold } : {}) }; }

  private async initialize() {
    const marker = JSON.stringify({ version: 1, stream: MEASUREMENT_V2_REDIS_STREAM, group: MEASUREMENT_V2_REDIS_GROUP, startId: this.startId });
    const result = await this.redis.call('EVAL', MEASUREMENT_READER_INITIALIZE, '2', MEASUREMENT_V2_REDIS_STREAM,
      MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY, this.startId, marker);
    if (!Array.isArray(result) || result[0] !== 1) throw new Error('measurement_reader_initialization_unavailable_operator_recovery_required');
  }

  async pollOnce() {
    if (this.stopped || this.retainedPayloadGap || this.operatorRecoveryHold) return;
    try {
      await this.initialize();
      if (!this.startupAudited) {
        const audit = await this.redis.call('EVAL', MEASUREMENT_READER_RETENTION_AUDIT, '2', MEASUREMENT_V2_REDIS_STREAM,
          MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY, this.startId);
        if (!Array.isArray(audit) || audit[0] !== 1) {
          if(Array.isArray(audit)&&audit[1]==='terminal_partial_cleanup'&&Array.isArray(audit[2])){
            const [id,fields]=audit[2];
            if(typeof id==='string'&&isMeasurementV2StreamId(id)&&Array.isArray(fields)&&fields.every(value=>typeof value==='string')&&
              this.verify&&await this.verify(fields,id)){
              await this.finishTerminal(id);return;
            }
          }
          if (Array.isArray(audit) && audit[1] === 'retained_payload_missing') {
            this.retainedPayloadGap = true; await this.failed(String(audit[2] ?? ''), 'measurement_retained_payload_missing');
          }
          this.operatorRecoveryHold = Array.isArray(audit) && audit[1] === 'terminal_partial_cleanup'
            ? 'measurement_terminal_partial_cleanup_operator_recovery_required' : 'measurement_retention_audit_operator_recovery_required';
          await this.failed('', this.operatorRecoveryHold); return;
        }
        this.startupAudited = true;
      }
      const groups = await this.redis.call('XINFO', 'GROUPS', MEASUREMENT_V2_REDIS_STREAM);
      if (!Array.isArray(groups) || groups.length !== 1 || !Array.isArray(groups[0]) ||
        groups[0].indexOf('name') < 0 || groups[0][groups[0].indexOf('name') + 1] !== MEASUREMENT_V2_REDIS_GROUP)
        throw new Error('measurement_required_reader_set_changed');
      for (const id of [...this.terminalCleanup].filter(id => (this.retryAt.get(id) ?? 0) <= Date.now()).slice(0, READ_COUNT)) {
        // A deferred attempt is a new authority observation: retain original bytes and
        // never re-enter the business writer when committed proof has disappeared.
        let verified = false;
        try {
          const retained = await this.redis.call('EVAL', MEASUREMENT_RETAINED_TERMINAL_FIELDS, '1', MEASUREMENT_V2_REDIS_STREAM, id);
          if (Array.isArray(retained) && retained[0] === 1 && Array.isArray(retained[1]) &&
            retained[1].every((value: unknown) => typeof value === 'string') && this.verify)
            verified = await this.verify(retained[1], id);
        } catch { /* Unknown payload/authority remains held. */ }
        if (!verified) {
          this.operatorRecoveryHold = 'measurement_terminal_partial_cleanup_operator_recovery_required';
          await this.failed(id, this.operatorRecoveryHold);
          return;
        }
        try { await this.finishTerminal(id); }
        catch { await this.retry(id, 'measurement_terminal_cleanup_unconfirmed'); }
      }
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
        if (this.terminalCleanup.size >= 128 && !this.terminalCleanup.has(id)) throw new Error('measurement_terminal_retry_backlog_exceeded');
        this.terminalCleanup.add(id);
        await this.finishTerminal(id);
      } catch { await this.retry(id, 'measurement_accept_or_ack_unconfirmed'); }
    }
  }

  private async finishTerminal(id: string) {
    const completed = await this.redis.call('EVAL', MEASUREMENT_TERMINAL_ACK_DELETE, '2', MEASUREMENT_V2_REDIS_STREAM,
      MEASUREMENT_V2_REDIS_READER_CONTRACT_KEY, id, this.startId);
    if (!Array.isArray(completed) || completed[0] !== 1) throw new Error('measurement_terminal_cleanup_unconfirmed');
    this.terminalCleanup.delete(id); this.retryAt.delete(id);
  }

  private async retry(id: string, code: string) {
    if (!this.retryAt.has(id) && this.retryAt.size >= 128) throw new Error('measurement_retry_backlog_exceeded');
    this.retryAt.set(id, Date.now() + RETRY_MS);
    await this.failed(id, code);
  }
}
