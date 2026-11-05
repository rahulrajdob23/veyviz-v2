import {Injectable,type OnModuleDestroy} from '@nestjs/common';
import type {ClientProxy} from '@nestjs/microservices';
import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {MeasurementWorkClaimResolveSchema,MeasurementWorkReadinessAuthoritySchema} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {REDIS_MEASUREMENT_ROUTE_RESOLVE,RedisMeasurementRouteRequestV1Schema,RedisMeasurementRouteResultV1Schema} from '@veyviz/contracts/dist/redis-measurement-route-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {MeasurementAuthorityUnavailable,type MeasurementStreamAuthorityPorts} from './measurement-stream-authority';

@Injectable()
export class MeasurementStreamAuthorityRuntimeClient implements MeasurementStreamAuthorityPorts,OnModuleDestroy{
  private lifecycle?:ClientProxy;private did?:ClientProxy;
  private token(prefix:'REDIS_PUBLISHER_LIFECYCLE'|'DEVICE_IDENTITY'){
    const file=process.env[`${prefix}_INTERNAL_SERVICE_TOKEN_FILE`]?.trim(),value=(file?readFileSync(file,'utf8'):process.env[`${prefix}_INTERNAL_SERVICE_TOKEN`])?.trim();
    if(!value)throw new Error('measurement_owner_token_unavailable');return value;
  }
  async resolveIssuedRoute(source:Parameters<MeasurementStreamAuthorityPorts['resolveIssuedRoute']>[0]){
    try{
      const request=RedisMeasurementRouteRequestV1Schema.parse({...source,internalToken:this.token('REDIS_PUBLISHER_LIFECYCLE')});
      this.lifecycle??=createInternalTcpClient({hostEnvKeys:['REDIS_PUBLISHER_LIFECYCLE_SERVICE_HOST','REDIS_PUBLISHER_LIFECYCLE_HOST'],
        portEnvKeys:['REDIS_PUBLISHER_LIFECYCLE_SERVICE_PORT','REDIS_PUBLISHER_LIFECYCLE_PORT'],defaultHost:'redis-publisher-lifecycle-service',defaultPort:7013});
      return RedisMeasurementRouteResultV1Schema.parse(await firstValueFrom(this.lifecycle.send({cmd:REDIS_MEASUREMENT_ROUTE_RESOLVE},request).pipe(timeout(5000)))).data;
    }catch{throw new MeasurementAuthorityUnavailable('issued_broker_mapping_unavailable');}
  }
  async resolveCurrentWork(route:Parameters<MeasurementStreamAuthorityPorts['resolveCurrentWork']>[0],registryId:string,
    claim:Parameters<MeasurementStreamAuthorityPorts['resolveCurrentWork']>[2]){
    try{
      const request=MeasurementWorkClaimResolveSchema.parse({tenantId:route.tenantId,publisherId:route.publisherId,registryId,claim});
      this.did??=createInternalTcpClient({hostEnvKeys:['DEVICE_IDENTITY_SERVICE_HOST'],portEnvKeys:['DEVICE_IDENTITY_SERVICE_PORT'],defaultHost:'device-identity-service',defaultPort:7012});
      const reply=await firstValueFrom(this.did.send<{data:unknown}>({cmd:'device_identity.ai-work.resolve.v1'},
        {...request,internalToken:this.token('DEVICE_IDENTITY')}).pipe(timeout(5000)));
      return MeasurementWorkReadinessAuthoritySchema.partial({streamVariant:true}).parse(reply.data);
    }catch{throw new MeasurementAuthorityUnavailable('measurement_authority_unavailable');}
  }
  async onModuleDestroy(){await Promise.all([this.lifecycle?.close(),this.did?.close()]);}
}
