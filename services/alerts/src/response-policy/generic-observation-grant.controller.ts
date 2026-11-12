import {BadRequestException,Controller,ServiceUnavailableException,type OnModuleDestroy} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import {MessagePattern,Payload,type ClientProxy} from '@nestjs/microservices';
import type {ClientSession,Connection} from 'mongoose';
import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {z} from 'zod';
import {GENERIC_OBSERVATION_GRANT_COMMANDS,GenericObservationGrantBlockSchema,GenericObservationGrantConfirmSchema,GenericObservationGrantReadResultSchema} from '@veyviz/contracts/dist/generic-observation-grant-v1';
import {requireInternalServiceToken} from '../domains/internal-auth';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {policyHash} from './response-policy.contract';
import {GenericObservationGrantProjection} from './response-policy-v2-generic-grant-projection';
@Controller()
export class GenericObservationGrantController implements OnModuleDestroy {
 private iam?:ClientProxy;private device?:ClientProxy;
 constructor(@InjectConnection() private readonly connection:Connection,private readonly projection:GenericObservationGrantProjection){}
 @MessagePattern({cmd:GENERIC_OBSERVATION_GRANT_COMMANDS.block})
 async block(@Payload() raw:unknown){return this.handle(raw,'block');}
 @MessagePattern({cmd:GENERIC_OBSERVATION_GRANT_COMMANDS.confirm})
 async confirm(@Payload() raw:unknown){return this.handle(raw,'confirm');}
 private async handle(raw:unknown,phase:'block'|'confirm'){
  const carrier=z.object({internalToken:z.string()}).passthrough().safeParse(raw);if(!carrier.success)throw new BadRequestException('Invalid grant carrier');requireInternalServiceToken(carrier.data,'alerts observation grant');
  const {internalToken:_token,...body}=carrier.data;const input=phase==='block'?GenericObservationGrantBlockSchema.parse(body):GenericObservationGrantConfirmSchema.parse(body),iam=input.issuer==='iam';
  const enabled=iam?process.env.IAM_SERVICE_TLS_ENABLED:process.env.DEVICE_IDENTITY_SERVICE_TLS_ENABLED;if(enabled?.trim().toLowerCase()!=='true')throw new ServiceUnavailableException('Observation grant unavailable');
  const tokenFile=iam?process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE?.trim():process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE?.trim();const inline=iam?process.env.IAM_INTERNAL_SERVICE_TOKEN?.trim():process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN?.trim();const internalToken=tokenFile?readFileSync(tokenFile,'utf8').trim():inline;if(!internalToken)throw new ServiceUnavailableException('Observation grant unavailable');
  const client=iam?(this.iam??=createInternalTcpClient({hostEnvKeys:['IAM_SERVICE_HOST','IAM_HOST'],portEnvKeys:['IAM_SERVICE_PORT','IAM_PORT'],tlsEnabledEnvKeys:['IAM_SERVICE_TLS_ENABLED'],defaultHost:'iam-service',defaultPort:7013})):(this.device??=createInternalTcpClient({hostEnvKeys:['DEVICE_IDENTITY_SERVICE_HOST','DEVICE_IDENTITY_HOST'],portEnvKeys:['DEVICE_IDENTITY_SERVICE_PORT','DEVICE_IDENTITY_PORT'],tlsEnabledEnvKeys:['DEVICE_IDENTITY_SERVICE_TLS_ENABLED'],defaultHost:'device-identity-service',defaultPort:7012}));
  const request={version:1,tenantId:input.tenantId,commandId:input.commandId,internalToken,...(iam?{}:{clientId:input.clientId})};
  const result=GenericObservationGrantReadResultSchema.parse(await firstValueFrom(client.send<unknown>({cmd:iam?GENERIC_OBSERVATION_GRANT_COMMANDS.readIam:GENERIC_OBSERVATION_GRANT_COMMANDS.readDevice},request).pipe(timeout(5000))));
  if(result.commandId!==input.commandId||(phase==='confirm'&&result.phase!=='applied')||!(phase==='block'?result.blocks:result.confirmations).some(value=>policyHash(value)===policyHash(input)))throw new ServiceUnavailableException('Observation grant owner record differs');
  const session=await this.connection.startSession();try{return await session.withTransaction((s:ClientSession)=>phase==='block'?this.projection.blockInSession(s,GenericObservationGrantBlockSchema.parse(input)):this.projection.confirmInSession(s,GenericObservationGrantConfirmSchema.parse(input)),{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});}finally{await session.endSession();}
 }
 onModuleDestroy(){this.iam?.close();this.device?.close();}
}
