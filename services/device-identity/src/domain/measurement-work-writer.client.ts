import {Injectable,OnModuleDestroy} from '@nestjs/common';
import {ClientProxy,ClientProxyFactory,Transport} from '@nestjs/microservices';
import {firstValueFrom,timeout} from 'rxjs';
import {existsSync,readFileSync} from 'node:fs';
import {MeasurementWorkAckSchema,MEASUREMENT_WORK_COMMANDS,type MeasurementWorkInstall} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {MeasurementPlanControlAckSchema,MeasurementPlanWorkAckV2Schema,MEASUREMENT_PLAN_COMMANDS,
  type MeasurementPlanControlInstall,type MeasurementPlanWorkInstallV2} from '@veyviz/contracts/dist/measurement-plan-control-v1';
import {internalClientTlsOptions} from './internal-client-tls';

@Injectable()
export class MeasurementWorkWriterClient implements OnModuleDestroy {
  private client:ClientProxy;
  private readonly host=process.env.ANALYTICS_SERVICE_HOST?.trim()||process.env.ANALYTICS_HOST?.trim()||'analytics-service';
  private readonly port=Number(process.env.ANALYTICS_SERVICE_PORT||process.env.ANALYTICS_PORT||7001);
  constructor(){if(!Number.isSafeInteger(this.port)||this.port<1||this.port>65535)throw new Error('Invalid Analytics service port');this.client=this.createClient();}
  private createClient(){return ClientProxyFactory.create({transport:Transport.TCP,options:{host:this.host,port:this.port,
    tlsOptions:internalClientTlsOptions(this.host,'ANALYTICS_SERVICE_TLS_ENABLED')}});}
  async install(input:MeasurementWorkInstall|MeasurementPlanWorkInstallV2){
    if('version' in input&&input.version===2)
      return MeasurementPlanWorkAckV2Schema.parse(await this.request(MEASUREMENT_PLAN_COMMANDS.installWork,input));
    return MeasurementWorkAckSchema.parse(await this.request(MEASUREMENT_WORK_COMMANDS.install,input));
  }
  async installPlanControl(input:MeasurementPlanControlInstall){
    return MeasurementPlanControlAckSchema.parse(await this.request(MEASUREMENT_PLAN_COMMANDS.install,input));
  }
  private async request(command:string,input:MeasurementWorkInstall|MeasurementPlanWorkInstallV2|MeasurementPlanControlInstall){
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken=(file&&existsSync(file)?readFileSync(file,'utf8').trim():'')||process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if(!internalToken)throw new Error('INTERNAL_SERVICE_TOKEN is required');
    const send=()=>firstValueFrom(this.client.send({cmd:command},{...input,internalToken}).pipe(timeout(5000)));
    let result:unknown;
    try{result=await send();}catch(error){
      if(!/ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|socket disconnected|connection (?:closed|refused|reset)|timed? out|timeout/i.test(String((error as any)?.code??'')+' '+String((error as any)?.message??error)))throw error;
      await this.client.close().catch(()=>undefined);this.client=this.createClient();result=await send();
    }
    return result;
  }
  async onModuleDestroy(){await this.client.close();}
}
