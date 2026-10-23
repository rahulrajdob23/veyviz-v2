import {deriveReportIncidentFacts,materializeReportIncidentFacts,reportIncidentIdentityEvidence,type ReportIncidentMetricEvent} from '../report-incident-facts';
import {firstInstantOfLocalDay,forecastHistoryWindow,type ReportForecastHistory} from '../report-forecast-owner-adapter';

/** Explicit synthetic authority for algorithm/adapter tests; never a product coverage assertion. */
export function reportForecastOwnerFixture(options:{count?:number;timezone?:string;capturedAt?:string}={}){
  const capturedAt=options.capturedAt??'2026-03-26T12:00:00.000Z',timezone=options.timezone??'UTC';
  const window=forecastHistoryWindow(capturedAt,timezone);
  const scope={tenantId:'forecast-fixture',siteId:'site-fixture',cameraIds:['camera-fixture'],timezone,...window};
  const firstDay=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(window.from));
  const events:ReportIncidentMetricEvent[]=[];
  for(let index=0;index<84;index++){
    const date=new Date(`${firstDay}T00:00:00.000Z`);date.setUTCDate(date.getUTCDate()+index);
    const from=firstInstantOfLocalDay(date.toISOString().slice(0,10),timezone);
    for(let detection=0;detection<(options.count??2);detection++)events.push({tenantId:scope.tenantId,sourceEventId:`day-${index}-detection-${detection}`,incidentId:`day-${index}-incident`,occurredAt:from+12*3600_000,cameraId:scope.cameraIds[0],siteId:scope.siteId,type:'synthetic_crowd',severity:'medium'});
  }
  const cursor={fromRevision:0,throughRevision:events.length,baselineComplete:true};
  const facts=materializeReportIncidentFacts(deriveReportIncidentFacts({scope,events,generatedAt:capturedAt,journalCursor:cursor}),scope,{schemaVersion:'reports.incident-summary.v2',source:'alerts.incidents.changes.page.v2',sourceContractVersion:'alerts.incidents.changes.page.v2',identityEvidence:reportIncidentIdentityEvidence(events,scope,'alerts.incidents.changes.page.v2',cursor)});
  const history:ReportForecastHistory={facts,coverage:{tenantId:scope.tenantId,siteId:scope.siteId,cameraIds:scope.cameraIds,throughRevision:cursor.throughRevision,sourceContractVersion:'alerts.incidents.changes.page.v2',completeFrom:new Date(window.from).toISOString(),completeThrough:new Date(window.to).toISOString(),claim:'as_of_committed_owner_detections',provenance:{kind:'synthetic_fixture_manifest',manifestId:'isolated-84-complete-days'}}};
  return {scope,capturedAt,events,history,input:{tenantId:scope.tenantId,siteId:scope.siteId,cameraIds:scope.cameraIds,timezone,capturedAt,history}};
}
