import fs from'node:fs';import path from'node:path';import crypto from'node:crypto';import assert from'node:assert/strict';import {fileURLToPath}from'node:url';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const inspectedHistoricalProofs=new Map([["C:\\secure\\auth-hook-observation01-832337ec7928495fbbcb4cd98ee70a60\\reports-previous-log.stdout", "bc6993c5252eb6b93b4ab3f7e78bbf955b2feaed4cb95762e1c3e3df568a6651"], ["C:\\secure\\auth-hook-observation01-832337ec7928495fbbcb4cd98ee70a60\\reports-pod-before.stdout", "42aa7eb38167c27e571343f1d65470cff079892c0fa3341e64acf3db1d366372"], ["C:\\secure\\auth-hook-observation01-832337ec7928495fbbcb4cd98ee70a60\\reports-pod-after.stdout", "42aa7eb38167c27e571343f1d65470cff079892c0fa3341e64acf3db1d366372"], ["E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/STOPPED-HANDOVER-20261008/FINAL-TEAM-TRANSFER/TEAM-HANDOVER-DOCUMENTS/handover-20261008/AUTHORIZATION-ACCOUNTING.md", "1f1033d48cb6a85b54a2c31b7d471db2c29236ff59d37422a1b10e4ab63a2551"], ["E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/full38-admission-after-history-fix-20261007-native-private-secret-read01.ps1", "7ba41cae3123c35054999e4eb3e6ac8d192929e8e50c95a976f11738b2de48bb"]]);
export function assertNoncredentialProof(bytes,name,originalPath=''){
 const inspected=inspectedHistoricalProofs.get(originalPath)===hash(bytes);
 assert((inspected||/\.(json|js|mjs|cjs|yaml|hcl|pem)$/.test(name))&&!/credential|\.private\.|\.value$|\.token$|terraform-sa/i.test(name),'Explicit noncredential proof extension/name required');
 const text=bytes.toString('utf8');assert(!/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text),'Private key payload refused');
 if(name.endsWith('.json')){
  const scan=value=>{if(value&&typeof value==='object')for(const[key,child]of Object.entries(value)){assert(!['private_key','private_key_id','access_token','refresh_token','client_secret','runtimeSecretValueOverrides'].includes(key),'Credential payload/config refused');if(key==='type')assert(child!=='service_account','Service-account key document refused');scan(child);}};scan(JSON.parse(text));
 }
}
export function packageProofs(input,output){
 assert(input.rootReviewed===true&&/^[a-f0-9]{40}$/.test(input.executorCommit)&&Array.isArray(input.reviewedProofFiles)&&input.reviewedProofFiles.length<=512,'Explicit reviewed proof allowlist required');
 assert(!fs.existsSync(output),'Immutable input package directory already consumed');fs.mkdirSync(output,{recursive:false,mode:0o700});
 const records=[],assets=[],originals=new Set();
 for(const[rowNumber,row]of input.reviewedProofFiles.entries()){
  assert(typeof row.originalPath==='string'&&path.isAbsolute(row.originalPath)&&/^[a-f0-9]{64}$/.test(row.sha256)&&!originals.has(row.originalPath),'Unique original proof pin required');originals.add(row.originalPath);
  const stat=fs.lstatSync(row.originalPath);assert(stat.isFile()&&!stat.isSymbolicLink(),'Original proof link refused');const bytes=fs.readFileSync(row.originalPath);assert(hash(bytes)===row.sha256,'Original proof bytes changed');assertNoncredentialProof(bytes,path.basename(row.originalPath),row.originalPath);
  const name=String(rowNumber).padStart(3,'0')+path.extname(row.originalPath);const stagedPath=path.join(output,name),cloudPath='/run/veyviz-private/inputs/'+name;
  fs.writeFileSync(stagedPath,bytes,{flag:'wx',mode:0o600});
  assert(/^gs:\/\/veyviz-staging-release-evidence\/release-evidence\/stg133-20261010-r01\/cloud-inputs\/[a-f0-9-]{36}$/.test(input.prefix),'Exact private Cloud input prefix required');
  assets.push({localPath:stagedPath,path:cloudPath,sha256:row.sha256,uri:input.prefix+'/'+name});records.push({originalPath:row.originalPath,originalSHA256:row.sha256,cloudPath});
 }
 const map={kind:'byte-identical-historical-proof-transport-v1',rootReviewed:true,executorCommit:input.executorCommit,records};const mapPath=path.join(output,'transport-map.actual.json');fs.writeFileSync(mapPath,JSON.stringify(map,null,2)+'\n',{flag:'wx',mode:0o600});
 const mapPin={path:'/run/veyviz-private/inputs/transport-map.actual.json',sha256:hash(fs.readFileSync(mapPath))};assets.push({localPath:mapPath,...mapPin,uri:input.prefix+'/transport-map.actual.json'});
 const result={kind:'reviewed-cloud-input-package-v1',executorCommit:input.executorCommit,assets,historicalTransport:mapPin,automaticDiscovery:false,credentialFilesTransferred:0};fs.writeFileSync(path.join(output,'package.actual.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});return result;
}
if(path.resolve(process.argv[1]??'')===fileURLToPath(import.meta.url)){try{assert(process.argv.length===4,'Explicit allowlist and output required');console.log(JSON.stringify(packageProofs(JSON.parse(fs.readFileSync(process.argv[2],'utf8')),process.argv[3])));}catch{console.error('CLOUD_INPUT_PACKAGE_REFUSED');process.exitCode=1;}}
