import {readFileSync,writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

// Read-only: provenance is explicit operator-reviewed evidence, never inferred from
// missing sdMode, a version number, or the snapshot-migration actor alone.
export function classifySdPolicyMigration(input, now=Date.now()) {
  if (!Array.isArray(input.policies)||!Array.isArray(input.provenance)||!Array.isArray(input.connectors)) throw new Error('policies, provenance and connectors arrays required');
  const rows=input.policies.map(policy=>{
    const identity={tenantId:policy.tenantId,cameraId:policy.cameraRecordId,agentId:policy.agentId,version:policy.version};
    if(![identity.tenantId,identity.cameraId,identity.agentId].every(value=>typeof value==='string'&&value.trim())||!Number.isSafeInteger(identity.version)||identity.version<1) throw new Error('canonical policy identity required');
    if(policy.sdMode==='on_demand')return {...identity,decision:'already_on_demand'};
    const proofs=input.provenance.filter(item=>item.tenantId===policy.tenantId&&item.cameraId===policy.cameraRecordId&&item.version===policy.version);
    const proof=proofs.find(item=>item.origin==='administrator') ?? (proofs.length===1?proofs[0]:undefined);
    if(proof?.origin==='administrator')return {...identity,decision:'preserve_explicit_always'};
    if(policy.sdMode!=='always'||proof?.origin!=='system-default'||!/^sha256:[a-f0-9]{64}$/.test(proof.sourceDigest??'')||!proof.reviewedBy?.trim())return {...identity,decision:'review_ambiguous_provenance'};
    const connectors=input.connectors.filter(item=>item.tenantId===policy.tenantId&&item.agentId===policy.agentId);
    const connector=connectors.length===1?connectors[0]:undefined;
    const compatible=connector&&connector.connectorCapabilities?.sdPolicy===1&&connector.connectorCapabilities?.sdCloudPolicy===1&&/^sha256:[a-f0-9]{64}$/.test(connector.verifiedBundleDigest??'')&&Number.isFinite(connector.reportedAt)&&now>=connector.reportedAt&&now-connector.reportedAt<=120000&&connector.appliedPolicyVersions?.[policy.cameraRecordId]>=policy.version;
    if(!compatible)return {...identity,decision:'blocked_connector_compatibility'};
    if(typeof policy.aiHdEnabled!=='boolean')return {...identity,decision:'review_invalid_policy'};
    return {...identity,decision:'propose_on_demand',evidence:{sourceDigest:proof.sourceDigest,reviewedBy:proof.reviewedBy,bundleDigest:connector.verifiedBundleDigest},
      ownerRequest:{method:'POST',path:'/runtime-config/camera-stream-policies',body:{tenantId:policy.tenantId,cameraId:policy.cameraRecordId,expectedVersion:policy.version,aiHdEnabled:policy.aiHdEnabled,sdMode:'on_demand',actorId:'sd-policy-system-default-migration'}}};
  });
  return {schemaVersion:1,dryRun:true,generatedAt:new Date(now).toISOString(),rows};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2);const inputPath=args[args.indexOf('--input')+1];const out=args[args.indexOf('--out')+1];
 if(!args.includes('--input')||!args.includes('--out')||args.includes('--apply'))throw new Error('Use --input <reviewed-evidence.json> --out <review-report.json>; this tool never applies changes');
 const result=classifySdPolicyMigration(JSON.parse(readFileSync(inputPath,'utf8')));writeFileSync(out,JSON.stringify(result,null,2)+'\n');
}
