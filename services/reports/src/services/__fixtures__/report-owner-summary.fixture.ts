export function reportOwnerSummaryFixture(command: string, payload: Record<string, unknown>, total = 3): Record<string, any> {
  const cameraIds = payload.cameraIds as string[];
  const scope = {tenantId:payload.tenantId,siteId:payload.siteId,cameraIds,from:payload.from,to:payload.to};
  const evidence = {capturedAt:'2026-03-25T12:00:00.000Z',dataThrough:null,
    completeness:cameraIds.length ? 'partial' : 'complete',basis:'retained_owner_records',reason:'No retained-history watermark proof.'};
  const inventory = {...evidence,completeness:'complete',basis:'current_inventory',reason:null,attribution:'tenant_wide'};
  if (command === 'lpr.report_summary') return {scope,
    policies:{...inventory,total:2,byMode:{log_only:1,monitor:1,restrict:0,auto_allow:0,unknown:0}},
    visits:{...evidence,total:cameraIds.length ? total : 0},
    decisions:{...evidence,events:0,distinctVisits:0,byDecision:{denied_entry:0,authorized_once:0,authorized_by_manager:0,false_read:0,escalated:0,resolved:0,unknown:0}}};
  if (command === 'recordings.report_summary') {
    const cameras = cameraIds.map(cameraId=>({cameraId,durationMs:80,gapsMs:Number(payload.to)-Number(payload.from)-80}));
    return {scope,indexed:{...evidence,segments:total,cameras},mediaAvailable:{...evidence,confirmedSegments:0,missingSegments:0,unknownSegments:total,
      cameras:cameraIds.map(cameraId=>({cameraId,durationMs:0,gapsMs:Number(payload.to)-Number(payload.from)}))},
      playback:{...evidence,completeness:'unavailable',reason:'No decoded playback evidence.'}};
  }
  const counts = {matched:cameraIds.length ? total : 0,belowThreshold:0,indeterminate:0,unknownDecision:0};
  return {scope,coverage:'retained_owner_records',counts,profiles:{...inventory,total:3},matches:{...evidence,counts}};
}
