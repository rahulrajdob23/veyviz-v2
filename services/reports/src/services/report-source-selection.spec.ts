import {createReportsServiceFixture,FIXED_FROM,FIXED_NOW} from './__fixtures__/reports-service.fixture';
import {reportForecastOwnerFixture} from './__fixtures__/report-forecast-owner.fixture';
import type {ReportIncidentFactsWithSnapshot} from './report-incident-facts';
import type {ReportForecastHistoryReader} from './report-forecast-owner-adapter';

type PrivateReaders={
  readIncidentFacts:(tenant:string,site:string,cameras:string[],from:number,to:number,timezone:string)=>Promise<ReportIncidentFactsWithSnapshot>;
  readIncidentFactsSource:(tenant:string,site:string,cameras:string[],from:number,to:number,timezone:string,source:'legacy'|'owner',restrictCameraScope?:boolean,preview?:boolean)=>Promise<ReportIncidentFactsWithSnapshot>;
  forecastHistoryReader?:ReportForecastHistoryReader;
};
const previousMode=process.env.REPORTS_INCIDENT_SOURCE_MODE;
const previousReadMode=process.env.REPORTS_INCIDENT_READ_MODE;
afterEach(()=>{if(previousReadMode===undefined)delete process.env.REPORTS_INCIDENT_READ_MODE;else process.env.REPORTS_INCIDENT_READ_MODE=previousReadMode;if(previousMode===undefined)delete process.env.REPORTS_INCIDENT_SOURCE_MODE;else process.env.REPORTS_INCIDENT_SOURCE_MODE=previousMode;jest.restoreAllMocks();});
describe('Reports incident source rollout and frozen retries',()=>{
  it.each(['legacy','shadow','owner'] as const)('reads exactly the sources requested by %s mode',async mode=>{
    process.env.REPORTS_INCIDENT_SOURCE_MODE=mode;
    const {service}=createReportsServiceFixture(),readers=service as unknown as PrivateReaders;
    const {scope,history}=reportForecastOwnerFixture();
    const read=jest.spyOn(readers,'readIncidentFactsSource').mockResolvedValue(history.facts);
    const result=await readers.readIncidentFacts(scope.tenantId,scope.siteId,scope.cameraIds,scope.from,scope.to,scope.timezone);
    expect(read.mock.calls.map(args=>args[6])).toEqual(mode==='shadow'?['legacy','owner']:[mode]);
    expect(result.sourceAudit).toMatchObject({mode,selected:mode==='owner'?'owner':'legacy',comparison:{status:mode==='shadow'?'equal':'not_requested'}});
  });
  it('requests the tenant and reads the scoped cached cut only when explicitly enabled',async()=>{
    process.env.REPORTS_INCIDENT_READ_MODE='cached';
    const service=createReportsServiceFixture().service as unknown as PrivateReaders & {incidentProjection: unknown};
    const {history}=reportForecastOwnerFixture();
    const requestRefresh=jest.fn(async()=>undefined),readCachedFacts=jest.fn(async()=>history.facts),readFacts=jest.fn();
    service.incidentProjection={requestRefresh,readCachedFacts,readFacts};
    const result=await service.readIncidentFactsSource('tenant','site',['camera'],0,100,'UTC','owner');
    expect(result).toBe(history.facts);expect(requestRefresh).toHaveBeenCalledWith('tenant');
    expect(readCachedFacts).toHaveBeenCalledWith({tenantId:'tenant',siteId:'site',cameraIds:['camera'],from:0,to:100,timezone:'UTC'},expect.any(String),false);
    expect(readFacts).not.toHaveBeenCalled();
  });

  it('refreshes a cold preview without synchronous recovery and preserves the existing non-preview path', async () => {
    process.env.REPORTS_INCIDENT_READ_MODE = 'cached-preview';
    const service = createReportsServiceFixture().service as unknown as PrivateReaders & { incidentProjection: unknown };
    const { history } = reportForecastOwnerFixture();
    const partial = structuredClone(history.facts);
    partial.completeness = 'partial';
    const requestRefresh = jest.fn(async () => undefined);
    const readCachedFacts = jest.fn(async () => partial).mockRejectedValueOnce(new Error('missing cache'));
    const readFacts = jest.fn(async () => history.facts);
    service.incidentProjection = { requestRefresh, readCachedFacts, readFacts };

    const readPreview = () => service.readIncidentFactsSource('tenant', 'site', ['camera'], 0, 100, 'UTC', 'owner', true, true);
    await expect(readPreview()).rejects.toMatchObject({ error: { statusCode: 503, code: 'REPORT_PREVIEW_HISTORY_UNAVAILABLE' } });
    expect(requestRefresh).toHaveBeenCalledWith('tenant');
    expect(readFacts).not.toHaveBeenCalled();
    await expect(readPreview()).resolves.toMatchObject({ completeness: 'partial' });
    expect(readCachedFacts).toHaveBeenLastCalledWith(
      { tenantId: 'tenant', siteId: 'site', cameraIds: ['camera'], from: 0, to: 100, timezone: 'UTC' }, expect.any(String), true,
    );
    await expect(service.readIncidentFactsSource('tenant', 'site', ['camera'], 0, 100, 'UTC', 'owner', true)).resolves.toBe(history.facts);
    expect(readFacts).toHaveBeenCalledTimes(1);
    expect(readCachedFacts).toHaveBeenCalledTimes(2);
  });

  it('never reads legacy after owner failure',async()=>{
    process.env.REPORTS_INCIDENT_SOURCE_MODE='owner';
    const readers=createReportsServiceFixture().service as unknown as PrivateReaders;
    const read=jest.spyOn(readers,'readIncidentFactsSource').mockRejectedValue(new Error('owner deadline exceeded'));
    await expect(readers.readIncidentFacts('tenant','site',[],0,1,'UTC')).rejects.toThrow('owner deadline exceeded');
    expect(read).toHaveBeenCalledTimes(1);expect(read.mock.calls[0][6]).toBe('owner');
  });
  it('keeps a saved partial cached cut after the owner changes',async()=>{
    process.env.REPORTS_INCIDENT_SOURCE_MODE='owner';process.env.REPORTS_INCIDENT_READ_MODE='cached';
    const {service}=createReportsServiceFixture();const readers=service as unknown as PrivateReaders;
    const {history}=reportForecastOwnerFixture();const partial=structuredClone(history.facts);
    partial.completeness='partial';partial.reportSnapshot.completeness='partial';
    const read=jest.spyOn(readers,'readIncidentFactsSource').mockResolvedValueOnce(partial).mockRejectedValue(new Error('owner changed'));
    const context={tenantId:'tenant-1',site:'site-a',from:new Date(FIXED_FROM).toISOString(),to:new Date(FIXED_NOW).toISOString(),generatedAt:new Date(FIXED_NOW).toISOString(),timezone:'UTC',locale:'en' as const,reportRunId:'cached-cut-frozen'};
    const first=await service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',undefined,context);
    expect(await service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',undefined,context)).toEqual(first);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('assembles and reattaches the same authorized fixed cut without reading newer incident facts',async()=>{
    const {service}=createReportsServiceFixture();const readers=service as unknown as PrivateReaders;
    const sourceRead=jest.spyOn(readers,'readIncidentFacts').mockRejectedValue(new Error('upstream changed'));
    const context={tenantId:'tenant-1',site:'site-a',from:new Date(FIXED_FROM).toISOString(),to:new Date(FIXED_NOW).toISOString(),
      generatedAt:new Date(FIXED_NOW).toISOString(),timezone:'UTC',locale:'en' as const,reportRunId:'fixed-cut-frozen'};
    const authority={tenantId:'tenant-1',principalId:'viewer',allowedCameraIds:['cam-a-1'],tenantWideAuthority:false};
    const fixed={requestHash:'a'.repeat(64),targetRevision:7,cut:{ scope:{tenantId:'tenant-1',siteId:'site-a',cameraIds:['cam-a-1'],
      from:FIXED_FROM,to:FIXED_NOW,timezone:'UTC'}, ownerRevision:7,baselineRevision:4,capturedAt:new Date(FIXED_FROM).toISOString(),
      events:[{tenantId:'tenant-1',sourceEventId:'fixed-event',incidentId:'fixed-incident',occurredAt:FIXED_FROM+1,
        cameraId:'cam-a-1',siteId:'site-a',type:'queue',severity:'high'}] }};
    await expect(service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',undefined,
      {...context,reportRunId:'wrong-camera-fixed'},undefined,undefined,authority,
      {...fixed,cut:{...fixed.cut,events:[{...fixed.cut.events[0],cameraId:'unauthorized'}]}})).rejects.toThrow('camera scope has changed');
    const first=await service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',undefined,context,undefined,undefined,authority,fixed);
    const again=await service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',undefined,context,undefined,undefined,authority,fixed);
    expect(again).toEqual(first);expect(sourceRead).not.toHaveBeenCalled();
    expect((first as any).incidentFacts).toMatchObject({total:1,detectionTotal:1,journalCursor:{throughRevision:7}});
    await expect(service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',undefined,context,undefined,undefined,authority,
      {...fixed,requestHash:'b'.repeat(64)})).rejects.toThrow('different fixed cut');
  });

  it('preserves a legacy saved run when rollout reverses and owner is unavailable',async()=>{
    process.env.REPORTS_INCIDENT_SOURCE_MODE='legacy';
    const {service}=createReportsServiceFixture();
    const context={tenantId:'tenant-1',site:'site-a',from:new Date(FIXED_FROM).toISOString(),to:new Date(FIXED_NOW).toISOString(),generatedAt:new Date(FIXED_NOW).toISOString(),timezone:'UTC',locale:'en' as const,reportRunId:'source-reversal-frozen'};
    const first=await service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',undefined,context);
    process.env.REPORTS_INCIDENT_SOURCE_MODE='owner';
    const sourceRead=jest.spyOn(service as unknown as PrivateReaders,'readIncidentFactsSource').mockRejectedValue(new Error('owner unavailable'));
    const retry=await service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',undefined,context);
    expect(retry).toEqual(first);expect(sourceRead).not.toHaveBeenCalled();
    await expect(service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',undefined,{...context,reportRunId:'source-reversal-new'})).rejects.toThrow('owner unavailable');
  });
  it('freezes forecast unavailability and does not reread history on retry',async()=>{
    process.env.REPORTS_INCIDENT_SOURCE_MODE='owner';
    const {service}=createReportsServiceFixture();const readers=service as unknown as PrivateReaders;
    const read=jest.fn(async(_scope:Parameters<ReportForecastHistoryReader>[0])=>{throw new Error('history unavailable');});readers.forecastHistoryReader=read;
    const context={tenantId:'tenant-1',site:'site-a',from:new Date(FIXED_FROM).toISOString(),to:new Date(FIXED_NOW).toISOString(),generatedAt:new Date(FIXED_NOW).toISOString(),timezone:'UTC',locale:'en' as const,reportRunId:'forecast-unavailable-frozen'};
    const first=await service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',undefined,context);
    expect(first.forecast).toMatchObject({status:'unavailable',reason:'history_owner_read_failed'});
    expect(Object.keys(read.mock.calls[0][0]).sort()).toEqual(['cameraIds','expectedRevision','from','siteId','tenantId','timezone','to']);
    expect(await service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',undefined,context)).toEqual(first);expect(read).toHaveBeenCalledTimes(1);
  });
  it('freezes explicit legacy-cut unavailability without querying v2 history on new or saved runs',async()=>{
    process.env.REPORTS_INCIDENT_SOURCE_MODE='legacy';
    const {service}=createReportsServiceFixture();const readers=service as unknown as PrivateReaders;
    const read=jest.fn(async(_scope:Parameters<ReportForecastHistoryReader>[0])=>{throw new Error('v2 history must not supply a v1 cut');});readers.forecastHistoryReader=read;
    const context={tenantId:'tenant-1',site:'site-a',from:new Date(FIXED_FROM).toISOString(),to:new Date(FIXED_NOW).toISOString(),generatedAt:new Date(FIXED_NOW).toISOString(),timezone:'UTC',locale:'en' as const,reportRunId:'legacy-cut-unavailable-frozen'};
    const first=await service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',undefined,context);
    expect(first.forecast).toMatchObject({status:'unavailable',reason:'history_incident_cut_unavailable',forecast:[]});
    expect(read).not.toHaveBeenCalled();
    process.env.REPORTS_INCIDENT_SOURCE_MODE='owner';
    expect(await service.buildTemplateData(FIXED_NOW-FIXED_FROM,'site-a','tenant-1',undefined,context)).toEqual(first);
    expect(read).not.toHaveBeenCalled();
  });
});
