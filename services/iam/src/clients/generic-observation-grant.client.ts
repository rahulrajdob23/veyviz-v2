import {resolvePolicyAuditTlsOptions} from './policy-audit.client';
import {ServiceUnavailableException,type OnModuleDestroy} from '@nestjs/common';
import {ClientProxy,ClientProxyFactory,Transport} from '@nestjs/microservices';
import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {GENERIC_OBSERVATION_GRANT_COMMANDS,GenericObservationGrantAckSchema,type GenericObservationGrantBlock,type GenericObservationGrantConfirm} from '@veyviz/contracts/dist/generic-observation-grant-v1';
import type {GenericObservationBlockTransport} from '../domain/generic-observation-authorization-fence.service';
export class GenericObservationGrantClient implements GenericObservationBlockTransport,OnModuleDestroy {
 private client?:ClientProxy;
 async block(input:GenericObservationGrantBlock){return this.send(GENERIC_OBSERVATION_GRANT_COMMANDS.block,input);}
 async confirm(input:GenericObservationGrantConfirm){return this.send(GENERIC_OBSERVATION_GRANT_COMMANDS.confirm,input);}
 private async send(command:string,input:GenericObservationGrantBlock|GenericObservationGrantConfirm){const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();const internalToken=file?readFileSync(file,'utf8').trim():process.env.INTERNAL_SERVICE_TOKEN?.trim();if(!internalToken)throw new ServiceUnavailableException('Observation grant transport unavailable');const port=Number(process.env.ALERTS_SERVICE_PORT??'7001');if(!Number.isInteger(port)||port<1||port>65535)throw new ServiceUnavailableException('Observation grant transport unavailable');const host=process.env.ALERTS_SERVICE_HOST?.trim()||'alerts-service';if((process.env.INTERNAL_SERVICE_TLS_ENABLED??'true').trim().toLowerCase()!=='true')throw new ServiceUnavailableException('Observation grant transport unavailable');this.client??=ClientProxyFactory.create({transport:Transport.TCP,options:{host,port,tlsOptions:resolvePolicyAuditTlsOptions(process.env,host)}});return GenericObservationGrantAckSchema.parse(await firstValueFrom(this.client.send<unknown>({cmd:command},{...input,internalToken}).pipe(timeout(5000))));}
 onModuleDestroy(){this.client?.close();}
}
