import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {GENERIC_OBSERVATION_GRANT_COMMANDS,GenericObservationGrantArmSchema,GenericObservationGrantConfirmSchema} from '@veyviz/contracts/dist/generic-observation-grant-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
/** Owner RPCs are called in order, outside every Alerts transaction. Partial ARM remains safely fenced. */
export class GenericObservationGrantEnrollmentClient {
 async arm(raw:unknown,signed:unknown){const scope=GenericObservationGrantArmSchema.parse(raw),out=[];
  for(const issuer of ['iam','device_identity'] as const){const iam=issuer==='iam',enabled=iam?process.env.IAM_SERVICE_TLS_ENABLED:process.env.DEVICE_IDENTITY_SERVICE_TLS_ENABLED;if(enabled?.trim().toLowerCase()!=='true')throw new Error('generic_observation_enrollment_unavailable');
   const file=iam?process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE?.trim():process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE?.trim(),inline=iam?process.env.IAM_INTERNAL_SERVICE_TOKEN?.trim():process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN?.trim(),internalToken=file?readFileSync(file,'utf8').trim():inline;if(!internalToken)throw new Error('generic_observation_enrollment_unavailable');
   const client=iam?createInternalTcpClient({hostEnvKeys:['IAM_SERVICE_HOST'],portEnvKeys:['IAM_SERVICE_PORT'],tlsEnabledEnvKeys:['IAM_SERVICE_TLS_ENABLED'],defaultHost:'iam-service',defaultPort:7013}):createInternalTcpClient({hostEnvKeys:['DEVICE_IDENTITY_SERVICE_HOST'],portEnvKeys:['DEVICE_IDENTITY_SERVICE_PORT'],tlsEnabledEnvKeys:['DEVICE_IDENTITY_SERVICE_TLS_ENABLED'],defaultHost:'device-identity-service',defaultPort:7012});
   try{const result=GenericObservationGrantConfirmSchema.parse(await firstValueFrom(client.send<unknown>({cmd:iam?GENERIC_OBSERVATION_GRANT_COMMANDS.armIam:GENERIC_OBSERVATION_GRANT_COMMANDS.armDevice},{...scope,signed,internalToken}).pipe(timeout(5000))));
    if(result.tenantId!==scope.tenantId||result.registryId!==scope.registryId||result.clientId!==scope.clientId||result.issuer!==issuer||!result.enabled||result.outcome!=='applied')throw new Error('generic_observation_enrollment_unavailable');out.push(result);
   }finally{client.close();}}
  return {iam:out[0],device:out[1]};
 }
}
