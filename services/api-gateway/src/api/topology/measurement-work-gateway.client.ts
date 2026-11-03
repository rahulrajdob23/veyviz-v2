import {ForbiddenException,Injectable,OnModuleDestroy,ServiceUnavailableException} from '@nestjs/common';
import {ClientProxy} from '@nestjs/microservices';
import {firstValueFrom,timeout} from 'rxjs';
import {z} from 'zod';
import {MeasurementWorkReadinessAuthoritySchema,MeasurementWorkClaimSchema,
 MeasurementWorkTopologyScopeSchema,CameraMeasurementWorkSnapshotRequestSchema,type MeasurementWorkClaim} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import type {RequestUser} from '../../auth/types';
import {createInternalTcpClient} from '../../common/internal-tcp-client';
import {requireOwnerInternalToken} from '../../common/owner-internal-token';
import {throwRpcHttpException} from '../../common/rpc-http-error';
const resolvedSchema=z.object({data:MeasurementWorkReadinessAuthoritySchema.omit({streamVariant:true})}).strict();
@Injectable()
export class MeasurementWorkGatewayClient implements OnModuleDestroy {
 private readonly identity:ClientProxy;
 constructor(){this.identity=createInternalTcpClient({hostEnvKeys:['DEVICE_IDENTITY_SERVICE_HOST','DEVICE_IDENTITY_HOST'],
  portEnvKeys:['DEVICE_IDENTITY_SERVICE_PORT','DEVICE_IDENTITY_PORT'],defaultHost:'device-identity-service',defaultPort:7012});}
 async authorize(tenantId:string,registryId:string,measurementBindingIds:string[]|undefined,user:RequestUser|undefined,claim?:MeasurementWorkClaim,frameSourceInstanceId?:string){
  if(user?.principalType!=='client'||user.authnMethod!=='service-client-mtls'||user.tenantId!==tenantId||!user.sub?.trim())
   throw new ForbiddenException('Measurement work requires its authenticated service client');
  const ids=measurementBindingIds===undefined?undefined:[...new Set(measurementBindingIds)].sort();
  const scope=ids===undefined?undefined:(ids.length?MeasurementWorkTopologyScopeSchema:CameraMeasurementWorkSnapshotRequestSchema).parse({tenantId,registryId,measurementBindingIds:ids});
  if(!claim){
   if(!scope)throw new ForbiddenException('Explicit legacy measurement bindings are required');
   const response=await this.send('device_identity.ai-work.authorize-legacy.v1',{...scope,publisherId:user.sub});
   if(!z.object({data:z.object({authorized:z.literal(true)}).strict()}).strict().safeParse(response).success)
    throw new ServiceUnavailableException('Legacy measurement authorization unavailable');
   return undefined;
  }
  const asserted=MeasurementWorkClaimSchema.parse(claim);
  if(frameSourceInstanceId!==undefined&&frameSourceInstanceId!==asserted.sourceInstanceId)throw new ForbiddenException('Measurement source instance differs from issued claim');
  const resolved=resolvedSchema.parse(await this.send('device_identity.ai-work.resolve.v1',{tenantId,registryId,publisherId:user.sub,claim:asserted})).data;
  const fence=resolved.fence;
  if(fence.tenantId!==tenantId||fence.registryId!==registryId||fence.publisherId!==user.sub||fence.assignmentId!==asserted.assignmentId||
   fence.workGeneration!==asserted.workGeneration||fence.installationRef!==asserted.installationRef||fence.sessionEpoch!==asserted.sessionEpoch||
   fence.sourceInstanceId!==asserted.sourceInstanceId||fence.state!=='active'||Date.parse(fence.expiresAt)<=Date.now()||
   scope?.measurementBindingIds.some(id=>!fence.measurementBindingIds.includes(id))) throw new ForbiddenException('Measurement claim is no longer current');
  return resolved;
 }
 private async send(cmd:string,payload:Record<string,unknown>){try{return await firstValueFrom(this.identity.send({cmd},{...payload,
  internalToken:requireOwnerInternalToken('Device Identity','DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN','DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE')}).pipe(timeout(5000)));}
  catch(error){throwRpcHttpException(error,{fallbackMessage:'Measurement assignment authority unavailable'});}}
 async onModuleDestroy(){await this.identity.close();}
}
