'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),Module=require('node:module'),net=require('node:net'),os=require('node:os');
const root=path.resolve(__dirname,'../../../..'),sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex'),read=ref=>{const bytes=fs.readFileSync(ref.path);assert.equal(sha(bytes),ref.sha256,'pinned reference changed');return JSON.parse(bytes);};
function comparePackages(primary,candidate){assert.deepEqual(JSON.parse(primary),JSON.parse(candidate),'package field delta');assert.equal(primary.replaceAll('\r\n','\n'),candidate,'package delta exceeds CRLF');return{primarySHA256:sha(primary),candidateSHA256:sha(candidate),removedCR:(primary.match(/\r/g)||[]).length,parsedFieldsExact:true};}
function admission(request){
 for(const pin of request.pins)assert.equal(sha(fs.readFileSync(pin.path)),pin.sha256,'native helper pin changed');
 const extraction=read(request.extraction),inventory=read(request.inventory),before=read(request.beforeInventory),delta=read(request.delta),binding=read(request.bindingRequest),custody=read(request.custody),sbom=read(request.sbom);
 assert.equal(extraction.imageRef,request.imageRef);assert.equal(extraction.completed,true);assert.equal(extraction.containerStarts,0);assert.equal(extraction.cleanup.length,1);assert(extraction.cleanup[0].neverStarted&&extraction.cleanup[0].removedWithoutForce);
 assert.equal(request.imageRef,custody.candidate.imageRef);assert.equal(custody.candidate.proxyAddr,'2.0.8');assert.equal(custody.candidate.criticalFindings,0);
 for(const pin of custody.evidence)assert.equal(sha(fs.readFileSync(pin.path)),pin.sha256,'native custody changed');
 for(const pin of binding.sourcePins)assert.equal(sha(fs.readFileSync(pin.path)),pin.sha256,'physical source/dependency metadata changed');
 const physical=new Map(before.files.map(row=>[row.key+'/'+row.path,row])),mapping=new Map(),executable=/\.(?:js|cjs|mjs)$/;
 assert.deepEqual(delta.runtimeJavaScriptDelta,[{path:'shared/config/secret-env.spec.js',kind:'removed',beforeSHA256:'99fdbb591b60aed89bfcabdb580e6f7009fa0c271b030367848b56738627e986',imageSHA256:null}]);
 for(const row of before.files){const base=binding.comparisonRoots.find(x=>x.key===row.key);assert(base);assert.equal(sha(fs.readFileSync(path.join(base.path,row.path))),row.sha256,'physical distribution changed');}
 for(const row of inventory.physicalCandidateFiles.filter(x=>executable.test(x.path))){
  const old=physical.get(row.key+'/'+row.path);assert(old);assert.equal(row.sha256,old.sha256,'raw executable delta');
  const physicalFile=path.resolve(binding.comparisonRoots.find(x=>x.key===row.key).path,row.path),selected=path.resolve(request.extractedRoot,row.key,row.path);
  assert.equal(sha(fs.readFileSync(selected)),row.sha256,'extracted executable changed');assert(!require.cache[physicalFile],'bind before native imports');mapping.set(physicalFile,{selected,sha256:row.sha256});
 }
 assert.equal(mapping.size,96);const packages=binding.packagePins.map(pin=>{assert.equal(sha(fs.readFileSync(pin.path)),pin.sha256);return{key:pin.key,...comparePackages(fs.readFileSync(pin.path,'utf8'),fs.readFileSync(path.join(request.extractedRoot,pin.key+'-package.json'),'utf8'))};});
 for(const dependency of binding.dependencyPackages){assert.equal(sha(fs.readFileSync(dependency.path)),dependency.sha256);assert.deepEqual([...new Set(sbom.components.filter(x=>x.name===dependency.name).map(x=>x.version))],[dependency.version],'direct dependency version mismatch requires qualification');}
 return{mapping,packages,binding,physical,dependencyVersionsMatched:binding.dependencyPackages.length};
}
function assertOwnedDatabase(connection,database,originals){assert.match(database,/^legal_d16_connected_[a-f0-9]{32}$/);assert(!originals.includes(database));assert.equal(connection.name,database);}
function auditRows(rows){return rows.map(({updatedAt,...row})=>row);}
function scalar(receipt,field,actual,expected){receipt.stage=field;try{assert.equal(actual,expected,field);}catch(error){error.safeAssertion={field,actual,expected};throw error;}}
function safeFailure(error,stage){return{name:error.name,stage,...(error.safeAssertion?{assertion:error.safeAssertion}:{})};}
async function createClone({source,connection,collections,owned,whole,state}) {
 state.preimages={};for(const name of collections)state.preimages[name]=await source.db.collection(name).find({}, {promoteValues:false,promoteLongs:false}).toArray();
 for(const name of collections){owned();state.creationAttempted=true;await connection.db.createCollection(name);if(state.preimages[name].length){owned();await connection.db.collection(name).insertMany(state.preimages[name]);}}
 state.cloneBefore=await whole(connection);state.cloneComplete=true;
}
async function cleanupClone({connection,collections,owned,whole,state,nativeClosed,receipt}) {
 if(!state.creationAttempted)return;assert.equal(nativeClosed,true,"native owners closed before clone inverse");owned();
 assert((await connection.db.listCollections().toArray()).every(x=>collections.includes(x.name)),"only owned Legal collections");
 if(state.cloneComplete){assert.equal(typeof state.cloneBefore,"string");for(const name of collections){assert(Array.isArray(state.preimages[name]));owned();await connection.db.collection(name).deleteMany({});if(state.preimages[name].length){owned();await connection.db.collection(name).insertMany(state.preimages[name]);}}assert.equal(await whole(connection),state.cloneBefore,"exact clone inverse");receipt.cloneRestored=true;}
 else {assert.equal(state.businessStarted,false,"partial clone cannot have business effects");receipt.partialCloneCleanup=true;receipt.cloneRestored=false;}
 owned();await connection.dropDatabase();receipt.ownedCloneDropped=true;
}
async function run(request){
 assert.equal(request.rootReviewed,true,'root source review required');assert.equal(process.env.LEGAL_D16_CONNECTED_LEASE,'exclusive');assert(request.minimumHostMiB>=1856);assert(os.freemem()/1048576>=request.minimumHostMiB,'root memory admission');
 assert.equal(request.mongoUri,'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal');assert.equal(request.protectedOriginalDatabases.length,3);assert.equal(new Set(request.protectedOriginalDatabases).size,3);
 assert.equal(request.sourceDatabase,request.protectedOriginalDatabases[0]);assert(!fs.existsSync(request.outputPath),'fresh actual receipt required');
 const admitted=admission(request),loaded=[],oldExtension=Module._extensions['.js'],omitted=path.resolve(root,'libs/shared/dist/config/secret-env.spec.js');
 Module._extensions['.js']=function(owner,filename){assert.notEqual(filename,omitted,'image-pruned test must not execute');const selected=admitted.mapping.get(filename);if(!selected)return oldExtension(owner,filename);const bytes=fs.readFileSync(selected.selected);assert.equal(sha(bytes),selected.sha256);loaded.push({physicalFilename:filename,candidateFilename:selected.selected,actualExecutedSHA256:selected.sha256});owner._compile(bytes.toString('utf8'),filename);};
 const receipt={kind:'legal-d16-connected-candidate-component',completed:false,checks:[],physicalCandidateFiles:96,actualExecutedHashes:loaded,packages:admitted.packages,directDependencyVersionsMatched:admitted.dependencyVersionsMatched,thirdPartyContentsQualified:false,wholeImageRuntimeProven:false,humanWebAuthenticationProven:false,aliasBound:true,originalDistWrites:0,cleanup:[]};
 const originals=[],collections=['legal_documents','legal_acceptances'],cloneState={creationAttempted:false,cloneComplete:false,cloneBefore:null,businessStarted:false};let connection,app,client,port,failed;
 const database='legal_d16_connected_'+crypto.randomUUID().replaceAll('-',''),tenant='legal-fixture-'+crypto.randomUUID(),principal={tenantId:tenant,principalType:'user',principalId:crypto.randomUUID()};receipt.ownedDatabase=database;
 const mongoose=require('mongoose'),c=require('../applying-human/Applying-human-common.cjs'),r=require('../ai-sync/runtime.cjs');
 const owned=()=>assertOwnedDatabase(connection,database,request.protectedOriginalDatabases);
 try{
  for(const name of request.protectedOriginalDatabases){const current=await mongoose.createConnection(request.mongoUri,{dbName:name,autoCreate:false,autoIndex:false,maxPoolSize:1}).asPromise();originals.push({name,connection:current,before:await c.whole(current)});}
  assert(!(await originals[0].connection.db.admin().listDatabases()).databases.some(x=>x.name===database),'owned clone must be absent');assert(os.freemem()/1048576>=request.minimumHostMiB,'post-import memory admission');
  connection=await mongoose.createConnection(request.mongoUri,{dbName:database,autoCreate:false,autoIndex:false,maxPoolSize:2}).asPromise();owned();
  await createClone({source:originals[0].connection,connection,collections,owned,whole:c.whole,state:cloneState});receipt.cloneBefore=cloneState.cloneBefore;process.env.INTERNAL_SERVICE_TOKEN=crypto.randomUUID();delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const support=require('../analytics/DA05-detail-after-localized-support.cjs');
  const legal=await support.startAdmission(connection,async(name,controller,providers)=>{assert.equal(name,'legal');port=await r.freePort();app=await require('../dashboard-alerts/DA06-tcp-native.cjs').tcpOwner([controller],providers,port,new(require(path.join(root,'services/legal/dist/http-rpc-exception.filter.js')).HttpRpcExceptionFilter)());return port;});
  assert.equal(legal.owner.constructor,require(path.join(root,'services/legal/dist/legal.service.js')).LegalService);
  const{ClientProxyFactory,Transport}=require('@nestjs/microservices'),{firstValueFrom}=require('rxjs');client=ClientProxyFactory.create({transport:Transport.TCP,options:{host:'127.0.0.1',port}});
  const rpc=(cmd,input={})=>r.deadline(firstValueFrom(client.send({cmd},{internalToken:process.env.INTERNAL_SERVICE_TOKEN,...input})),'native_legal_rpc',10000);
  cloneState.businessStarted=true;const current=await rpc('legal.documents.current',{locale:'en'});assert.equal(current.data.length,3);const before=await rpc('legal.acceptance.status',principal);assert.equal(before.productAccessAllowed,false);assert.equal(before.missingDocuments.length,3);receipt.checks.push({name:'user-not-accepted-before-write',pass:true});
  for(const[cmd,input,status]of [['legal.acceptance.accept',{...principal,internalToken:'invalid'},403],['legal.acceptance.accept',{...principal,tenantId:' '},400],['legal.acceptance.accept',{...principal,principalId:' '},400],['legal.acceptance.status',{...principal,principalId:' '},400]]){const wholeBefore=await c.whole(connection);await assert.rejects(rpc(cmd,input),error=>error.statusCode===status||error.status===status);assert.equal(await c.whole(connection),wholeBefore,'refused RPC must not write');receipt.checks.push({name:cmd+'-refused-'+status,pass:true});}
  receipt.stage='valid-accept-rpc';const accepted=await rpc('legal.acceptance.accept',principal);scalar(receipt,'accepted-product-access',accepted.productAccessAllowed,true);scalar(receipt,'accepted-document-count',accepted.acceptedDocuments.length,3);
  receipt.stage='acceptance-mongo-readback';const exact=await connection.db.collection('legal_acceptances').find({tenantId:tenant}).toArray();scalar(receipt,'persisted-acceptance-count',exact.length,3);scalar(receipt,'persisted-user-principal-match',exact.every(x=>x.principalType==='user'&&x.principalId===principal.principalId),true);
  const matchesCurrent=(rows,versionField)=>rows.length===current.data.length&&current.data.every(doc=>rows.some(row=>row.documentType===doc.documentType&&row[versionField]===doc.version&&row.documentHash===doc.documentHash));scalar(receipt,'accepted-current-document-version-hash',matchesCurrent(accepted.acceptedDocuments,'documentVersion'),true);scalar(receipt,'persisted-current-document-version-hash',matchesCurrent(exact,'documentVersion'),true);
  const acceptanceRows=()=>connection.db.collection('legal_acceptances').find({}, {promoteValues:false,promoteLongs:false}).sort({_id:1}).toArray(),acceptanceHash=rows=>sha(mongoose.mongo.BSON.EJSON.stringify(auditRows(rows),null,2,{relaxed:false}));
  receipt.stage='repeat-before-mongo-read';const rowsBefore=await acceptanceRows(),acceptedWhole=acceptanceHash(rowsBefore);receipt.stage='repeat-accept-rpc';const repeated=await rpc('legal.acceptance.accept',principal);scalar(receipt,'repeat-product-access',repeated.productAccessAllowed,true);receipt.stage='repeat-after-mongo-read';const rowsAfter=await acceptanceRows();scalar(receipt,'repeat-all-fields-except-updatedAt-sha256',acceptanceHash(rowsAfter),acceptedWhole);scalar(receipt,'repeat-updatedAt-valid-monotonic',rowsAfter.every((row,index)=>row.updatedAt instanceof Date&&rowsBefore[index].updatedAt instanceof Date&&row.updatedAt>=rowsBefore[index].updatedAt),true);receipt.idempotency={allOtherFieldsExact:true,updatedAtQualifiedAsSchemaTimestamp:true,updatedAtChangedRows:rowsAfter.filter((row,index)=>+row.updatedAt!==+rowsBefore[index].updatedAt).length};
  receipt.stage='foreign-tenant-status-rpc';const foreign=await rpc('legal.acceptance.status',{...principal,tenantId:tenant+'-foreign'});scalar(receipt,'foreign-tenant-product-access',foreign.productAccessAllowed,false);receipt.stage='acceptance-audit-list-rpc';const audit=await rpc('legal.acceptance.audit.list',{tenantId:tenant,query:{principalId:principal.principalId}});scalar(receipt,'acceptance-audit-list-count',audit.data.length,3);receipt.checks.push({name:'native-user-write-read-idempotency-and-tenant-boundary',pass:true});receipt.completed=true;
 }catch(error){failed=error;receipt.error=safeFailure(error,receipt.stage??'native-admission');}
 finally{
  let nativeClosed=true;for(const[name,stop]of [['client',()=>client?.close()],['tcp-owner',()=>app?.close()]])try{await stop();receipt.cleanup.push({name,closed:true});}catch(error){failed??=error;nativeClosed=false;receipt.cleanup.push({name,closed:false});}
  if(port)try{await new Promise((resolve,reject)=>{const probe=net.createConnection({host:'127.0.0.1',port});probe.once('connect',()=>{probe.destroy();reject(Error('owned TCP still live'));});probe.once('error',error=>error.code==='ECONNREFUSED'?resolve():reject(error));probe.setTimeout(2000,()=>{probe.destroy();reject(Error('TCP closure inconclusive'));});});receipt.tcpPhysicallyClosed=true;}catch(error){failed??=error;nativeClosed=false;}
  try{await cleanupClone({connection,collections,owned,whole:c.whole,state:cloneState,nativeClosed,receipt});}catch(error){failed??=error;receipt.cloneRestored=false;}
  if(connection)try{await connection.close();receipt.mongoClosed=connection.readyState===0;}catch(error){failed??=error;}
  receipt.originals=[];for(const original of originals)try{const after=await c.whole(original.connection);assert.equal(after,original.before,'original whole store unchanged');receipt.originals.push({database:original.name,before:original.before,after,unchanged:true});}catch(error){failed??=error;}finally{try{await original.connection.close();}catch(error){failed??=error;}}
  Module._extensions['.js']=oldExtension;for(const entry of loaded)delete require.cache[entry.physicalFilename];receipt.aliasRemoved=true;
  try{for(const row of admitted.binding.comparisonRoots){for(const file of admitted.physical.values())if(file.key===row.key)assert.equal(sha(fs.readFileSync(path.join(row.path,file.path))),file.sha256);}receipt.originalDistExact=true;}catch(error){failed??=error;}
  receipt.completed=receipt.completed&&!failed;fs.writeFileSync(request.outputPath,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
 }
 assert(receipt.completed,'native Legal check or closure incomplete');return{receiptPath:request.outputPath,sha256:sha(fs.readFileSync(request.outputPath)),completed:true,wholeImageRuntimeProven:false};
}
if(require.main===module){if(process.argv[2]==='--check'){assert.equal(comparePackages('{"x":1}\r\n','{"x":1}\n').removedCR,1);assert.throws(()=>comparePackages('{"x":1}','{"x":2}'));assert.throws(()=>comparePackages('{ "x":1}','{"x":1}'));console.log(JSON.stringify({sourceCheckPassed:true,packageFieldAndUnexpectedFormattingRefused:true,owners:0,imports:0}));}else{const request=read({path:process.argv[2],sha256:process.argv[3]});run(request).then(value=>console.log(JSON.stringify(value))).catch(()=>{console.error('native_legal_component_or_custody_check_failed');process.exitCode=1;});}}
module.exports={admission,comparePackages,assertOwnedDatabase,createClone,cleanupClone,auditRows,scalar,safeFailure,run};
