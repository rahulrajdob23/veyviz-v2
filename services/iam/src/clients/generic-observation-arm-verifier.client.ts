import {readFileSync} from 'node:fs';
import {ClientProxyFactory,Transport} from '@nestjs/microservices';
import {firstValueFrom,timeout} from 'rxjs';
import {GENERIC_OBSERVATION_GRANT_COMMANDS,GenericObservationArmVerificationResultSchema} from '@veyviz/contracts/dist/generic-observation-grant-v1';
import {resolvePolicyAuditTlsOptions} from './policy-audit.client';
/** Missing authenticated owner transport fails closed before IAM reserves any command. */
export async function verifyArmWithDeviceOwner(signed:unknown){
 if(process.env.DEVICE_IDENTITY_SERVICE_TLS_ENABLED?.trim().toLowerCase()!=='true')throw new Error('generic_observation_arm_unavailable');
 const file=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE?.trim();const token=file?readFileSync(file,'utf8').trim():process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN?.trim();if(!token)throw new Error('generic_observation_arm_unavailable');
 const host=process.env.DEVICE_IDENTITY_SERVICE_HOST?.trim()||'device-identity-service',port=Number(process.env.DEVICE_IDENTITY_SERVICE_PORT?.trim()||7012);
 const tls=resolvePolicyAuditTlsOptions(process.env,host);if(!tls)throw new Error('generic_observation_arm_unavailable');
 const client=ClientProxyFactory.create({transport:Transport.TCP,options:{host,port,tlsOptions:tls}});try{return GenericObservationArmVerificationResultSchema.parse(await firstValueFrom(client.send({cmd:GENERIC_OBSERVATION_GRANT_COMMANDS.verifyArm},{internalToken:token,signed}).pipe(timeout(5000))));}finally{await client.close();}
}
