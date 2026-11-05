import {Injectable,ServiceUnavailableException,type OnModuleDestroy} from '@nestjs/common';
import {ClientProxyFactory,Transport,type ClientProxy} from '@nestjs/microservices';
import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {SERVICE_CLIENT_IDENTITY_COMMANDS} from '@veyviz/contracts/dist/device-identity-commands';
import {resolvePolicyAuditTlsOptions} from './policy-audit.client';

/** Registry existence is not a measurement grant; the DID work owner checks the actual grant at ingestion. */
@Injectable()
export class MeasurementServiceClient implements OnModuleDestroy{
  private client?:ClientProxy;
  async requireTenantClient(tenantId:string,clientId:string){
    const file=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken=(file?readFileSync(file,'utf8'):process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN)?.trim();
    if(!internalToken)throw new ServiceUnavailableException('measurement_service_client_unavailable');
    const host=process.env.DEVICE_IDENTITY_SERVICE_HOST?.trim()||'device-identity-service';
    this.client??=ClientProxyFactory.create({transport:Transport.TCP,options:{host,port:Number(process.env.DEVICE_IDENTITY_SERVICE_PORT?.trim()||7012),
      tlsOptions:resolvePolicyAuditTlsOptions(process.env,host)}});
    const reply=await firstValueFrom(this.client.send<{data?:Record<string,unknown>}>({cmd:SERVICE_CLIENT_IDENTITY_COMMANDS.registryGet},
      {tenantId,clientId,internalToken}).pipe(timeout(5000)));
    if(reply?.data?.tenantId!==tenantId||reply.data.clientId!==clientId||reply.data.deletedAt||
      (reply.data.adminStatus!==undefined&&reply.data.adminStatus!=='active'))throw new ServiceUnavailableException('measurement_service_client_unavailable');
  }
  async onModuleDestroy(){await this.client?.close();}
}
