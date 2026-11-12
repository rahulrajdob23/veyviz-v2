import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {z} from 'zod';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {readStaffOwner} from './response-policy-follow-up-authorizer';
import {GENERIC_OBSERVATION_GRANT_COMMANDS,GenericObservationPublicCaResultSchema} from '@veyviz/contracts/dist/generic-observation-grant-v1';

const permissions=z.object({data:z.array(z.string())}).passthrough();
const client=z.object({data:z.object({tenantId:z.string(),clientId:z.string(),adminStatus:z.literal('active')}).passthrough()}).passthrough();
async function deviceRead(command:string,tenantId:string,body:Record<string,unknown>){
  if(process.env.DEVICE_IDENTITY_SERVICE_TLS_ENABLED?.trim().toLowerCase()!=='true')throw new Error('generic_producer_time_unavailable');
  const path=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE?.trim();let internalToken='';try{internalToken=path?readFileSync(path,'utf8').trim():(process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN?.trim()??'');}catch{/* fail closed */}
  if(!internalToken)throw new Error('generic_producer_time_unavailable');
  const transport=createInternalTcpClient({hostEnvKeys:['DEVICE_IDENTITY_SERVICE_HOST','DEVICE_IDENTITY_HOST'],portEnvKeys:['DEVICE_IDENTITY_SERVICE_PORT','DEVICE_IDENTITY_PORT'],tlsEnabledEnvKeys:['DEVICE_IDENTITY_SERVICE_TLS_ENABLED'],defaultHost:'device-identity-service',defaultPort:7012});
  try{return await firstValueFrom(transport.send({cmd:command},{tenantId,...body,internalToken}).pipe(timeout(5000)));}finally{await transport.close();}
}
async function identity(tenantId:string,clientId:string){return deviceRead('service-client.registry.get',tenantId,{clientId});}
/** Uses current IAM and Device Identity owner responses; a request cannot supply authority. */
export class GenericProducerTimeAccess {
  constructor(private readonly resolve=readStaffOwner,private readonly readClient=identity){}
  async publicCa(tenantId:string){
    try{const result=GenericObservationPublicCaResultSchema.parse(await deviceRead(GENERIC_OBSERVATION_GRANT_COMMANDS.readPublicCa,tenantId,{version:1}));return result.tenantId===tenantId?result:null;}catch{return null;}
  }
  /** Owner metadata is an observed certificate state; the local grant fence orders revocation. */
  async currentCertificate(tenantId:string,clientId:string){
    try{const value=z.object({data:z.object({tenantId:z.string(),clientId:z.string(),adminStatus:z.literal('active'),certificateSummary:z.object({status:z.literal('active'),fingerprint:z.string().regex(/^[a-f0-9]{64}$/),publicKeyFingerprint:z.string().regex(/^[a-f0-9]{64}$/),serial:z.string().min(1),validFrom:z.string(),validTo:z.string()}).passthrough()}).passthrough()}).passthrough().parse(await this.readClient(tenantId,clientId));
      return value.data.tenantId===tenantId&&value.data.clientId===clientId?value.data.certificateSummary:null;
    }catch{return null;}
  }
  /** Current machine authority only; this RPC result is a snapshot, not a revocation lease. */
  async currentMachine(tenantId:string,registryId:string,clientId:string){
    try{
      const machine=permissions.safeParse(await this.resolve('iam','iam.permissions.resolve',tenantId,{principalType:'client',principalId:clientId,context:{cameraId:registryId}}));
      const found=client.safeParse(await this.readClient(tenantId,clientId));
      return machine.success&&machine.data.data.includes('alerts.ingest.write')&&found.success&&found.data.data.tenantId===tenantId&&found.data.data.clientId===clientId;
    }catch{return false;}
  }
  async current(tenantId:string,registryId:string,actorId:string,clientId:string){
    try{
      const actor=permissions.safeParse(await this.resolve('iam','iam.permissions.resolve',tenantId,{principalType:'user',principalId:actorId,context:{cameraId:registryId}}));
      const machine=permissions.safeParse(await this.resolve('iam','iam.permissions.resolve',tenantId,{principalType:'client',principalId:clientId,context:{cameraId:registryId}}));
      const found=client.safeParse(await this.readClient(tenantId,clientId));
      return actor.success&&actor.data.data.includes('alerts.response_policies.configure')&&machine.success&&machine.data.data.includes('alerts.ingest.write')&&
        found.success&&found.data.data.tenantId===tenantId&&found.data.data.clientId===clientId;
    }catch{return false;}
  }
}
