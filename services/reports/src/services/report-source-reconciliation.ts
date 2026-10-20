import type {ReportIncidentFactsWithSnapshot} from './report-incident-facts';
export type ReportIncidentSourceMode='legacy'|'shadow'|'owner';
export function readReportIncidentSourceMode(raw:string|undefined):ReportIncidentSourceMode{
  const mode=raw?.trim()||'owner';
  if(mode!=='legacy'&&mode!=='shadow'&&mode!=='owner')throw new Error('REPORTS_INCIDENT_SOURCE_MODE must be legacy, shadow or owner');
  return mode;
}
export type ReportIncidentSourceAudit={
  version:'incident-source-audit-v1';mode:ReportIncidentSourceMode;selected:'legacy'|'owner';capturedAt:string;
  semantics:{metric:'grouped_incidents';timeBasis:'detection_event_time';unit:'incidents_and_detections';lifecycle:'not_measured'};
  comparison:{status:'not_requested'|'not_comparable'|'equal'|'divergent';reasons:string[];observedTotals?:{legacy:{incidents:number;detections:number};owner:{incidents:number;detections:number}};differences?:{sourceEventIds:{legacyOnly:string[];ownerOnly:string[]};incidentIds:{legacyOnly:string[];ownerOnly:string[]};countsEqual:boolean}};
  sources:Partial<Record<'legacy'|'owner',{contract:string;ownerRevision:number;completeness:string;scope:ReportIncidentFactsWithSnapshot['reportSnapshot']['scope']}>>;
};
export function buildIncidentSourceAudit(mode:ReportIncidentSourceMode,selected:'legacy'|'owner',capturedAt:string,legacy?:ReportIncidentFactsWithSnapshot,owner?:ReportIncidentFactsWithSnapshot):ReportIncidentSourceAudit{
  const describe=(facts:ReportIncidentFactsWithSnapshot)=>({contract:facts.reportSnapshot.sourceContractVersion??facts.reportSnapshot.source,ownerRevision:facts.journalCursor.throughRevision,completeness:facts.completeness,scope:structuredClone(facts.reportSnapshot.scope)});
  const result:ReportIncidentSourceAudit={version:'incident-source-audit-v1',mode,selected,capturedAt,semantics:{metric:'grouped_incidents',timeBasis:'detection_event_time',unit:'incidents_and_detections',lifecycle:'not_measured'},comparison:{status:'not_requested',reasons:[]},sources:{...(legacy?{legacy:describe(legacy)}:{}),...(owner?{owner:describe(owner)}:{})}};
  if(!legacy||!owner){
    if(mode==='shadow')result.comparison={status:'not_comparable',reasons:[!legacy?'legacy_source_unavailable':'owner_source_unavailable']};
    return result;
  }
  const reasons:string[]=[];const left=legacy.reportSnapshot,right=owner.reportSnapshot;
  const canonicalScope=(facts:ReportIncidentFactsWithSnapshot)=>JSON.stringify({...facts.reportSnapshot.scope,cameraIds:[...facts.reportSnapshot.scope.cameraIds].sort(),timezone:facts.timezone??facts.reportSnapshot.timezone});
  if(legacy.metric!==owner.metric||legacy.timeBasis!==owner.timeBasis)reasons.push('different_metric_semantics');
  if(canonicalScope(legacy)!==canonicalScope(owner))reasons.push('different_scope_or_window');
  const li=left.identityEvidence,ri=right.identityEvidence;
  if(!li||!ri)reasons.push('identity_evidence_missing');
  if(li&&ri){
    if(li.ownerRevision!==legacy.journalCursor.throughRevision||ri.ownerRevision!==owner.journalCursor.throughRevision||left.journalCursor.throughRevision!==legacy.journalCursor.throughRevision||right.journalCursor.throughRevision!==owner.journalCursor.throughRevision)reasons.push('inconsistent_owner_revision');
    if(li.revisionBasis!==ri.revisionBasis)reasons.push('different_revision_basis');
    else if(li.ownerRevision!==ri.ownerRevision)reasons.push('different_owner_revision');
    if(li.overflow||ri.overflow)reasons.push('identity_evidence_overflow');
    if(li.completeness!=='complete'||ri.completeness!=='complete'||legacy.completeness!=='complete'||owner.completeness!=='complete'||left.completeness!=='complete'||right.completeness!=='complete'||!legacy.journalCursor.baselineComplete||!owner.journalCursor.baselineComplete)reasons.push('incomplete_coverage');
  }
  result.comparison={status:'not_comparable',reasons,observedTotals:{legacy:{incidents:legacy.total,detections:legacy.detectionTotal},owner:{incidents:owner.total,detections:owner.detectionTotal}}};
  if(reasons.length||!li||!ri)return result;
  const difference=(a:string[],b:string[])=>{const set=new Set(b);return a.filter(id=>!set.has(id)).sort();};
  const sourceEventIds={legacyOnly:difference(li.sourceEventIds,ri.sourceEventIds),ownerOnly:difference(ri.sourceEventIds,li.sourceEventIds)},incidentIds={legacyOnly:difference(li.incidentIds,ri.incidentIds),ownerOnly:difference(ri.incidentIds,li.incidentIds)};
  const aggregates=(facts:ReportIncidentFactsWithSnapshot)=>JSON.stringify({total:facts.total,detectionTotal:facts.detectionTotal,daily:facts.daily,hourly:facts.hourly,byFloor:facts.byFloor,byZone:facts.byZone,byCategory:facts.byCategory,byType:facts.byType?.map(({type,count})=>({type,count}))});
  const countsEqual=aggregates(legacy)===aggregates(owner);
  result.comparison={...result.comparison,status:countsEqual&&!sourceEventIds.legacyOnly.length&&!sourceEventIds.ownerOnly.length&&!incidentIds.legacyOnly.length&&!incidentIds.ownerOnly.length?'equal':'divergent',reasons:[],differences:{sourceEventIds,incidentIds,countsEqual}};
  return result;
}
