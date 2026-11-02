import {createHash} from 'node:crypto';
import type {DrawingRuleRevisionV2} from '@veyviz/shared/dist/domain/measurement-v2';

export const measurementPayloadHash=(value:unknown):string=>createHash('sha256').update(canonical(value)).digest('hex');
function canonical(value:unknown):string {
  if(Array.isArray(value))return `[${value.map(canonical).join(',')}]`;
  if(value&&typeof value==='object')return `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonical((value as Record<string,unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(value)??'null';
}
export function ruleScheduleActive(rule:DrawingRuleRevisionV2,at:number):boolean {
  if(rule.schedule.mode==='always_active')return true;
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:rule.schedule.timezone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(at);
  const get=(type:string)=>parts.find(p=>p.type===type)?.value??'';
  const days=['mon','tue','wed','thu','fri','sat','sun'];
  const day=get('weekday').toLowerCase(),previous=days[(days.indexOf(day)+6)%7];
  const minute=Number(get('hour'))*60+Number(get('minute'));
  return rule.schedule.windows.some(w=>w.startMinuteOfDay<w.endMinuteOfDay
    ?w.days.includes(day as typeof w.days[number])&&minute>=w.startMinuteOfDay&&minute<w.endMinuteOfDay
    :w.startMinuteOfDay>w.endMinuteOfDay&&((w.days.includes(day as typeof w.days[number])&&minute>=w.startMinuteOfDay)||(w.days.includes(previous as typeof w.days[number])&&minute<w.endMinuteOfDay)));
}
/** UTC-minute traversal follows the named timezone across DST and finds the first actual schedule end. */
export function firstScheduleEnd(rule:DrawingRuleRevisionV2,from:number,to:number):number|undefined {
  if(rule.schedule.mode==='always_active'||to<=from)return undefined;
  let previous=ruleScheduleActive(rule,from);
  const stop=Math.min(to,from+8*86_400_000);
  for(let at=Math.floor(from/60_000)*60_000+60_000;at<=stop;at+=60_000){
    const current=ruleScheduleActive(rule,at);if(previous&&!current)return at;previous=current;
  }
  return undefined;
}
export function episodeCloseIntent(episode:any,closedAt:number,reason:string,sourceEventId?:string){
  return {tenantId:episode.tenantId,registryId:episode.registryId,ruleId:episode.ruleId,episodeId:episode.episodeId,closedAt:new Date(closedAt).toISOString(),reason,...(sourceEventId?{sourceEventId}:{})};
}
export function episodeOutboxRow(operation:'open'|'observe'|'close',payload:any,registryId:string,operationSequence:number,predecessorEpisodeId?:string){
  return {tenantId:payload.tenantId,idempotencyKey:`measurement-v2:${measurementPayloadHash([registryId,operation,payload.ruleId,payload.episodeId,operation==='observe'?payload.sourceEventId:null])}`,
    command:`alerts.rule-episode.${operation}`,payload,payloadHash:measurementPayloadHash(payload),registryId,ruleId:payload.ruleId,episodeId:payload.episodeId,operationSequence,...(predecessorEpisodeId?{predecessorEpisodeId}:{}),priority:operation==='observe'?1:0,status:'pending',nextAttemptAt:0};
}
