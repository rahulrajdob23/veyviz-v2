import {randomUUID} from 'node:crypto';
import {createConnection} from 'mongoose';
import Redis from 'ioredis';
import {WatchlistMatchEntity,WatchlistMatchSchema} from '../models/watchlist-match.model';
import {WatchlistPersonEntity,WatchlistPersonSchema} from '../models/watchlist-person.model';
import {WatchlistStore,type WatchlistAlertMatchIngest} from './watchlist.store';

const mongo=process.env.WATCHLIST_INTEGRATION_MONGO_URI,redisUri=process.env.WATCHLIST_INTEGRATION_REDIS_URI;
(mongo&&redisUri?describe:describe.skip)('Watchlist projection recovery with real Mongo and Redis',()=>{
 it('repairs crash after Mongo and an old partially-written projection exactly once',async()=>{
  const id=randomUUID().replaceAll('-',''),dbName=`i3_watchlist_${id}`,tenant=`i3_watchlist_${id}`;
  const db=await createConnection(mongo!,{dbName,autoIndex:false,autoCreate:false}).asPromise(),redis=new Redis(redisUri!);
  const list=`tenant:${tenant}:watchlist:matches`,ids=`tenant:${tenant}:watchlist:match-projection-ids`,decision=`tenant:${tenant}:watchlist:match-decision:alert-1`,claim=`tenant:${tenant}:watchlist:match-projection-claim:alert-1`;
  const input:WatchlistAlertMatchIngest={alertId:'alert-1',watchlistPersonId:'person-1',cameraResourceId:'camera-a',occurredAt:'2026-10-01T00:00:00.000Z',matchScore:0.8,thresholdApplied:0.7,thresholdSource:'person',decision:'matched',profileRevision:3,matcherVersion:'fixture-v1',evidenceState:'none'};
  try{
   const model=db.model(WatchlistMatchEntity.name,WatchlistMatchSchema);await model.createIndexes();const store=new WatchlistStore(undefined,model);
   Object.assign(store,{redis,ready:true,updateLastSeen:jest.fn().mockResolvedValue(undefined)});
   jest.spyOn(store,'getPerson').mockResolvedValue({id:'person-1',name:'fixture',riskLevel:'high',enabled:true,similarityThreshold:0.7,photoCount:0,attachments:[],createdAt:'2026-01-01T00:00:00.000Z'});
   jest.spyOn(store,'getPolicy').mockResolvedValue(undefined);
   const original=redis.eval,descriptor=Object.getOwnPropertyDescriptor(redis,'eval');let fault=true;
   Reflect.set(redis,'eval',async(...args:unknown[])=>{if(fault&&args[1]===3){fault=false;throw new Error('fixture_after_mongo');}return Reflect.apply(original,redis,args);});
   try{await expect(store.ingestAlertMatch(tenant,input)).rejects.toThrow('fixture_after_mongo');}
   finally{if(descriptor)Object.defineProperty(redis,'eval',descriptor);else Reflect.deleteProperty(redis,'eval');}
   const row=await model.findOne({tenantId:tenant,matchId:input.alertId}).lean().exec();expect(row).toBeTruthy();
   await redis.lpush(list,JSON.stringify(row!.match));await redis.sadd(ids,input.alertId);
   expect(await store.ingestAlertMatch(tenant,input)).toBe('already_projected');
   expect((await redis.lrange(list,0,-1)).map(value=>JSON.parse(value))).toEqual([row!.match]);expect(await redis.smembers(ids)).toEqual([input.alertId]);
   expect(await store.ingestAlertMatch(tenant,input)).toBe('already_projected');expect(await redis.llen(list)).toBe(1);
   await expect(store.ingestAlertMatch(tenant,{...input,cameraResourceId:'camera-b'})).rejects.toThrow('watchlist_match_replay_conflict');
  }finally{
   if(!/^i3_watchlist_[a-f0-9]{32}$/.test(dbName)||db.name!==dbName||tenant!==dbName)throw new Error('fixture_cleanup_scope');
   try{await redis.del(list,ids,decision,claim);await db.getClient().db(dbName).dropDatabase();}finally{await redis.quit();await db.close();}
  }
 },120000);
 it('replays a completed projection after last-seen interruption without regressing a newer match',async()=>{
  const id=randomUUID().replaceAll('-',''),dbName=`i3_watchlist_${id}`,tenant=`i3_watchlist_${id}`;
  const db=await createConnection(mongo!,{dbName,autoIndex:false,autoCreate:false}).asPromise(),redis=new Redis(redisUri!);
  const prefix=`tenant:${tenant}:watchlist:`,personKey=prefix+'person:person-1';
  const input:WatchlistAlertMatchIngest={alertId:'alert-1',watchlistPersonId:'person-1',cameraResourceId:'camera-a',occurredAt:'2026-10-01T00:00:00.000Z',matchScore:0.8,thresholdApplied:0.7,thresholdSource:'person',decision:'matched',profileRevision:3,matcherVersion:'fixture-v1',evidenceState:'none'};
  const person={id:'person-1',name:'fixture',riskLevel:'high',enabled:true,similarityThreshold:0.7,photoCount:0,attachments:[],createdAt:'2026-01-01T00:00:00.000Z'};
  try{
   const matches=db.model(WatchlistMatchEntity.name,WatchlistMatchSchema),people=db.model(WatchlistPersonEntity.name,WatchlistPersonSchema);
   await matches.createIndexes();await people.createIndexes();await people.create({tenantId:tenant,personId:person.id,person,faces:[]});await redis.set(personKey,JSON.stringify(person));
   const store=new WatchlistStore(people,matches);Object.assign(store,{redis,ready:true});jest.spyOn(store,'getPolicy').mockResolvedValue(undefined);
   const original=redis.eval,descriptor=Object.getOwnPropertyDescriptor(redis,'eval');let crashProjection=true,crashLastSeen=true;
   Reflect.set(redis,'eval',async(...args:unknown[])=>{if(crashProjection&&args[1]===3){crashProjection=false;await Reflect.apply(original,redis,args);throw new Error('fixture_after_projection');}if(crashLastSeen&&args[1]===2&&String(args[0]).includes('person.lastSeenAt')){crashLastSeen=false;throw new Error('fixture_after_mongo_last_seen');}return Reflect.apply(original,redis,args);});
   try{await expect(store.ingestAlertMatch(tenant,input)).rejects.toThrow('fixture_after_projection');
    expect((await people.findOne({tenantId:tenant,personId:person.id}).lean().exec())?.person.lastSeenAt).toBeUndefined();
    await expect(store.ingestAlertMatch(tenant,input)).rejects.toThrow('fixture_after_mongo_last_seen');}
   finally{if(descriptor)Object.defineProperty(redis,'eval',descriptor);else Reflect.deleteProperty(redis,'eval');}
   const row=await matches.findOne({tenantId:tenant,matchId:input.alertId}).lean().exec();expect(row).toBeTruthy();
   expect((await people.findOne({tenantId:tenant,personId:person.id}).lean().exec())?.person.lastSeenAt).toBe(input.occurredAt);
   expect(JSON.parse((await redis.get(personKey))!).lastSeenAt).toBeUndefined();
   expect(await store.ingestAlertMatch(tenant,input)).toBe('already_projected');
   expect(JSON.parse((await redis.get(personKey))!).lastSeenAt).toBe(input.occurredAt);
   const newer={...input,alertId:'alert-2',occurredAt:'2026-10-02T00:00:00.000Z'};
   expect(await store.ingestAlertMatch(tenant,newer)).toBe('projected');
   expect(await store.ingestAlertMatch(tenant,input)).toBe('already_projected');
   expect((await people.findOne({tenantId:tenant,personId:person.id}).lean().exec())?.person.lastSeenAt).toBe(newer.occurredAt);
   expect(JSON.parse((await redis.get(personKey))!).lastSeenAt).toBe(newer.occurredAt);
   expect(await redis.llen(prefix+'matches')).toBe(2);
   expect((await matches.findOne({tenantId:tenant,matchId:input.alertId}).lean().exec())?.match).toEqual(row!.match);
   await expect(store.ingestAlertMatch(tenant,{...input,cameraResourceId:'camera-b'})).rejects.toThrow('watchlist_match_replay_conflict');
  }finally{
   if(!/^i3_watchlist_[a-f0-9]{32}$/.test(dbName)||db.name!==dbName||tenant!==dbName)throw new Error('fixture_cleanup_scope');
   try{for(const key of await redis.keys(`tenant:${tenant}:watchlist:*`))await redis.del(key);await db.getClient().db(dbName).dropDatabase();}finally{await redis.quit();await db.close();}
  }
 },120000);

 it('retries real owner CAS conflicts without overwriting later observations or profile edits',async()=>{
  const id=randomUUID().replaceAll('-',''),dbName=`i3_watchlist_${id}`,tenant=`i3_watchlist_${id}`;
  const db=await createConnection(mongo!,{dbName,autoIndex:false,autoCreate:false}).asPromise(),redis=new Redis(redisUri!);
  const prefix=`tenant:${tenant}:watchlist:`,personKey=prefix+'person:person-1';
  const input:WatchlistAlertMatchIngest={alertId:'alert-1',watchlistPersonId:'person-1',cameraResourceId:'camera-a',occurredAt:'2026-10-01T00:00:00.000Z',matchScore:0.8,thresholdApplied:0.7,thresholdSource:'person',decision:'matched',profileRevision:3,matcherVersion:'fixture-v1',evidenceState:'none'};
  const person={id:'person-1',name:'fixture',riskLevel:'high',enabled:true,similarityThreshold:0.7,photoCount:0,attachments:[],createdAt:'2026-01-01T00:00:00.000Z'};
  try{
   const matches=db.model(WatchlistMatchEntity.name,WatchlistMatchSchema),people=db.model(WatchlistPersonEntity.name,WatchlistPersonSchema);
   await matches.createIndexes();await people.createIndexes();await people.create({tenantId:tenant,personId:person.id,person,faces:[]});await redis.set(personKey,JSON.stringify(person));
   const store=new WatchlistStore(people,matches);Object.assign(store,{redis,ready:true});jest.spyOn(store,'getPolicy').mockResolvedValue(undefined);
   const mongoUpdate=people.updateOne, mongoDescriptor=Object.getOwnPropertyDescriptor(people,'updateOne');let mongoConflict=true,redisConflict=true;
   Reflect.set(people,'updateOne',(...args:unknown[])=>{const query=Reflect.apply(mongoUpdate,people,args);return {exec:async()=>{
    if(mongoConflict){mongoConflict=false;await people.collection.updateOne({tenantId:tenant,personId:person.id},{$set:{'person.lastSeenAt':'2026-10-03T00:00:00.000Z','person.name':'concurrent edit',faces:[{id:'face-new'}]}});}
    return query.exec();}};});
   const evalOriginal=redis.eval,evalDescriptor=Object.getOwnPropertyDescriptor(redis,'eval');
   Reflect.set(redis,'eval',async(...args:unknown[])=>{if(redisConflict&&args[1]===2&&String(args[0]).includes('person.lastSeenAt')){redisConflict=false;await redis.set(personKey,JSON.stringify({...person,name:'redis concurrent edit',lastSeenAt:'2026-10-04T00:00:00.000Z'}));}return Reflect.apply(evalOriginal,redis,args);});
   try{expect(await store.ingestAlertMatch(tenant,input)).toBe('projected');}finally{
    if(mongoDescriptor)Object.defineProperty(people,'updateOne',mongoDescriptor);else Reflect.deleteProperty(people,'updateOne');
    if(evalDescriptor)Object.defineProperty(redis,'eval',evalDescriptor);else Reflect.deleteProperty(redis,'eval');
   }
   expect(mongoConflict).toBe(false);expect(redisConflict).toBe(false);
   const row=await people.findOne({tenantId:tenant,personId:person.id}).lean().exec();
   expect(row?.person).toMatchObject({name:'concurrent edit',lastSeenAt:'2026-10-03T00:00:00.000Z'});expect(row?.faces).toEqual([{id:'face-new'}]);
   expect(JSON.parse((await redis.get(personKey))!)).toMatchObject({name:'redis concurrent edit',lastSeenAt:'2026-10-04T00:00:00.000Z'});
   expect(await redis.llen(prefix+'matches')).toBe(1);
   let fenced=false;const beforeFence=await redis.get(personKey);
   Reflect.set(redis,'eval',async(...args:unknown[])=>{if(!fenced&&args[1]===2&&String(args[0]).includes('person.lastSeenAt')){fenced=true;await redis.set(personKey+':withdrawn','withdrawn');}return Reflect.apply(evalOriginal,redis,args);});
   try{expect(await store.ingestAlertMatch(tenant,{...input,alertId:'alert-2',occurredAt:'2026-10-05T00:00:00.000Z'})).toBe('projected');}
   finally{if(evalDescriptor)Object.defineProperty(redis,'eval',evalDescriptor);else Reflect.deleteProperty(redis,'eval');}
   expect(fenced).toBe(true);expect(await redis.get(personKey)).toBe(beforeFence);
  }finally{
   if(!/^i3_watchlist_[a-f0-9]{32}$/.test(dbName)||db.name!==dbName||tenant!==dbName)throw new Error('fixture_cleanup_scope');
   try{for(const key of await redis.keys(`tenant:${tenant}:watchlist:*`))await redis.del(key);await db.getClient().db(dbName).dropDatabase();}finally{await redis.quit();await db.close();}
  }
 },120000);

 it('concurrent identical ingests retain one immutable match and one Redis projection',async()=>{
  const id=randomUUID().replaceAll('-',''),dbName=`i3_watchlist_${id}`,tenant=`i3_watchlist_${id}`;
  const db=await createConnection(mongo!,{dbName,autoIndex:false,autoCreate:false}).asPromise(),redis=new Redis(redisUri!);
  const prefix=`tenant:${tenant}:watchlist:`,personKey=prefix+'person:person-1';
  const input:WatchlistAlertMatchIngest={alertId:'alert-1',watchlistPersonId:'person-1',cameraResourceId:'camera-a',occurredAt:'2026-10-01T00:00:00.000Z',matchScore:0.8,thresholdApplied:0.7,thresholdSource:'person',decision:'matched',profileRevision:3,matcherVersion:'fixture-v1',evidenceState:'none'};
  const person={id:'person-1',name:'fixture',riskLevel:'high',enabled:true,similarityThreshold:0.7,photoCount:0,attachments:[],createdAt:'2026-01-01T00:00:00.000Z'};
  try{
   const matches=db.model(WatchlistMatchEntity.name,WatchlistMatchSchema),people=db.model(WatchlistPersonEntity.name,WatchlistPersonSchema);
   await matches.createIndexes();await people.createIndexes();await people.create({tenantId:tenant,personId:person.id,person,faces:[]});await redis.set(personKey,JSON.stringify(person));
   const store=new WatchlistStore(people,matches);Object.assign(store,{redis,ready:true});jest.spyOn(store,'getPolicy').mockResolvedValue(undefined);
   const results=await Promise.all([store.ingestAlertMatch(tenant,input),store.ingestAlertMatch(tenant,input)]);
   expect(results.filter(x=>x==='projected')).toHaveLength(1);
   expect(results.some(x=>x==='projection_in_progress'||x==='already_projected')).toBe(true);
   expect(await matches.countDocuments({tenantId:tenant,matchId:input.alertId})).toBe(1);
   const row=await matches.findOne({tenantId:tenant,matchId:input.alertId}).lean().exec();expect(row?.match).toMatchObject({id:input.alertId,personId:person.id,cameraResourceId:input.cameraResourceId,ts:input.occurredAt});
   expect((await redis.lrange(prefix+'matches',0,-1)).map(value=>JSON.parse(value))).toEqual([row!.match]);
   expect(await redis.smembers(prefix+'match-projection-ids')).toEqual([input.alertId]);
   expect(await store.ingestAlertMatch(tenant,input)).toBe('already_projected');
   expect((await matches.findOne({tenantId:tenant,matchId:input.alertId}).lean().exec())?.match).toEqual(row!.match);
   expect(await redis.llen(prefix+'matches')).toBe(1);
  }finally{
   if(!/^i3_watchlist_[a-f0-9]{32}$/.test(dbName)||db.name!==dbName||tenant!==dbName)throw new Error('fixture_cleanup_scope');
   try{for(const key of await redis.keys(`tenant:${tenant}:watchlist:*`))await redis.del(key);await db.getClient().db(dbName).dropDatabase();}finally{await redis.quit();await db.close();}
  }
 },120000);

});
