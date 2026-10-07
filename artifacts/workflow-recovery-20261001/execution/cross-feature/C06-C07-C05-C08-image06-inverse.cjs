'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const ENV=['SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_USER_FILE','SMTP_PASS','SMTP_PASS_FILE','SMTP_FROM','REPORT_TENANT_CATALOG_SOURCE','REPORT_TENANT_CATALOG_JSON','REPORT_SITE'];
async function capture(db){const value={};const collections=await db.listCollections().toArray();assert(collections.length<=128);for(const{name}of collections.sort((a,b)=>a.name.localeCompare(b.name))){value[name]=await db.collection(name).find({}).sort({_id:1}).toArray();assert(value[name].length<=512,'bounded C08 typed collection:'+name);}return value;}
function assertSettled(receipt,graph){assert.equal(receipt.c08?.producersSettled,true,'C08 every inverse write requires settled collector');assert.equal(graph.c08Shutdown?.settled,true,'C08 actual native shutdown evidence required');assert(graph.c08Shutdown.joined>=6,'all native producer groups required');}
async function register({graph,receipt,cleanup,save,freeze,prefix},input){
 assert.equal(input.registerBeforeEffects,true);assert.equal(input.requireProducerSettlement,true);assert.equal(typeof input.assertBeforeEachRestoreWrite,'function');
 const custody=require('../permissions/P02-native-graph-inverse-custody20-20261006.cjs'),{BSON}=require('mongodb'),raw=v=>BSON.EJSON.stringify(v,{relaxed:false});
 const scope={database:graph.fixture.database,tenantId:graph.fixture.scope.tenantId,cameraId:graph.fixture.camera.id,actorId:graph.human.sub};assert.deepEqual(input.scope,scope);assert.match(scope.database,/^workflow_d21_[a-f0-9]{32}$/);assert.equal(graph.connection.name,scope.database);
 const file=path.join(graph.workerStateDirectory,'active-config.json');assert.equal(path.dirname(file),graph.workerStateDirectory);assert(fs.existsSync(file),'same parent worker checkpoint required');
 const privatePrefix=prefix+'-c08-effects',lease={pins:freeze.pins,currentCheckpoint:null,runtimeDescriptor:{prefix:privatePrefix},graphInverseCustody:{path:path.join('C:/secure','veyviz-'+path.basename(privatePrefix)+'-graph-inverse-20261006.dpapi'),currentUserDPAPI:true}};
 const before={mongo:await capture(graph.connection.db),worker:{path:file,bytes:fs.readFileSync(file)},environment:Object.fromEntries(ENV.map(name=>[name,{present:Object.hasOwn(process.env,name),value:process.env[name]??null}]))};
 const sealed=custody.seal({lease,before,originalAuth:{},originalSource:{scope,descriptorSha256:input.descriptorSha256,media:{collection:graph.media.collection.collectionName,bucket:graph.media.bucket},genuineParentSessionsReused:true}});
 const writeGuard=()=>{assertSettled(receipt,graph);input.assertBeforeEachRestoreWrite();};
 cleanup.push(async()=>{
  writeGuard();const restored=custody.read(lease,sealed),current=await capture(graph.connection.db);assert.equal(raw(restored.before),raw(before));
  const names=new Set([...Object.keys(before.mongo),...Object.keys(current)]);for(const name of names)if(!Object.hasOwn(before.mongo,name))assert.equal(name,'c08_smtp_effects','unexpected new collection must be root-qualified');
  const session=graph.connection.getClient().startSession();let changed=0;try{await session.withTransaction(async()=>{
   for(const name of names){const original=restored.before.mongo[name]??[],now=current[name]??[];const id=row=>raw(row._id),oldById=new Map(original.map(row=>[id(row),row]));
    for(const old of original)assert(now.some(row=>id(row)===id(old)),'C08 unexpected original row deletion:'+name);
    for(const row of now){const old=oldById.get(id(row));if(old&&raw(old)===raw(row))continue;assert(row.tenantId===scope.tenantId||(name===graph.media.collection.collectionName&&row.bucket===graph.media.bucket),'C08 foreign row inverse refused:'+name);const filter={_id:row._id,$expr:{$eq:['$$ROOT',{$literal:row}]}};writeGuard();const result=old?await graph.connection.db.collection(name).replaceOne(filter,old,{session}):await graph.connection.db.collection(name).deleteOne(filter,{session});assert.equal(old?result.matchedCount:result.deletedCount,1,'C08 full current document CAS');changed++;}
   }
  },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}finally{await session.endSession();}
  for(const name of names)if(!Object.hasOwn(before.mongo,name)){assert.equal(await graph.connection.db.collection(name).countDocuments({}),0);writeGuard();await graph.connection.db.collection(name).drop();}
  const workerBefore=Buffer.isBuffer(restored.before.worker.bytes)?restored.before.worker.bytes:Buffer.from(restored.before.worker.bytes.value());writeGuard();fs.writeFileSync(file,workerBefore);assert.equal(sha(fs.readFileSync(file)),sha(before.worker.bytes));
  for(const[name,value]of Object.entries(restored.before.environment)){writeGuard();if(value.present)process.env[name]=value.value;else delete process.env[name];}
  assert.equal(raw(await capture(graph.connection.db)),raw(restored.before.mongo),'all scoped collection/media typed preimages restored');receipt.c08.inverse={restored:true,rowsChanged:changed,everyWriteGuarded:true,wholeTypedPreimagesExact:true,workerFileExact:true};save();
 });
 return{...sealed,registeredBeforeEffects:true,typedMongoPreimages:true,workerFilePreimage:true,environmentPreimages:true,everyActualRestoreWriteGuarded:true};
}
module.exports={register,capture,assertSettled,ENV};
