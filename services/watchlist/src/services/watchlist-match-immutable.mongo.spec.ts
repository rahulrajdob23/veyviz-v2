import {WatchlistDomainController} from '../domains/watchlist/watchlist.controller';
import {WatchlistDomainService} from '../domains/watchlist/watchlist.service';
import {randomUUID} from 'node:crypto';
import {watchlistClassificationHash} from '../dto/watchlist-match-receipt.dto';
import {createConnection,type Connection,type Model} from 'mongoose';
import {WatchlistMatchEntity,WatchlistMatchSchema} from '../models/watchlist-match.model';
import {WatchlistStore,type WatchlistAlertMatchIngest} from './watchlist.store';

const uri=process.env.WATCHLIST_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('immutable Watchlist match owner, Cloud Mongo only',()=>{
  const name=`i3_watchlist_${randomUUID().replaceAll('-','')}`;
  let connection:Connection,model:Model<WatchlistMatchEntity>,store:WatchlistStore,lpush:jest.Mock;
  const input:WatchlistAlertMatchIngest={alertId:'alert-1',watchlistPersonId:'person-1',cameraResourceId:'camera-a',
    occurredAt:'2026-10-01T00:00:00.000Z',matchScore:0.8,thresholdApplied:0.7,thresholdSource:'person',
    decision:'matched',profileRevision:3,matcherVersion:'fixture-v1',evidenceState:'none'};
  beforeAll(async()=>{
    connection=await createConnection(uri!,{dbName:name,autoIndex:false,autoCreate:false}).asPromise();
    model=connection.model(WatchlistMatchEntity.name,WatchlistMatchSchema);await model.createIndexes();
  });
  beforeEach(async()=>{
    await model.deleteMany({}).exec();store=new WatchlistStore(undefined,model);lpush=jest.fn();
    const pipeline={lpush:(...args:unknown[])=>{lpush(...args);return pipeline;},ltrim:()=>pipeline,exec:async()=>[]};
    let projected=false;
    Object.assign(store,{redis:{set:jest.fn().mockResolvedValue('OK'),eval:jest.fn().mockImplementation(async(_script,count,...args)=>{
      if(count===3&&!projected){projected=true;lpush(args[0],args[4]);return 1;}return 0;}),
      sadd:jest.fn().mockResolvedValue(1),multi:jest.fn().mockReturnValue(pipeline)},ready:true,updateLastSeen:jest.fn().mockResolvedValue(undefined)});
    jest.spyOn(store,'getPerson').mockImplementation(async(tenant,id)=>tenant==='tenant-a'&&id==='person-1'?{
      id:'person-1',name:'fixture',riskLevel:'high',enabled:true,similarityThreshold:0.7,photoCount:0,attachments:[],createdAt:'2026-01-01T00:00:00.000Z',
    }:null);
    jest.spyOn(store,'getPolicy').mockResolvedValue(undefined);
  });
  afterAll(async()=>{
    if(!connection)return;
    if(connection.name!==name||!/^i3_watchlist_[a-f0-9]{32}$/.test(name))throw new Error('watchlist_fixture_cleanup_scope');
    try{await connection.getClient().db(name).dropDatabase();}finally{await connection.close();}
  });
  it('retains the first persisted classification and rejects changed camera or foreign tenant replay',async()=>{
    expect(await store.ingestAlertMatch('tenant-a',input)).toBe('projected');
    const before=await model.findOne({tenantId:'tenant-a',matchId:input.alertId}).lean().exec();expect(before?.match).toMatchObject({cameraResourceId:'camera-a',decision:'matched'});
    expect(await store.ingestAlertMatch('tenant-a',input)).toBe('already_projected');
    await expect(store.ingestAlertMatch('tenant-a',{...input,cameraResourceId:'camera-b'})).rejects.toThrow('watchlist_match_replay_conflict');
    await expect(store.ingestAlertMatch('tenant-a',{...input,profileRevision:4})).rejects.toThrow('watchlist_match_replay_conflict');
    await expect(store.ingestAlertMatch('tenant-a',{...input,matcherVersion:'changed'})).rejects.toThrow('watchlist_match_replay_conflict');
    expect(await store.ingestAlertMatch('tenant-b',input)).toBe('target_unavailable');
    expect(await model.countDocuments({tenantId:'tenant-b'})).toBe(0);
    expect((await model.findOne({tenantId:'tenant-a',matchId:input.alertId}).lean().exec())?.match).toEqual(before?.match);
    expect(lpush).toHaveBeenCalledTimes(1);
  });
  it('converges concurrent identical writes without overwriting or duplicate projection',async()=>{
    const results=await Promise.all([store.ingestAlertMatch('tenant-a',input),store.ingestAlertMatch('tenant-a',input)]);
    expect(results.sort()).toEqual(['already_projected','projected']);expect(await model.countDocuments({tenantId:'tenant-a',matchId:input.alertId})).toBe(1);expect(lpush).toHaveBeenCalledTimes(1);
    const request={alertId:input.alertId,cameraResourceId:input.cameraResourceId,expectedHash:watchlistClassificationHash('tenant-a',input)};
    const [first,second]=await Promise.all([store.readMatchReceipt('tenant-a',request),store.readMatchReceipt('tenant-a',request)]);expect(first).toEqual(second);expect(first).toHaveProperty('classificationOccurrenceId');
  });
  it('rejects a concurrent changed-camera replay without overwriting the first committed body',async()=>{
    const results=await Promise.allSettled([store.ingestAlertMatch('tenant-a',input),store.ingestAlertMatch('tenant-a',{...input,cameraResourceId:'camera-b'})]);
    expect(results.filter(result=>result.status==='fulfilled')).toHaveLength(1);
    const rejected=results.find(result=>result.status==='rejected');expect(rejected?.status).toBe('rejected');
    if(rejected?.status==='rejected')expect(rejected.reason).toMatchObject({message:'watchlist_match_replay_conflict'});
    expect(await model.countDocuments({tenantId:'tenant-a',matchId:input.alertId})).toBe(1);expect(lpush).toHaveBeenCalledTimes(1);
  });
  it('persists an omitted optional classification unchanged and rejects later added optional identity',async()=>{
    const {profileRevision:_profile,matcherVersion:_matcher,...withoutOptionals}=input;
    expect(await store.ingestAlertMatch('tenant-a',withoutOptionals)).toBe('projected');
    const first=await model.findOne({tenantId:'tenant-a',matchId:input.alertId}).lean().exec();if(!first)throw new Error('fixture_match_missing');
    expect(first.match).not.toHaveProperty('profileRevision');expect(first.match).not.toHaveProperty('matcherVersion');
    expect(await store.ingestAlertMatch('tenant-a',withoutOptionals)).toBe('already_projected');
    const request={alertId:input.alertId,cameraResourceId:input.cameraResourceId,expectedHash:watchlistClassificationHash('tenant-a',withoutOptionals)};
    const receipt=await store.readMatchReceipt('tenant-a',request);expect(receipt).toMatchObject({tenantId:'tenant-a',classification:withoutOptionals,bodyHash:request.expectedHash});
    await expect(store.ingestAlertMatch('tenant-a',{...withoutOptionals,profileRevision:0})).rejects.toThrow('watchlist_match_replay_conflict');
    await expect(store.ingestAlertMatch('tenant-a',{...withoutOptionals,matcherVersion:'new-version'})).rejects.toThrow('watchlist_match_replay_conflict');
    expect((await model.findOne({tenantId:'tenant-a',matchId:input.alertId}).lean().exec())?.match).toEqual(first.match);expect(await store.readMatchReceipt('tenant-a',request)).toEqual(receipt);expect(lpush).toHaveBeenCalledTimes(1);
    await model.updateOne({tenantId:'tenant-a',matchId:input.alertId},{$set:{'match.matcherVersion':null}}).exec();
    expect(await store.readMatchReceipt('tenant-a',request)).toBeNull();await expect(store.ingestAlertMatch('tenant-a',withoutOptionals)).rejects.toThrow('watchlist_match_replay_conflict');
  });
  it('holds an invalid owner time without writing a fabricated occurrence',async()=>{
    await expect(store.ingestAlertMatch('tenant-a',{...input,occurredAt:'invalid'})).rejects.toThrow('watchlist_match_time_unavailable');
    expect(await model.countDocuments({tenantId:'tenant-a'})).toBe(0);expect(lpush).not.toHaveBeenCalled();
  });
  it('retains the first owner classification occurrence while legacy and partial timing remain unknown',async()=>{
    await store.ingestAlertMatch('tenant-a',input);const request={alertId:input.alertId,cameraResourceId:input.cameraResourceId,expectedHash:watchlistClassificationHash('tenant-a',input)};
    const first=await store.readMatchReceipt('tenant-a',request);if(!first||!('classificationOccurrenceId'in first))throw new Error('fixture_occurrence_missing');
    expect(first).toMatchObject({timeAuthority:'watchlist_server_wall_unverified'});expect(typeof first.classificationOccurrenceId).toBe('string');expect(Number.isFinite(Date.parse(first.classificationRecordedAt))).toBe(true);
    await store.ingestAlertMatch('tenant-a',input);expect(await store.readMatchReceipt('tenant-a',request)).toEqual(first);
    await model.updateOne({tenantId:'tenant-a',matchId:input.alertId},{$unset:{classificationOccurrenceId:1,classificationRecordedAt:1}}).exec();
    const legacy=await store.readMatchReceipt('tenant-a',request);expect(legacy).not.toHaveProperty('classificationOccurrenceId');expect(legacy).not.toHaveProperty('classificationRecordedAt');
    const stored=await model.findOne({tenantId:'tenant-a',matchId:input.alertId}).lean().exec();expect(stored?.classificationOccurrenceId).toBeUndefined();expect(stored?.classificationRecordedAt).toBeUndefined();
    await model.updateOne({tenantId:'tenant-a',matchId:input.alertId},{$set:{classificationOccurrenceId:first.classificationOccurrenceId}}).exec();expect(await store.readMatchReceipt('tenant-a',request)).toBeNull();
    await model.updateOne({tenantId:'tenant-a',matchId:input.alertId},{$set:{classificationRecordedAt:new Date(first.classificationRecordedAt)}}).exec();expect(await store.readMatchReceipt('tenant-a',request)).toEqual(first);
    await model.updateOne({tenantId:'tenant-a',matchId:input.alertId},{$set:{classificationOccurrenceId:'foreign'}}).exec();expect(await store.readMatchReceipt('tenant-a',request)).toBeNull();
  });
  it('reads only an exact newly committed tenant and camera classification receipt',async()=>{
    const old=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
    process.env.INTERNAL_SERVICE_TOKEN='receipt-test-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const service=Object.create(WatchlistDomainService.prototype) as WatchlistDomainService;
    Reflect.set(service,'watchlist',{readMatchReceipt:(tenant:string,request:Parameters<WatchlistStore['readMatchReceipt']>[1])=>store.readMatchReceipt(tenant,request)});
    const controller=new WatchlistDomainController(service);
    const read=(tenantId:string,body:Parameters<WatchlistStore['readMatchReceipt']>[1],internalToken='receipt-test-token')=>controller.readMatchReceipt({tenantId,body,internalToken});
    try {
    await store.ingestAlertMatch('tenant-a',input);
    const request={alertId:input.alertId,cameraResourceId:input.cameraResourceId,expectedHash:watchlistClassificationHash('tenant-a',input)};
    const receipt=await read('tenant-a',request);
    expect(receipt).toMatchObject({tenantId:'tenant-a',classification:input,bodyHash:request.expectedHash});
    await expect(read('tenant-a',request,'wrong')).rejects.toThrow('invalid internal token');
    expect(await store.ingestAlertMatch('tenant-a',input)).toBe('already_projected');
    expect(await read('tenant-a',request)).toEqual(receipt);
    expect(await read('tenant-b',request)).toBeNull();
    expect(await read('tenant-a',{...request,cameraResourceId:'camera-b'})).toBeNull();
    expect(await read('tenant-a',{...request,expectedHash:'0'.repeat(64)})).toBeNull();
    await model.updateOne({tenantId:'tenant-a',matchId:input.alertId},{$set:{'match.cameraResourceId':'camera-b','match.cameraId':'camera-b'}}).exec();
    const changed={...input,cameraResourceId:'camera-b'};
    expect(await read('tenant-a',{...request,cameraResourceId:'camera-b',expectedHash:watchlistClassificationHash('tenant-a',changed)})).toBeNull();
    await model.updateOne({tenantId:'tenant-a',matchId:input.alertId},{$set:{'match.cameraResourceId':input.cameraResourceId,'match.cameraId':input.cameraResourceId}}).exec();
    expect(await read('tenant-a',request)).toEqual(receipt);
    await model.updateOne({tenantId:'tenant-a',matchId:input.alertId},{$unset:{classificationVersion:1}}).exec();
    expect(await read('tenant-a',request)).toBeNull();
    } finally {if(old===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=old;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
  });

});
