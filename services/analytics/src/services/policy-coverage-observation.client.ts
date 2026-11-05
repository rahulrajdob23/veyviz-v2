import {readFileSync} from 'node:fs';
import {PolicyCoverageObservationRequestSchema,PolicyCoverageObservationSchema,POLICY_COVERAGE_OBSERVE_PATH} from '@veyviz/contracts/dist/policy-coverage-observation-v1';
import type {PolicyCoverageObservationPort} from './policy-coverage-observer';
/** One narrow read-only Gateway endpoint; no Signaling credential is held by Analytics. */
export class PolicyCoverageObservationClient implements PolicyCoverageObservationPort{
  async observe(raw:Parameters<PolicyCoverageObservationPort['observe']>[0]){
    const input=PolicyCoverageObservationRequestSchema.parse(raw),base=process.env.POLICY_COVERAGE_GATEWAY_URL?.trim()||'http://api-gateway-core:3001';
    if(base!=='http://api-gateway-core:3001')throw new Error('policy_coverage_gateway_not_allowlisted');
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),token=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();
    if(!token)throw new Error('policy_coverage_token_unavailable');
    const response=await fetch(base+POLICY_COVERAGE_OBSERVE_PATH,{method:'POST',redirect:'error',headers:{'content-type':'application/json','x-internal-token':token},body:JSON.stringify(input),signal:AbortSignal.timeout(5000)});
    if(!response.ok)throw new Error('policy_coverage_owner_unavailable');
    const size=Number(response.headers.get('content-length')??0);if(size>32768)throw new Error('policy_coverage_body_limit');
    const reader=response.body?.getReader();if(!reader)throw new Error('policy_coverage_body_missing');const parts:Uint8Array[]=[];let length=0;
    try{while(true){const item=await reader.read();if(item.done)break;length+=item.value.length;if(length>32768)throw new Error('policy_coverage_body_limit');parts.push(item.value);}}finally{await reader.cancel();}
    const parsed=PolicyCoverageObservationSchema.parse(JSON.parse(Buffer.concat(parts).toString('utf8')));
    if(parsed.tenantId!==input.tenantId||parsed.registryId!==input.registryId)throw new Error('policy_coverage_scope_mismatch');return parsed;
  }
}
