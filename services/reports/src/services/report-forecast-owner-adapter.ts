import {z} from 'zod';
import {buildDailyDetectionForecast,type DailyDetectionForecast} from './report-forecast';
import type {ReportIncidentFactsWithSnapshot} from './report-incident-facts';
import type {ReportIncidentOwnerReader} from './report-incident-projection.service';
import {alertsDailyHistorySchema,type AlertsDailyHistory,type AlertsDailyHistoryRequest} from '@veyviz/contracts/dist/alerts-incident-history';

/** An owner assertion needs a durable baseline/retention/mutation invariant, not the oldest retained row. */
export const ReportDetectionCoverageSchema=z.object({
  tenantId:z.string().min(1),siteId:z.string().min(1),cameraIds:z.array(z.string().min(1)).max(500),
  throughRevision:z.number().int().nonnegative().safe(),sourceContractVersion:z.string().min(1),
  completeFrom:z.string().datetime(),completeThrough:z.string().datetime(),
  claim:z.literal('as_of_committed_owner_detections'),
  provenance:z.discriminatedUnion('kind',[
    z.object({kind:z.literal('durable_owner_checkpoint'),checkpointId:z.string().min(1)}).strict(),
    z.object({kind:z.literal('synthetic_fixture_manifest'),manifestId:z.string().min(1)}).strict(),
  ]),
}).strict().superRefine((value,context)=>{
  if(new Set(value.cameraIds).size!==value.cameraIds.length)context.addIssue({code:z.ZodIssueCode.custom,message:'duplicate coverage camera'});
  if(Date.parse(value.completeFrom)>=Date.parse(value.completeThrough))context.addIssue({code:z.ZodIssueCode.custom,message:'coverage interval must be positive'});
});
export type ReportDetectionCoverage=z.infer<typeof ReportDetectionCoverageSchema>;
export type ReportForecastHistory={facts:ReportIncidentFactsWithSnapshot;coverage?:ReportDetectionCoverage};
export type ReportForecastHistoryReader=(scope:AlertsDailyHistoryRequest,owner:ReportIncidentOwnerReader)=>Promise<ReportForecastHistory|AlertsDailyHistory>;
export const REPORT_FORECAST_HISTORY_READER=Symbol('REPORT_FORECAST_HISTORY_READER');
function day(at:number,timezone:string){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,calendar:'iso8601',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(at);
  const part=(type:string)=>parts.find(p=>p.type===type)!.value;return `${part('year')}-${part('month')}-${part('day')}`;
}
function addDays(value:string,delta:number){const date=new Date(`${value}T00:00:00.000Z`);date.setUTCDate(date.getUTCDate()+delta);return date.toISOString().slice(0,10);}
export function adaptDailyDetectionForecast(input:{tenantId:string;siteId:string;cameraIds:string[];timezone:string;capturedAt:string;history?:ReportForecastHistory|AlertsDailyHistory;allowSyntheticFixture?:boolean}):DailyDetectionForecast{
  const facts=input.history&&'facts' in input.history?input.history.facts:undefined,snapshot=facts?.reportSnapshot;
  const parsed=input.history&&'daily' in input.history?alertsDailyHistorySchema.safeParse(input.history):undefined;
  const dailyHistory=parsed?.success?parsed.data:undefined;
  const revision=dailyHistory?.throughRevision??facts?.journalCursor.throughRevision;
  const contract=dailyHistory?.sourceContractVersion??snapshot?.sourceContractVersion??snapshot?.source;
  const sourceRevision=contract&&revision!==undefined?`${contract}@${revision}`:'';
  const base={metric:'daily_detection_count' as const,unit:'detections' as const,siteId:input.siteId,timezone:input.timezone,capturedAt:input.capturedAt,sourceRevision,watermark:revision===undefined?'':String(revision),days:[] as Array<{day:string;count:number;sourceRevision:string}>};
  const unavailable=(reason:string)=>Object.freeze({...buildDailyDetectionForecast(base),reason});
  if(dailyHistory?.status==='unavailable')return unavailable(dailyHistory.reason??'history_coverage_unavailable');
  if(!dailyHistory&&(!facts||!snapshot))return unavailable('history_owner_unavailable');
  const checkpoint=dailyHistory?.historyCoverage;
  if(dailyHistory&&(!checkpoint?.valid||checkpoint.completeThrough!==dailyHistory.capturedAt||checkpoint.throughRevision!==revision||checkpoint.sourceContractVersion!==contract))return unavailable('history_coverage_unavailable');
  const coverage=ReportDetectionCoverageSchema.safeParse(dailyHistory&&checkpoint?{
    tenantId:dailyHistory.scope.tenantId,siteId:dailyHistory.scope.siteId,cameraIds:dailyHistory.scope.cameraIds,
    throughRevision:checkpoint.throughRevision,sourceContractVersion:checkpoint.sourceContractVersion,
    completeFrom:new Date(Math.max(Date.parse(checkpoint.verifiedFrom),Date.parse(checkpoint.retentionFloor))).toISOString(),
    completeThrough:checkpoint.completeThrough,claim:'as_of_committed_owner_detections',
    provenance:{kind:'durable_owner_checkpoint',checkpointId:checkpoint.checkpointId},
  }:input.history&&'facts' in input.history?input.history.coverage:undefined);
  if(!coverage.success)return unavailable('history_coverage_unavailable');
  const c=coverage.data;
  if(c.provenance.kind==='synthetic_fixture_manifest'&&!input.allowSyntheticFixture)return unavailable('synthetic_history_is_not_owner_authority');
  const ids=(values:string[])=>JSON.stringify([...new Set(values)].sort());
  const scope=dailyHistory?.scope??snapshot!.scope;
  if(c.tenantId!==input.tenantId||c.siteId!==input.siteId||ids(c.cameraIds)!==ids(input.cameraIds)||scope.tenantId!==input.tenantId||scope.siteId!==input.siteId||ids(scope.cameraIds)!==ids(input.cameraIds))return unavailable('history_scope_mismatch');
  if(c.throughRevision!==revision||c.sourceContractVersion!==contract||snapshot&&snapshot.journalCursor.throughRevision!==revision)return unavailable('history_revision_mismatch');
  if(facts&&snapshot&&(facts.completeness!=='complete'||snapshot.completeness!=='complete'||!facts.journalCursor.baselineComplete))return unavailable('history_incomplete');
  let today:string;try{today=day(Date.parse(input.capturedAt),input.timezone);}catch{return unavailable('invalid_timezone');}
  const fromDay=addDays(today,-84),throughDay=addDays(today,-1);
  // coverage is [completeFrom, completeThrough); local calendar bounds may span DST.
  const from=firstInstantOfLocalDay(fromDay,input.timezone),to=firstInstantOfLocalDay(today,input.timezone);
  if(Date.parse(c.completeFrom)>from||Date.parse(c.completeThrough)<to||scope.from>from||scope.to<to)return unavailable('history_coverage_insufficient');
  const daily=dailyHistory?.daily??facts?.daily;
  if(!daily||scope.timezone!==input.timezone||facts&&snapshot&&(facts.timezone!==input.timezone||snapshot.timezone!==input.timezone))return unavailable('daily_history_unavailable');
  if(dailyHistory&&(scope.from!==from||scope.to!==to||daily.some(row=>row.from<from||row.from>=to)))return unavailable('history_scope_mismatch');
  const rows=daily.filter(row=>row.from>=from&&row.from<to);
  if(rows.some(row=>row.from!==firstInstantOfLocalDay(day(row.from,input.timezone),input.timezone)||row.to!==firstInstantOfLocalDay(addDays(day(row.from,input.timezone),1),input.timezone)))return unavailable('daily_bucket_boundary_mismatch');
  return buildDailyDetectionForecast({...base,completeness:{status:'complete',fromDay,throughDay,sourceRevision,watermark:base.watermark},days:rows.map(row=>({day:day(row.from,input.timezone),count:row.detectionCount,sourceRevision})).sort((a,b)=>a.day.localeCompare(b.day))});
}
export function firstInstantOfLocalDay(value:string,timezone:string){
  const approximate=Date.parse(`${value}T00:00:00.000Z`);let lo=approximate-36*3600_000,hi=approximate+36*3600_000;
  while(hi-lo>1){const mid=Math.floor((hi+lo)/2);if(day(mid,timezone)>=value)hi=mid;else lo=mid;}
  return hi;
}
export function forecastHistoryWindow(capturedAt:string,timezone:string){const today=day(Date.parse(capturedAt),timezone);return {from:firstInstantOfLocalDay(addDays(today,-84),timezone),to:firstInstantOfLocalDay(today,timezone)};}
