import { MeasurementClassificationPurposeAckSchema, MEASUREMENT_CLASSIFICATION_PURPOSE_COMMANDS, type MeasurementClassificationPurposeInstall, type MeasurementClassificationPurposeAck } from '@veyviz/contracts/dist/measurement-plan-control-v1';
import {Injectable,OnModuleDestroy} from '@nestjs/common';
import {ClientProxy,ClientProxyFactory,Transport} from '@nestjs/microservices';
import {firstValueFrom,timeout} from 'rxjs';
import {existsSync,readFileSync} from 'node:fs';
import {MeasurementWorkAckSchema,MEASUREMENT_WORK_COMMANDS,measurementWorkCanonical,type MeasurementWorkInstall} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {MeasurementPlanControlAckSchema,MeasurementPlanWorkAckV2Schema,MEASUREMENT_PLAN_COMMANDS,
  type MeasurementPlanControlInstall,type MeasurementPlanControlAck,type MeasurementPlanWorkInstallV2} from '@veyviz/contracts/dist/measurement-plan-control-v1';
import {internalClientTlsOptions} from './internal-client-tls';
import {ALERTS_MEASUREMENT_PROJECTION_COMMANDS} from '@veyviz/contracts/dist/runtime-projection-intent-v1';

@Injectable()
export class MeasurementWorkWriterClient implements OnModuleDestroy {
  private client:ClientProxy;
  private alertsClient:ClientProxy;
  private readonly host=process.env.ANALYTICS_SERVICE_HOST?.trim()||process.env.ANALYTICS_HOST?.trim()||'analytics-service';
  private readonly port=Number(process.env.ANALYTICS_SERVICE_PORT||process.env.ANALYTICS_PORT||7001);
  private readonly alertsHost=process.env.ALERTS_SERVICE_HOST?.trim()||process.env.ALERTS_HOST?.trim()||'alerts-service';
  private readonly alertsPort=Number(process.env.ALERTS_SERVICE_PORT||process.env.ALERTS_PORT||7001);
  constructor(){
    if([this.port,this.alertsPort].some(port=>!Number.isSafeInteger(port)||port<1||port>65535))throw new Error('Invalid measurement owner service port');
    this.client=this.createClient();this.alertsClient=this.createAlertsClient();
  }
  private createClient(){return ClientProxyFactory.create({transport:Transport.TCP,options:{host:this.host,port:this.port,
    tlsOptions:internalClientTlsOptions(this.host,'ANALYTICS_SERVICE_TLS_ENABLED')}});}
  private createAlertsClient(){return ClientProxyFactory.create({transport:Transport.TCP,options:{host:this.alertsHost,port:this.alertsPort,
    tlsOptions:internalClientTlsOptions(this.alertsHost,'ALERTS_SERVICE_TLS_ENABLED')}});}
  async install(input:MeasurementWorkInstall|MeasurementPlanWorkInstallV2){
    if('version' in input&&input.version===2)
      return MeasurementPlanWorkAckV2Schema.parse(await this.request(MEASUREMENT_PLAN_COMMANDS.installWork,input));
    return MeasurementWorkAckSchema.parse(await this.request(MEASUREMENT_WORK_COMMANDS.install,input));
  }
  async installPlanControl(input:MeasurementPlanControlInstall):Promise<MeasurementPlanControlAck>{
    return MeasurementPlanControlAckSchema.parse(await this.request(MEASUREMENT_PLAN_COMMANDS.install,input));
  }
  async installAlertsWork(input:MeasurementWorkInstall|MeasurementPlanWorkInstallV2){
    const v2='version' in input&&input.version===2;
    const result=await this.request(v2?ALERTS_MEASUREMENT_PROJECTION_COMMANDS.planWork:ALERTS_MEASUREMENT_PROJECTION_COMMANDS.work,input,'alerts');
    const ack=v2?MeasurementPlanWorkAckV2Schema.parse(result):MeasurementWorkAckSchema.parse(result);
    this.assertExactAck(input,ack.data);return ack;
  }
  async installAlertsPlanControl(input:MeasurementPlanControlInstall):Promise<MeasurementPlanControlAck>{
    const ack=MeasurementPlanControlAckSchema.parse(await this.request(ALERTS_MEASUREMENT_PROJECTION_COMMANDS.plan,input,'alerts'));
    this.assertExactAck(input,ack.data);return ack;
  }
  async installClassificationPurpose(input:MeasurementClassificationPurposeInstall,destination:'analytics'|'alerts'):Promise<MeasurementClassificationPurposeAck>{
    const command=destination==='alerts'?ALERTS_MEASUREMENT_PROJECTION_COMMANDS.classificationPurpose:MEASUREMENT_CLASSIFICATION_PURPOSE_COMMANDS.install;
    const ack=MeasurementClassificationPurposeAckSchema.parse(await this.request(command,input,destination));
    const {expectedRevision:_,...expected}=input;
    if(measurementWorkCanonical(ack.data)!==measurementWorkCanonical(expected))throw new Error('Classification purpose ACK differs from exact owner intent');
    return ack;
  }
  private assertExactAck(input:MeasurementWorkInstall|MeasurementPlanWorkInstallV2|MeasurementPlanControlInstall,ack:unknown){
    const {expectedGeneration:_,...expected}=input;
    if(measurementWorkCanonical(ack)!==measurementWorkCanonical(expected))throw new Error('Alerts projection ACK differs from complete owner intent');
  }
  private async request(command:string,input:MeasurementWorkInstall|MeasurementPlanWorkInstallV2|MeasurementPlanControlInstall|MeasurementClassificationPurposeInstall,destination:'analytics'|'alerts'='analytics'){
    const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    const internalToken=(file&&existsSync(file)?readFileSync(file,'utf8').trim():'')||process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if(!internalToken)throw new Error('INTERNAL_SERVICE_TOKEN is required');
    const send=()=>firstValueFrom((destination==='alerts'?this.alertsClient:this.client).send({cmd:command},{...input,internalToken}).pipe(timeout(5000)));
    let result:unknown;
    try{result=await send();}catch(error){
      if(!/ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|socket disconnected|connection (?:closed|refused|reset)|timed? out|timeout/i.test(String((error as any)?.code??'')+' '+String((error as any)?.message??error)))throw error;
      if(destination==='alerts'){await this.alertsClient.close().catch(()=>undefined);this.alertsClient=this.createAlertsClient();}
      else{await this.client.close().catch(()=>undefined);this.client=this.createClient();}
      result=await send();
    }
    return result;
  }
  async onModuleDestroy(){await Promise.all([this.client.close(),this.alertsClient.close()]);}
}
