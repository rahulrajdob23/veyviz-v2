'use strict';
// Exact candidate bytes under the existing physical module key; no lifecycle or owner creation.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),Module=require('node:module');
const root=path.resolve(__dirname,'../../../..'),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function checked(ref){const bytes=fs.readFileSync(ref.path);assert.equal(sha(bytes),ref.sha256,'Policy Audit custody:'+ref.path);return JSON.parse(bytes);}
function regular(ref){assert(fs.lstatSync(ref.path).isFile()&&!fs.lstatSync(ref.path).isSymbolicLink());const bytes=fs.readFileSync(ref.path);assert.equal(sha(bytes),ref.sha256,'Policy Audit executable custody');return bytes;}
function admit(){
 const p=require('./C06-C07-C05-image05-bootstrap.cjs').packet(),binding=p.policyAudit;
 assert.equal(binding.imageDigest,'ce6750a050e583b424d911a4870a5254e48b09bf1014df6494baed6dc4276dfd');assert.equal(binding.nativeOriginBuildId,'5b33a6d3-3abb-487d-8d57-d1784a259e9e');
 assert.equal(binding.physical.path,path.join(root,'services/policy-audit/dist/policy-audit-runtime.service.js'));assert.equal(binding.physical.sha256,'4d8000548070be2e08dc0423ae81004cb3cef1201e457ed9eaf548bbc05c2d93');
 assert.equal(binding.selected.path,'C:/secure/acceptance-policy-audit-ce675-compiled-20261007/policy-audit-runtime.service.js');assert.equal(binding.selected.sha256,'1111d3dd5ab2070c5525d982e3e75b8465be58da595ff688c805e6b2526c8d63');regular(binding.physical);regular(binding.selected);
 const inventory=checked(binding.inventory),request=checked(binding.inventoryRequest),source=checked(binding.nativeSource),comparison=checked(binding.comparison);
 assert(inventory.network==='none'&&inventory.readOnly===true);assert.equal(inventory.result.candidateDigest,binding.imageDigest);assert.equal(inventory.result.originBuildId,binding.nativeOriginBuildId);assert.equal(inventory.requestSHA256,binding.inventoryRequest.sha256);assert.equal(inventory.result.inventorySha256,request.inventorySha256);
 assert.equal(request.candidateDigest,binding.imageDigest);assert.equal(request.originBuildId,binding.nativeOriginBuildId);assert.equal(inventory.result.runtimeJavaScript.expected,39);assert.equal(inventory.result.runtimeJavaScript.matched,38);assert.deepEqual(inventory.result.runtimeJavaScript.missing,[]);assert.deepEqual(inventory.result.runtimeJavaScript.wrongHash,['/app/dist/policy-audit-runtime.service.js']);
 const runtime=request.files.filter(x=>x.kind==='runtime-js');assert.equal(runtime.length,39);const seen=new Set(),physicalDependencies=[];
 for(const row of runtime){assert(row.relative&&!path.isAbsolute(row.relative)&&!row.relative.split('/').some(x=>!x||x==='..'||x.includes('\\')));const prefix=row.root==='/app/dist'?'services/policy-audit/dist':row.root==='/app/node_modules/@veyviz/contracts/dist'?'libs/contracts/dist':null;assert(prefix);const file=path.join(root,prefix,row.relative);assert(!seen.has(file));seen.add(file);regular({path:file,sha256:row.sha256});physicalDependencies.push({path:path.relative(root,file).replaceAll('\\','/'),sha256:row.sha256});}
 assert.equal(source.id,binding.nativeOriginBuildId);assert.equal(source.status,'SUCCESS');assert.equal(source.source.connectedRepository.revision,'d16ff265daa5317733ec487808b2bea3f306296e');assert.deepEqual(Object.keys(source.sourceProvenance||{}),[]);
 assert.equal(comparison.candidateImageDigest,binding.imageDigest);assert.equal(comparison.custody.local.sha256,binding.physical.sha256);assert.equal(comparison.custody.candidate.sha256,binding.selected.sha256);assert.equal(comparison.proofLimits.candidateRuntimeAccepted,false);
 assert.equal(binding.source.path,path.join(root,'services/policy-audit/src/policy-audit-runtime.service.ts'));assert.equal(binding.source.sha256,'c88aaa9e23b2c5f374060e5a460dfe3548f013138b99948ebbd1d485890329ae');regular(binding.source);physicalDependencies.push({path:path.relative(root,binding.source.path).replaceAll('\\','/'),sha256:binding.source.sha256});
 return {...binding,physicalDependencies,physicalFilename:path.resolve(binding.physical.path),imageFilename:path.resolve(binding.selected.path),executedSHA256:binding.selected.sha256,physicalSHA256:binding.physical.sha256,packetSHA256:process.env.C06_C07_C05_IMAGE05_PACKET_SHA,dependencyResolutionUsesOriginalDirname:true,componentOnly:true,runtimeAdmitted:false,primaryWrites:0};
}
function bind(){
 const binding=admit(),physicalFilename=binding.physicalFilename;assert(!require.cache[physicalFilename],'Policy Audit candidate must bind before native owner imports');
 require('reflect-metadata');const compiled=new Module(physicalFilename,module);compiled.filename=physicalFilename;compiled.paths=Module._nodeModulePaths(path.dirname(physicalFilename));require.cache[physicalFilename]=compiled;
 try{compiled._compile(regular(binding.selected).toString('utf8'),physicalFilename);compiled.loaded=true;}catch(error){delete require.cache[physicalFilename];throw error;}
 return {exports:compiled.exports,binding};
}
function assertOwner(bound,owner){assert.equal(require.cache[bound.binding.physicalFilename]?.exports,bound.exports,'selected Policy Audit cache required');assert.equal(owner?.constructor,bound.exports.PolicyAuditRuntimeService,'actual graph Policy Audit owner must use candidate class');return {...bound.binding,executedFromModuleCache:true,actualOwnerConstructorMatched:true};}
module.exports={admit,bind,assertOwner};
