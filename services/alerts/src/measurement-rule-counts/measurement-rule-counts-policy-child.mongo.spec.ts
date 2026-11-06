// Cloud-only owner transactions. Configured SOURCE and transport are deliberately not fabricated here.
import {createConnection,type Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {MongoResponsePolicyStore,RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from '../response-policy/response-policy.store';
import {ConfiguredPolicyRecovery} from '../notification-decisions/configured-policy-recovery';
import {MeasurementRuleCountsPolicyChild} from './measurement-rule-counts-policy-child';
import {MongoCountPendingScopes} from './measurement-rule-counts-pending-scopes';
import {createMountedCountOwners} from './measurement-rule-counts-mounted';
import {MeasurementRuleCountsService} from './measurement-rule-counts.service';
import {countScope,scopeKey,ownerHash,type CountAuthority} from './measurement-rule-counts.contract';
import {decision,fixtureScope,milestone} from './measurement-rule-counts.test-fixtures';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('count policy child real transaction ownership',()=>{
  let connection:Connection,store:MongoResponsePolicyStore;
  const dbName=`i3_count_policy_child_${randomUUID().replaceAll('-','')}`;
  const authority:CountAuthority={verify:async leaf=>({version:1,...countScope(leaf),milestoneId:leaf.milestoneId,payloadHash:leaf.payloadHash,
    authorityRef:'fixture-only',validUntil:Date.now()+60000}),assertInSession:async()=>true};
  beforeAll(async()=>{
    connection=await createConnection(uri!,{dbName}).asPromise();
    const hello=await connection.db!.admin().command({hello:1});if(!hello.setName&&hello.msg!=='isdbgrid')throw new Error('transactional Mongo required');
    await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();
    store=new MongoResponsePolicyStore(connection);
  },30000);
  afterAll(async()=>{await connection?.close();});
  it('retains both milestones once, holds absent SOURCE, and prevents post-purge recreation',async()=>{
    const recovery=new ConfiguredPolicyRecovery(connection,{} as never,{} as never);
    const child=new MeasurementRuleCountsPolicyChild(connection,store,recovery);
    const counts=new MeasurementRuleCountsService(store,authority,undefined,undefined,child);
    const first=milestone(decision(1,'open','false',1),1,'opened'),second=milestone(decision(2,'observe','true',2),2);
    await counts.accept(first,{});await counts.accept(second,{});
    await counts.reconcile(fixtureScope);await counts.reconcile(fixtureScope);
    expect(await child.reconcileOpening(fixtureScope)).toMatchObject({status:'held',reason:'original_source_join_unavailable'});
    const rows=connection.model(RESPONSE_POLICY_MODEL);
    expect(await rows.countDocuments({tenantId:fixtureScope.tenantId,policyId:scopeKey(fixtureScope),kind:'policy_child',key:{$in:[first.milestoneId,second.milestoneId]}})).toBe(2);
    const replay=await child.acceptCommitted({scope:fixtureScope,intakeId:first.milestoneId,intakeHash:first.payloadHash,milestone:first});
    expect(replay.owned).toBe(true);
    await connection.model(AlertTriageGenerationEntity.name).updateOne({tenantId:fixtureScope.tenantId},{$set:{purgedAt:new Date()}},{upsert:true});
    await expect(child.acceptCommitted({scope:fixtureScope,intakeId:first.milestoneId,intakeHash:first.payloadHash,milestone:first})).rejects.toThrow();
    expect(await rows.countDocuments({tenantId:fixtureScope.tenantId,policyId:scopeKey(fixtureScope),kind:'policy_child',key:{$in:[first.milestoneId,second.milestoneId]}})).toBe(2);
  });
  it('pages due scoped heads fairly, holds malformed rows and requires the exact index',async()=>{
    const rows=connection.model(RESPONSE_POLICY_MODEL),now=Date.now();
    // The preceding case deliberately left this legitimate head pending. Put it after the 35 fixture heads.
    const prior=await rows.updateOne({tenantId:fixtureScope.tenantId,policyId:scopeKey(fixtureScope),kind:'count_progress',key:'head','data.status':'pending'},
      {$set:{'data.dueAt':now-99}});expect(prior.matchedCount).toBe(1);
    const entries=Array.from({length:35},(_,index)=>{const scope={...fixtureScope,tenantId:`scan-${index}`,episodeId:`episode-${index}`};
      return {tenantId:scope.tenantId,policyId:scopeKey(scope),kind:'count_progress',key:'head',data:{scope,status:'pending',dueAt:now-100}};});
    await rows.insertMany([...entries,{tenantId:'bad',policyId:'wrong',kind:'count_progress',key:'head',data:{status:'pending',dueAt:now-101}}]);
    const scanner=new MongoCountPendingScopes(connection,()=>now),first=await scanner.page(null,32);
    // The malformed earliest row occupies one raw position; the prior head sorts last.
    expect(first.scopes).toHaveLength(31);expect(first.next).toBeTruthy();
    const second=await scanner.page(first.next,32);expect(second.scopes).toHaveLength(5);expect(second.next).toBeNull();
    const all=[...first.scopes,...second.scopes],actual=all.map(scope=>ownerHash(countScope(scope))).sort(),
      expected=[fixtureScope,...entries.map(entry=>entry.data.scope)].map(scope=>ownerHash(countScope(scope))).sort();
    expect(all).toHaveLength(36);expect(new Set(actual).size).toBe(36);expect(actual).toEqual(expected);
    expect(all.some(scope=>scope.tenantId==='bad')).toBe(false);
    await expect(scanner.page(first.next+'=',32)).rejects.toThrow('count_pending_scope_cursor_invalid');
    await rows.collection.dropIndex('response_policy_count_pending_due_v1');
    try{await expect(scanner.page(null,32)).rejects.toThrow('count_pending_scope_index_unavailable');}
    finally{await rows.createIndexes();}
  });
  it('does not recreate a count head when a stale scan races a tenant tombstone',async()=>{
    const tenantId='purged-count-scan',scope={...fixtureScope,tenantId};
    await connection.model(AlertTriageGenerationEntity.name).create({tenantId,purgedAt:new Date()});
    // Factory wiring is the test boundary; no materialization or remote owner is invoked.
    const runtime={countOwnerPorts:()=>({work:{},recovery:{}})},app={measurementRuleCountMaterializer:()=>({})};
    const owners=await createMountedCountOwners(connection,app as never,runtime as never,{} as never,true);
    if(!owners)throw new Error('fixture_count_mount_unavailable');
    try{await expect(owners.counts.reconcile(scope)).rejects.toThrow();
      expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({tenantId,policyId:scopeKey(scope),kind:'count_progress'})).toBe(0);
    }finally{owners.analytics.onModuleDestroy();}
  });
});
