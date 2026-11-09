import {BadRequestException,Controller,ServiceUnavailableException,type OnModuleDestroy} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import {MessagePattern,Payload,type ClientProxy} from '@nestjs/microservices';
import type {Connection,ClientSession} from 'mongoose';
import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {z} from 'zod';
import {GENERIC_CAMERA_AUTHORITY_COMMANDS,GenericCameraAuthorityBlockV1Schema,GenericCameraAuthorityConfirmV1Schema,
  GenericCameraAuthorityReadResultV1Schema,GenericCameraAuthorityPurgeStateRequestV1Schema,GenericCameraAuthorityPurgeStateV1Schema,
  type GenericCameraAuthorityBlockV1,type GenericCameraAuthorityConfirmV1} from '@veyviz/contracts/dist/generic-camera-authority-v1';
import {AlertTriageGenerationEntity} from '../models/alert-triage.model';
import {requireInternalServiceToken} from '../domains/internal-auth';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {policyHash} from './response-policy.contract';
import {GenericCameraScopeProjection} from './response-policy-v2-generic-camera-authority';

@Controller()
export class GenericCameraAuthorityController implements OnModuleDestroy {
  private client?:ClientProxy;
  constructor(@InjectConnection() private readonly connection:Connection,private readonly projection:GenericCameraScopeProjection){}
  private authorized(raw:unknown){
    const carrier=z.object({internalToken:z.string()}).passthrough().safeParse(raw);
    if(!carrier.success)throw new BadRequestException('Invalid camera authority carrier');
    requireInternalServiceToken(carrier.data,'alerts camera authority');
    const {internalToken:_token,...body}=carrier.data;return body;
  }
  private async verifyOwner(input:GenericCameraAuthorityBlockV1|GenericCameraAuthorityConfirmV1,phase:'block'|'confirmation'){
    const tokenFile=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken=tokenFile?readFileSync(tokenFile,'utf8').trim():process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if(!internalToken)throw new ServiceUnavailableException('Camera authority unavailable');
    this.client??=createInternalTcpClient({hostEnvKeys:['TOPOLOGY_SERVICE_HOST','TOPOLOGY_HOST'],portEnvKeys:['TOPOLOGY_SERVICE_PORT','TOPOLOGY_PORT'],defaultHost:'topology-service'});
    const raw=await firstValueFrom(this.client.send<unknown>({cmd:GENERIC_CAMERA_AUTHORITY_COMMANDS.read},
      {version:1,tenantId:input.tenantId,commandId:input.commandId,internalToken}).pipe(timeout(5000)));
    const owner=GenericCameraAuthorityReadResultV1Schema.parse(raw);
    if(policyHash(owner[phase])!==policyHash(input))throw new ServiceUnavailableException('Camera authority owner record differs');
  }
  private async committed<T>(work:(session:ClientSession)=>Promise<T>){
    const session=await this.connection.startSession();
    try{return await session.withTransaction(()=>work(session),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});}
    finally{await session.endSession();}
  }
  @MessagePattern({cmd:GENERIC_CAMERA_AUTHORITY_COMMANDS.block})
  async block(@Payload() raw:unknown){
    const parsed=GenericCameraAuthorityBlockV1Schema.safeParse(this.authorized(raw));
    if(!parsed.success)throw new BadRequestException('Invalid camera authority block');
    await this.verifyOwner(parsed.data,'block');
    return this.committed(session=>this.projection.blockInSession(session,parsed.data));
  }
  @MessagePattern({cmd:GENERIC_CAMERA_AUTHORITY_COMMANDS.confirm})
  async confirm(@Payload() raw:unknown){
    const parsed=GenericCameraAuthorityConfirmV1Schema.safeParse(this.authorized(raw));
    if(!parsed.success)throw new BadRequestException('Invalid camera authority confirmation');
    await this.verifyOwner(parsed.data,'confirmation');
    return this.committed(session=>this.projection.confirmInSession(session,parsed.data));
  }
  @MessagePattern({cmd:GENERIC_CAMERA_AUTHORITY_COMMANDS.purgeState})
  async purgeState(@Payload() raw:unknown){
    const parsed=GenericCameraAuthorityPurgeStateRequestV1Schema.safeParse(this.authorized(raw));
    if(!parsed.success)throw new BadRequestException('Invalid camera authority purge request');
    const row=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name)
      .findOne({tenantId:parsed.data.tenantId}).readConcern('majority').lean().exec();
    return GenericCameraAuthorityPurgeStateV1Schema.parse({version:1,tenantId:parsed.data.tenantId,generation:row?.generation??0,
      purgedAt:row?.purgedAt?.getTime()??null});
  }
  onModuleDestroy(){this.client?.close();}
}
