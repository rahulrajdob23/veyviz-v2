import {readFileSync} from 'node:fs';
import {Injectable} from '@nestjs/common';
import {ClientProxyFactory,Transport} from '@nestjs/microservices';
import {firstValueFrom,timeout} from 'rxjs';
import {GENERIC_OBSERVATION_GRANT_COMMANDS,GenericObservationCurrentIamArmReadSchema,GenericObservationCurrentIamArmResultSchema} from '@veyviz/contracts/dist/generic-observation-grant-v1';
import {internalClientTlsOptions} from './internal-client-tls';
@Injectable()
export class GenericObservationIamArmClient {
 async readCurrentIamArm(raw:unknown){
 const input=GenericObservationCurrentIamArmReadSchema.parse(raw);if(process.env.IAM_SERVICE_TLS_ENABLED?.trim().toLowerCase()!=='true')throw new Error('generic_observation_iam_arm_unavailable');
 const file=process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE?.trim(),token=file?readFileSync(file,'utf8').trim():process.env.IAM_INTERNAL_SERVICE_TOKEN?.trim();if(!token)throw new Error('generic_observation_iam_arm_unavailable');
 const host=process.env.IAM_SERVICE_HOST?.trim()||'iam-service',port=Number(process.env.IAM_SERVICE_PORT??'7013');if(!Number.isInteger(port)||port<1||port>65535)throw new Error('generic_observation_iam_arm_unavailable');
 const client=ClientProxyFactory.create({transport:Transport.TCP,options:{host,port,tlsOptions:internalClientTlsOptions(host,'IAM_SERVICE_TLS_ENABLED')}});
 try{const result=GenericObservationCurrentIamArmResultSchema.parse(await firstValueFrom(client.send({cmd:GENERIC_OBSERVATION_GRANT_COMMANDS.readCurrentIamArm},{...input,internalToken:token}).pipe(timeout(5000))));
  if(result.tenantId!==input.tenantId||result.registryId!==input.registryId||result.clientId!==input.clientId||result.requestId!==input.requestId||result.payloadHash!==input.payloadHash)throw new Error('generic_observation_iam_arm_unavailable');return result;
 }finally{await client.close();}
}
}
