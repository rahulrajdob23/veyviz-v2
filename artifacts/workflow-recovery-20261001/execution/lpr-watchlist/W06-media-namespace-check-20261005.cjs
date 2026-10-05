'use strict';
// Pure SDK callback check: no owners, servers, credentials, DB or cloud effects.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),{Readable}=require('node:stream'),c=require('./W06-runtime-common.cjs');
async function main(){
 const helper=path.join(__dirname,'W06-chain-media.cjs'),source=fs.readFileSync(helper,'utf8'),line=source.split(/\r?\n/).find(value=>value.trim().startsWith('const sdk='));
 assert(line&&line.trim().endsWith(';'),'exact_actual_helper_sdk_expression');
 const {reportArtifactObjectKey,reportArtifactBinding,REPORT_ARTIFACT_RENDERER_VERSION}=require(path.join(c.root,'services/reports/dist/services/reports/src/services/report-artifact.js'));
 const {StorageService}=require(path.join(c.root,'services/reports/dist/services/reports/src/services/storage.service.js'));
 assert(!process.env.CLAMAV_HOST&&!/^true$/i.test(process.env.CLAMAV_REQUIRED??''),'pure_check_requires_no_configured_external_scanner');
 const tenantId=c.packet().clone.ownedTenant,foreign=c.packet().clone.foreignTenant??'w06-foreign-26ad8a14',bucket='w06-26ad8a14',reportPrefix='reports/'+c.sha(tenantId)+'/',rows=new Map(),writes=[];
 const collection={async updateOne(filter,update){const id=filter.bucket+'|'+filter.objectKey;if(rows.has(id))return{upsertedCount:0};rows.set(id,update.$setOnInsert);writes.push(filter);return{upsertedCount:1};}};
 const buffer=row=>Buffer.from(row.bytes),read=async(b,key)=>{const row=rows.get(b+'|'+key);if(!row)throw Object.assign(Error('Owned object absent'),{code:404});return row;};
 const sdk=vm.runInNewContext('('+line.trim().slice('const sdk='.length,-1)+')',{assert,p:{clone:{ownedTenant:tenantId}},c,bucket,reportPrefix,collection,read,buffer,Buffer,Readable,port:0,Date});
 const storage=Object.assign(Object.create(StorageService.prototype),{storage:sdk});
 const row={tenantId,reportRunId:'RPT-W06-pure-namespace-check',scope:'owned-site',snapshot:{template:{facts:'retained'}},summary:'retained facts'},rendererVersion=REPORT_ARTIFACT_RENDERER_VERSION+':legacy',binding=version=>reportArtifactBinding(row,version),objectKey=reportArtifactObjectKey(tenantId,row.reportRunId),bytes=Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
 const actual=await storage.createReportArtifact({bucket,objectKey,buffer:bytes,filename:'owned.pdf',rendererVersion,binding});
 assert.equal(actual.artifact.objectKey,objectKey);assert.equal(actual.artifact.contentType,'application/pdf');assert.equal(actual.artifact.sha256,c.sha(bytes));assert.equal(actual.artifact.reportBinding,binding(rendererVersion));assert.deepEqual(actual.buffer,bytes);
 const [metadata]=await sdk.bucket(bucket).file(objectKey).getMetadata();assert.equal(metadata.metadata.reportBinding,binding(rendererVersion));assert.equal(metadata.metadata.reportSha256,c.sha(bytes));assert.equal(metadata.contentType,'application/pdf');
 const verified=await storage.inspectReportArtifact(bucket,objectKey,binding,actual.artifact);assert.deepEqual(verified.buffer,bytes);
 const repeated=await storage.createReportArtifact({bucket,objectKey,buffer:bytes,filename:'owned.pdf',rendererVersion,binding});assert.deepEqual(repeated.artifact,actual.artifact);assert.equal(writes.length,1,'conditional_creation_reuses_actual_winner');
 const malformed=[reportArtifactObjectKey(foreign,row.reportRunId),'reports/'+tenantId+'/'+c.sha(row.reportRunId)+'.pdf',reportPrefix+'a'.repeat(63)+'.pdf',reportPrefix+'a'.repeat(65)+'.pdf',reportPrefix+'A'.repeat(64)+'.pdf',reportPrefix+'a'.repeat(64)+'.PDF',objectKey+'/extra',reportPrefix+'extra/'+c.sha(row.reportRunId)+'.pdf',objectKey+'\n',objectKey+'\r\n',reportPrefix+'../'+c.sha(row.reportRunId)+'.pdf'];
 for(const key of malformed)await assert.rejects(sdk.bucket(bucket).file(key).save(bytes,{contentType:'application/pdf',preconditionOpts:{ifGenerationMatch:0}}),/owned_tenant_object_namespace/);
 await assert.rejects(sdk.bucket('foreign-bucket').file(objectKey).save(bytes,{}),/only_new_W06_bucket_writable/);
 await assert.rejects(sdk.bucket(bucket).file(objectKey).save(bytes,{preconditionOpts:{ifGenerationMatch:1}}));
 await assert.rejects(storage.inspectReportArtifact(bucket,objectKey,()=> '0'.repeat(64),actual.artifact),/identity mismatch/);
 await assert.rejects(storage.inspectReportArtifact(bucket,objectKey,binding,{...actual.artifact,generation:'2'}));
 const checks={canonicalNativeCreateReadback:true,nestedBindingMetadataPreserved:true,exactPdfSha256:c.sha(bytes),immutableGeneration:'1',conditionalIdempotentReuse:true,foreignMalformedDenied:malformed.length,bucketDenied:true,wrongPreconditionDenied:true,wrongBindingDenied:true,wrongGenerationDenied:true,actualHelperCallbacks:true};
 const receipt={at:new Date().toISOString(),helperSha256:c.sha(fs.readFileSync(helper)),checkSha256:c.sha(fs.readFileSync(__filename)),canonicalModules:['services/reports/dist/services/reports/src/services/report-artifact.js','services/reports/dist/services/reports/src/services/storage.service.js'].map(file=>({file,sha256:c.sha(fs.readFileSync(path.join(c.root,file)))})),checks,namespace:reportPrefix+'<lowercase64>.pdf',effects:'in-memory collection only; no runtime workflow/auth/DB/cloud',workflowAcceptance:false};
 const artifact=c.save('media-namespace-check',receipt);process.stdout.write(JSON.stringify({artifact,nativeCheckPassed:true,...checks})+'\n');
}
main().catch(error=>{process.stderr.write(JSON.stringify(c.publicError(error))+'\n');process.exitCode=1;});
