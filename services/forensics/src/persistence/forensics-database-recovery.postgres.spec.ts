import { randomUUID, createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync, lstatSync, realpathSync } from 'node:fs';
import { Pool } from 'pg';
import { ForensicsDbService } from './forensics-db.service';
import { FORENSICS_DB_MIGRATIONS } from './forensics-migrations';
import { ForensicsStore } from '../services/forensics.store';
import { aiInboxHash } from '../services/ai-inbox.store';
import { initializeEvidenceNativeUpload, issueEvidenceNativeUpload, beginEvidenceNativeCompletion, settleEvidenceNativeCompletion } from '../services/forensics-evidence-upload';
import { ForensicsTenantPurgeService } from '../domains/forensics/forensics-tenant-purge.service';
import type { ForensicsSearchRecord } from '../services/forensics.types';
import type { ForensicsEvidenceUploadGrant } from '@veyviz/contracts';

const root='/run/veyviz-private/capture-predicate-owner', build=process.env.BUILD_ID??'', phase=process.env.RECORDINGS_RECOVERY_PHASE;
const schema='recordings_recovery_owner', ledger=`${root}/recordings-recovery-postgres-native-calls.jsonl`;
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function event(tenant:string,operation:string){appendFileSync(ledger,JSON.stringify({tenant,operation})+'\n',{mode:0o600});}
function count(tenant:string,operation:string){return readFileSync(ledger,'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x)).filter(x=>x.tenant===tenant&&x.operation===operation).length;}

// The root runs prepare, verify-graceful and verify-crash serially around real fixture process loss.
// SDK adapters are instrumentation stubs. The scope is retained-disk DB recovery, not provider durability.
describe(`Forensics full database process recovery: ${phase}`,()=>{
  jest.setTimeout(60000);
  let pool:Pool|undefined, admin:Pool|undefined, db:ForensicsDbService, store:ForensicsStore, completedCases=0;
  const scenarios=phase==='prepare'?['graceful','crash']:[phase==='verify-graceful'?'graceful':'crash'];
  beforeAll(async()=>{
    if(process.platform!=='linux'||process.env.RECORDINGS_CLOUD_FIXTURE!=='1'||process.env.RECORDINGS_RECOVERY_FIXTURE!=='1'||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(build)||!['prepare','verify-graceful','verify-crash'].includes(phase??''))throw new Error('Owned Cloud recovery phase required');
    if(lstatSync(root).isSymbolicLink()||realpathSync(root)!==root||lstatSync(`${root}/owner`).isSymbolicLink()||readFileSync(`${root}/owner`,'utf8')!==build)throw new Error('Private custody owner mismatch');
    const value=process.env.FORENSICS_RECOVERY_POSTGRES_URL??'',uri=new URL(value),database=`veyviz_recovery_${build.replaceAll('-','')}`;
    if(uri.protocol!=='postgresql:'||uri.hostname!=='recordings-recovery-postgres'||uri.port!=='5432'||uri.pathname!=='/'+database||uri.username!=='postgres'||uri.search||uri.hash)throw new Error('Exact isolated recovery PostgreSQL required');
    admin=new Pool({connectionString:value,max:1,connectionTimeoutMillis:5000,query_timeout:10000});
    const marker=await admin.query('SELECT current_database() AS db,build_id,kind,volume_name,sentinel FROM public.veyviz_recovery_fixture');
    expect(marker.rows).toEqual([{db:database,build_id:build,kind:'recordings-recovery-postgres',volume_name:`recordings-recovery-postgres-${build}-data`,sentinel:`committed-${build}`}]);
    if(phase==='prepare'){
      await admin.query(`CREATE SCHEMA ${schema}`);
      await admin.query('CREATE TABLE public.recordings_recovery_proofs(id text PRIMARY KEY,build_id text NOT NULL,proof jsonb NOT NULL)');
      writeFileSync(ledger,'',{mode:0o600,flag:'wx'});
    }
    if(phase!=='prepare'&&(lstatSync(ledger).isSymbolicLink()||!lstatSync(ledger).isFile()))throw new Error('Private native-call ledger mismatch');
    pool=new Pool({connectionString:value,max:4,options:`-c search_path=${schema}`,connectionTimeoutMillis:5000,query_timeout:10000});
    db=new ForensicsDbService();(db as unknown as {pool:Pool}).pool=pool;store=new ForensicsStore(db);
    if(phase==='prepare')for(const migration of FORENSICS_DB_MIGRATIONS)for(const sql of migration.statements)await pool.query(sql);
  });
  afterAll(async()=>{try{await pool?.end();}finally{await admin?.end();}});
  function dependencies(){return {send:jest.fn(async(command:string,input:any)=>{
    if(command==='tenancy.tenant.purge_authorize_owner')return {allowed:true,authorizedUntil:Date.now()+20000};
    if(command!=='forensics.evidence.native-dispose')throw new Error('Unexpected external call');
    event(input.tenantId,input.action);
    if(input.action==='delete')return {action:'removed'};
    throw new Error('Native operation remains unknown; never repeat completion or abort');
  })};}
  async function seed(tenant:string,settled:boolean){
    const id=`search-${tenant}`,taskId=`task-${tenant}`,now=new Date().toISOString();
    const grant:ForensicsEvidenceUploadGrant={tenantId:tenant,cameraId:'camera',serviceClientId:'client',request:{requestId:randomUUID(),searchId:id,taskId,resultId:'result',kind:'frame',contentType:'image/jpeg',byteLength:16,md5:'AAAAAAAAAAAAAAAAAAAAAA=='},
      bucket:'fixture-bucket',objectKey:`tenants/${tenant}/forensics/uploads/${id}/${taskId}/result/frame.jpg`,locator:`https://storage.googleapis.com/fixture-bucket/tenants/${tenant}/forensics/uploads/${id}/${taskId}/result/frame.jpg`,retentionPolicyRef:'policy:binding',retentionDays:1,expiresAt:Date.now()+900000};
    const record:ForensicsSearchRecord={id,tenantId:tenant,status:'queued',createdAt:now,updatedAt:now,source:{type:'recording',recordingId:'recording',cameraId:'camera'},people:[{personId:'person',personName:'Fixture',faceUrl:'https://example.com/face.jpg'}],
      tasks:[{taskId,personId:'person',personName:'Fixture',status:'queued',internalStatus:'dispatch_pending',submittedAt:now,updatedAt:now,evidenceUploads:[grant]}],results:[],errors:[]};
    await store.saveSearch(record);
    const attempt=randomUUID(),operation=randomUUID();
    await store.updateSearch(tenant,id,current=>{
      const g=current.tasks[0].evidenceUploads![0];initializeEvidenceNativeUpload(g,attempt);
      issueEvidenceNativeUpload(g,attempt,{version:1,protocol:'gcs-resumable-v1',bindingHash:g.nativeInit!.bindingHash,sessionHash:`sha256:${'b'.repeat(64)}`,targetHash:`sha256:${'c'.repeat(64)}`,nonce:randomUUID()});
      beginEvidenceNativeCompletion(g,operation);
      if(settled)settleEvidenceNativeCompletion(g,operation,{nativeWriteSettled:true,protocol:'gcs-resumable-v1',bindingHash:g.nativeInit!.bindingHash,sessionHash:g.nativeSession!.sessionHash,sizeBytes:16,contentType:'image/jpeg',md5Base64:g.request.md5,version:'123456',timeCreated:now});
      return current;
    },{evidenceWrite:true});
    return {id,taskId,grant:(await store.getSearch(tenant,id))!.tasks[0].evidenceUploads![0]};
  }
  for(const scenario of scenarios)it(`retains ${scenario} native journals, fences and exact operation identity without resends`,async()=>{
    const unknownTenant=`unknown-${scenario}`,settledTenant=`settled-${scenario}`,purgeId=`purge-${scenario}`;
    const deps=dependencies(),purger=new ForensicsTenantPurgeService(db,deps as never);
    if(phase==='prepare'){
      const unknown=await seed(unknownTenant,false),settled=await seed(settledTenant,true);
      expect(await purger.purgeTenant(unknownTenant,purgeId)).toMatchObject({ok:false,retryable:true});
      unknown.grant=(await store.getSearch(unknownTenant,unknown.id))!.tasks[0].evidenceUploads![0];
      expect(await purger.purgeTenant(settledTenant,purgeId)).toMatchObject({ok:true});
      const row=await db.query('SELECT native_disposition_journal FROM forensics_ai_tenant_fences WHERE tenant_hash=$1',[aiInboxHash(settledTenant)]);
      expect(row.rows[0].native_disposition_journal[purgeId][0].grant).toMatchObject({nativeCompletion:{version:'123456'},nativeDisposition:{state:'removed',version:'123456'}});
      await db.query('INSERT INTO public.recordings_recovery_proofs(id,build_id,proof) VALUES ($1,$2,$3::jsonb)',[scenario,build,JSON.stringify({unknown,settled,journalHash:hash(row.rows[0].native_disposition_journal)})]);
    }else{
      const proof=await db.query('SELECT build_id,proof FROM public.recordings_recovery_proofs WHERE id=$1',[scenario]);expect(proof.rows[0].build_id).toBe(build);
      const saved=proof.rows[0].proof;
      expect((await db.query("SELECT value FROM public.recordings_recovery_transaction WHERE id='transaction'")).rows[0].value).toBe('committed');
      const unknown=(await store.getSearch(unknownTenant,saved.unknown.id))!.tasks[0].evidenceUploads![0];
      expect(unknown).toEqual(saved.unknown.grant);expect(unknown.nativeInit?.state).toBe('completing');expect(unknown.completedAt).toBeUndefined();
      expect(()=>initializeEvidenceNativeUpload(structuredClone(unknown),randomUUID())).toThrow();
      expect((await db.query('SELECT tenant_hash FROM forensics_ai_tenant_fences WHERE tenant_hash=$1',[aiInboxHash(unknownTenant)])).rows).toHaveLength(1);
      await expect(store.updateSearch(unknownTenant,saved.unknown.id,current=>current,{evidenceWrite:true})).rejects.toThrow(/quiesced/);
      expect(await purger.purgeTenant(unknownTenant,purgeId)).toMatchObject({ok:false,retryable:true});
      expect((await store.getSearch(unknownTenant,saved.unknown.id))!.tasks[0].evidenceUploads![0]).toEqual(unknown);
      expect(count(unknownTenant,'delete')).toBe(0);expect(count(unknownTenant,'abort')).toBe(0);
      expect(await store.getSearch(settledTenant,saved.settled.id)).toBeNull();
      const row=await db.query('SELECT native_disposition_journal FROM forensics_ai_tenant_fences WHERE tenant_hash=$1',[aiInboxHash(settledTenant)]);
      expect(hash(row.rows[0].native_disposition_journal)).toBe(saved.journalHash);
      expect(await purger.purgeTenant(settledTenant,purgeId)).toMatchObject({ok:true});
      expect(count(settledTenant,'delete')).toBe(1);expect(count(settledTenant,'abort')).toBe(0);
      expect(count(unknownTenant,'reconcile')).toBe(2);
      expect(row.rows[0].native_disposition_journal[purgeId][0].grant.completedAt).toBeUndefined();
    }
    completedCases+=1;
  });
  afterAll(()=>{if(!['prepare','verify-graceful','verify-crash'].includes(phase??''))return;writeFileSync(`${root}/recordings-recovery-postgres-${phase}.json`,JSON.stringify({buildId:build,phase,phaseCasesExpected:scenarios.length,phaseCasesCompleted:completedCases,semanticChecksComplete:completedCases===scenarios.length,
    scope:'isolated retained-disk DB-process recovery with instrumented provider stubs',acceptance:'Jest assertions and external process/volume receipts jointly required'})+'\n',{mode:0o600,flag:'wx'});});
});
