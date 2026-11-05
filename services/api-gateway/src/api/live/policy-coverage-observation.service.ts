import {Injectable,type OnModuleDestroy} from '@nestjs/common';
import type {ClientProxy} from '@nestjs/microservices';
import {firstValueFrom,timeout} from 'rxjs';
import {z} from 'zod';
import {createHash} from 'node:crypto';
import {PolicyCoverageObservationRequestSchema,PolicyCoverageObservationSchema,type PolicyCoverageObservation} from '@veyviz/contracts/dist/policy-coverage-observation-v1';
import {createInternalTcpClient} from '../../common/internal-tcp-client';
import {withInternalToken} from '../../common/internal-payload';
import {listAuthoritativeStreamPolicies} from '../../common/runtime-config-stream-policy';
import {LiveControlClient} from './live-control.client';
const key=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/);
const currentPolicy=z.object({tenantId:key,cameraRecordId:key,cameraId:key,agentId:key,sdEnabled:z.boolean(),sdCloudEnabled:z.boolean().optional(),sdMode:z.enum(['always','on_demand']),version:z.number().int().positive().safe(),publication:z.object({status:z.enum(['pending','published'])}).passthrough()}).passthrough();
const cameraSchema=z.object({id:key,tenantId:key,cameraId:key,agentId:key,siteId:key,permitted:z.boolean(),siteArchived:z.boolean().optional()}).passthrough();
/** Read-only projection of one exact owner-resolved, continuously published SD path. No lease acquisition. */
@Injectable()
export class PolicyCoverageObservationService implements OnModuleDestroy{
  private readonly topology:ClientProxy=createInternalTcpClient({hostEnvKeys:['TOPOLOGY_SERVICE_HOST','TOPOLOGY_HOST'],portEnvKeys:['TOPOLOGY_SERVICE_PORT','TOPOLOGY_PORT']});
  constructor(private readonly live:LiveControlClient){}
  async observe(raw:unknown):Promise<PolicyCoverageObservation>{
    const input=PolicyCoverageObservationRequestSchema.parse(raw);
    const unknown=(reason:NonNullable<PolicyCoverageObservation['reason']>)=>PolicyCoverageObservationSchema.parse({version:1,tenantId:input.tenantId,registryId:input.registryId,state:'unknown',reason});
    try{
      const reply:unknown=await firstValueFrom(this.topology.send({cmd:'cameras.list'},withInternalToken({tenantId:input.tenantId,query:{cameraRef:input.registryId,limit:2}})).pipe(timeout(3000)));
      const body=reply&&typeof reply==='object'?Reflect.get(reply,'data')??reply:reply;
      const items=Array.isArray(body)?body:body&&typeof body==='object'?Reflect.get(body,'items'):undefined;
      if(!Array.isArray(items))return unknown('current_scope_unavailable');
      const exact=items.filter(item=>item&&typeof item==='object'&&Reflect.get(item,'id')===input.registryId);
      const camera=exact.length===1?cameraSchema.safeParse(exact[0]):null;
      if(!camera?.success||camera.data.tenantId!==input.tenantId||!camera.data.permitted||camera.data.siteArchived===true)return unknown('current_scope_unavailable');
      const policies=await listAuthoritativeStreamPolicies(input.tenantId);
      const matches=policies.filter(row=>row.tenantId===input.tenantId&&row.cameraRecordId===input.registryId);
      const policy=matches.length===1?currentPolicy.safeParse(matches[0]):null;
      if(!policy?.success||policy.data.cameraId!==camera.data.cameraId||policy.data.agentId!==camera.data.agentId)return unknown('current_scope_unavailable');
      const p=policy.data;
      if(p.publication.status!=='published')return unknown('revision_changed');
      if(!p.sdEnabled||p.sdCloudEnabled===false||p.sdMode!=='always')return unknown('stream_not_continuously_published');
      const scope={tenantId:input.tenantId,registryId:input.registryId,siteId:camera.data.siteId,agentId:p.agentId,cameraId:p.cameraId,
        streamPolicyVersion:p.version,streamPolicyHash:createHash('sha256').update(JSON.stringify([input.tenantId,input.registryId,p.agentId,p.cameraId,p.version,p.sdEnabled,p.sdCloudEnabled??true,p.sdMode,p.publication.status])).digest('hex'),variant:'sd' as const,expectedPublishing:'continuous' as const};
      if(p.version!==input.expectedStreamPolicyVersion)return PolicyCoverageObservationSchema.parse({version:1,tenantId:input.tenantId,registryId:input.registryId,state:'unknown',reason:'revision_changed',scope});
      const path=`tenants/${input.tenantId}/agents/${p.agentId}/${p.cameraId}/sd`,readiness=await this.live.readiness([path]);
      if(readiness.controlUnavailable)return unknown('control_unavailable');
      if(readiness.readyPaths.some(value=>value!==path)||new Set(readiness.readyPaths).size!==readiness.readyPaths.length)return unknown('control_unavailable');
      // Re-read authoritative configuration after observation; a change holds this sample.
      const after=await listAuthoritativeStreamPolicies(input.tenantId),again=after.filter(row=>row.tenantId===input.tenantId&&row.cameraRecordId===input.registryId);
      if(again.length!==1||JSON.stringify(again[0])!==JSON.stringify(matches[0]))return unknown('revision_changed');
      return PolicyCoverageObservationSchema.parse({version:1,tenantId:input.tenantId,registryId:input.registryId,scope,state:readiness.readyPaths.includes(path)?'ready':'not_ready'});
    }catch{return unknown('control_unavailable');}
  }
  onModuleDestroy(){this.topology.close();}
}
