'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../../../../..'),baseline=path.dirname(__dirname),output=path.join(__dirname,'failed-hook-qualification.actual.json');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex'),read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const reference=file=>({path:file,sha256:sha(fs.readFileSync(file))});
assert(!fs.existsSync(output));
const buildFile=path.join(baseline,'full38-admission-after-history-fix-20261007-iam-870-build-describe02.json'),build=read(buildFile);
const digest='sha256:cb84767e400f4b40093d7ad4809becf0c91899e3c7ef71a606f809f44833ed30',source='870cd5bf5a05a77c23a130f42edde2c62bcd5f67';
assert.equal(build.status,'SUCCESS');assert.equal(build.id,'00b0e5b9-e9fe-4388-b3f8-ee2a227b4dec');assert.equal(build.substitutions._SOURCE_REVISION,source);assert(build.results.images.some(image=>image.digest===digest));
const journalFile=path.join(baseline,'audit-runtime-20261008-observer-late01.actual.jsonl'),journal=fs.readFileSync(journalFile,'utf8').trim().split('\n').map(line=>JSON.parse(line));
const jobUid='2de3fa4e-72b2-49a0-bb00-6ff8d406aefb',selected=journal.find(row=>row.event==='native_hook_selected'&&row.jobUid===jobUid);assert(selected);assert(selected.image.endsWith('@'+digest));assert(journal.some(row=>row.event==='collector_failed'&&row.error.includes('native_log_capture_failed')));
const git=file=>cp.execFileSync('git',['show',source+':'+file],{cwd:root,encoding:'utf8',maxBuffer:1000000});
const files=['services/iam/src/tenant-client-reconcile.main.ts','services/iam/src/operator-realm-bootstrap.module.ts','services/iam/src/domain/iam.service.ts','services/iam/Dockerfile'];
const [entry,moduleSource,iam,dockerfile]=files.map(git),main=entry.slice(entry.indexOf('export async function main()'));
assert(main.indexOf('createApplicationContext')<main.indexOf('reconcileTenantClients(app.get'));assert(moduleSource.includes('IamService'));assert(!moduleSource.includes('TopologyCameraReferencesClient'));
const constructor=iam.slice(iam.indexOf('constructor(',iam.indexOf('export class IamService')),iam.indexOf('async onModuleInit()',iam.indexOf('export class IamService')));assert(constructor.includes('TopologyCameraReferencesClient'));assert(!constructor.includes('@Optional'));
assert(iam.includes('await this.ensurePrincipalBindingNaturalIndex()'));assert(dockerfile.includes('pnpm --filter @veyviz/iam build'));assert(dockerfile.includes('/app/services/iam/dist ./dist'));
const compiledFile=path.join(root,'services/iam/dist/domain/iam.service.js'),compiled=fs.readFileSync(compiledFile,'utf8');assert(compiled.includes('topology_camera_references_client_1.TopologyCameraReferencesClient'));
const clientsFile=path.join(__dirname,'current-approved-clients.actual.json'),clients=read(clientsFile);assert(clients.completed);assert.equal(clients.adminTokenExchanges,1);assert.equal(clients.clientWrites,0);
const existing=clients.clients.filter(client=>client.beforeExists);assert.equal(existing.length,4);assert(existing.every(client=>client.currentExists&&client.sameUuid&&Object.values(client.equivalentToBefore).every(Boolean)));
assert.equal(clients.clients.find(client=>client.clientId==='hub-mobile-native-direct').currentExists,false);
const result={
 kind:'bounded-failed-native-IAM-hook-effects-qualification',capturedAt:new Date().toISOString(),failedHook:{jobUid,podUid:selected.podUid,podName:selected.podName,image:selected.image},
 imageOrigin:{build:reference(buildFile),buildId:build.id,status:build.status,sourceRevision:source,sourceFiles:files.map((file,index)=>({file,sha256:sha([entry,moduleSource,iam,dockerfile][index])})),compiledViaPinnedDockerfile:true},
 observation:{journal:reference(journalFile),creationReceiptsCaptured:journal.filter(row=>row.event==='tenant_client_created').length,collectorFailure:'native_log_capture_failed',captureCompleteness:false,zeroHookEffectsProven:false},
 bootstrapDependency:{applicationContextBeforeClientOwner:true,requiredTopologyProviderAbsentAtOrigin:true,localCompiledMetadataContainsRequiredTopology:true,localCompiledFile:reference(compiledFile),actualFailedImageFilesystemInspected:false,runtimeFailureCause:'not_proven_by_failed_log_capture',retainedLifecycleEffects:['C8 Mongo transaction-path guard','principal-binding constraint-hash backfill','principal-binding deduplication','legacy-index removal and unique-index creation']},
 currentClientState:{receipt:reference(clientsFile),comparedAt:clients.finishedAt,realm:clients.realm,fourExistingClientsSameUuidAndSecretExcludedRepresentationsMappersScopes:true,nativeCredentialClientAbsent:true,transientEffectsExcluded:false,secretEquivalence:'not_read_or_compared',currentPrincipalBindingState:'unknown_not_read',IAMAuditEffects:'unknown_no_complete_runtime_or_audit_receipt'},
 safeRedriveConditions:[
  'Use a fresh ROOT-qualified canonical continuation after the failed invocation and observer are terminal; never replay the consumed attempt.',
  'Build and attest the corrected bootstrap source, verify its actual compiled DI graph under an admitted local lease, and pin its new digest; cb847 remains the failed source870 image.',
  'Require Keycloak convergence and verified pool configuration, healthy dependencies and unchanged preservation custody.',
  'Qualify principal-binding lifecycle state/inverse custody and existing client/mapper/scope inverses; existing pre-hook owner comparisons already required changes to the four clients.',
  'Start the reviewed same-invocation observer through the canonical controller, capture exact creation UUID/invocation receipts and bounded failure evidence, then verify post-state without new users/grants or credential resets.'
 ],
 actions:{adminTokenExchanges:1,referencedPrivateSecretReads:2,clientGets:21,humanSignIns:0,clientMapperScopeUserBindingWrites:0,newJobs:0,builds:0,deployments:0},rawPayloadsOrSecretsPrinted:false,acceptanceAwarded:false
};
fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({path:output,sha256:sha(fs.readFileSync(output)),jobUid,imageDigest:digest,source,existingClientsEquivalent:4,nativeClientAbsent:true,bindings:'unknown',zeroHookEffectsProven:false,acceptanceAwarded:false}));
