import {Injectable,type OnModuleDestroy} from '@nestjs/common';
import {ClientProxy,ClientProxyFactory,Transport} from '@nestjs/microservices';
import {firstValueFrom,timeout} from 'rxjs';
import {GENERIC_CAMERA_AUTHORITY_COMMANDS,GenericCameraAuthorityBlockV1Schema,GenericCameraAuthorityConfirmV1Schema,
  GenericCameraAuthorityAckV1Schema,GenericCameraAuthorityPurgeStateRequestV1Schema,GenericCameraAuthorityPurgeStateV1Schema,
  type GenericCameraAuthorityBlockV1,type GenericCameraAuthorityConfirmV1} from '@veyviz/contracts/dist/generic-camera-authority-v1';
import {getInternalServiceToken} from '../domains/internal-auth';
import {resolvePolicyAuditTlsOptions} from './policy-audit.service';
import type {GenericCameraAuthorityTransport} from './generic-camera-scope-command.service';

@Injectable()
export class GenericCameraAuthorityClient implements GenericCameraAuthorityTransport,OnModuleDestroy {
  private client?:ClientProxy;
  private getClient(){
    const host=process.env.ALERTS_SERVICE_HOST?.trim()||process.env.ALERTS_HOST?.trim()||'alerts-service';
    const port=Number(process.env.ALERTS_SERVICE_PORT||process.env.ALERTS_PORT||7001);
    if(!Number.isSafeInteger(port)||port<1||port>65535)throw new Error('generic_camera_authority_unavailable');
    const alertsTls = process.env.ALERTS_SERVICE_TLS_ENABLED ?? process.env.ALERTS_TLS_ENABLED ?? process.env.INTERNAL_SERVICE_TLS_ENABLED;
    this.client??=ClientProxyFactory.create({transport:Transport.TCP,options:{
      host, port, tlsOptions: resolvePolicyAuditTlsOptions({ ...process.env, INTERNAL_SERVICE_TLS_ENABLED: alertsTls }, host),
    }});
    return this.client;
  }
  private async send(command:string,input:GenericCameraAuthorityBlockV1|GenericCameraAuthorityConfirmV1){
    const raw=await firstValueFrom(this.getClient().send<unknown>({cmd:command},{...input,internalToken:getInternalServiceToken('camera authority transport')}).pipe(timeout(5000)));
    const ack=GenericCameraAuthorityAckV1Schema.parse(raw);
    if(ack.tenantId!==input.tenantId||ack.commandId!==input.commandId||ack.requestHash!==input.requestHash||ack.cohortDigest!==input.cohortDigest||
      ack.members.length!==input.members.length||ack.members.some((m,i)=>m.registryId!==input.members[i].registryId||m.requestedGeneration!==input.members[i].generation))
      throw new Error('generic_camera_authority_ack_mismatch');
    return ack;
  }
  block(input:GenericCameraAuthorityBlockV1){return this.send(GENERIC_CAMERA_AUTHORITY_COMMANDS.block,GenericCameraAuthorityBlockV1Schema.parse(input));}
  confirm(input:GenericCameraAuthorityConfirmV1){return this.send(GENERIC_CAMERA_AUTHORITY_COMMANDS.confirm,GenericCameraAuthorityConfirmV1Schema.parse(input));}
  async purgeState(tenantId:string){
    const input=GenericCameraAuthorityPurgeStateRequestV1Schema.parse({version:1,tenantId});
    const result=GenericCameraAuthorityPurgeStateV1Schema.parse(await firstValueFrom(this.getClient().send<unknown>(
      {cmd:GENERIC_CAMERA_AUTHORITY_COMMANDS.purgeState},{...input,internalToken:getInternalServiceToken('camera authority purge read')}).pipe(timeout(5000))));
    if(result.tenantId!==tenantId)throw new Error('generic_camera_authority_purge_scope_mismatch');return result;
  }
  onModuleDestroy(){this.client?.close();}
}
