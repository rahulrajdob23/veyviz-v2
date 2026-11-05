import {Injectable,type OnModuleInit,type OnModuleDestroy} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import type {Connection} from 'mongoose';
import type {ClientProxy} from '@nestjs/microservices';
import {firstValueFrom,timeout} from 'rxjs';
import {readFileSync} from 'node:fs';
import {startAdaptivePoller,type AdaptivePoller} from '@veyviz/shared/dist/domain/adaptive-poller';
import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import {PolicyCoverageMonitorsResultSchema,type PolicyCoverageMonitor as Monitor} from '@veyviz/contracts/dist/policy-coverage-observation-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {PolicyCoverageObservationClient} from './policy-coverage-observation.client';
import {PolicyCoverageObserver} from './policy-coverage-observer';
const token=()=>{const file=process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim(),value=(file?readFileSync(file,'utf8'):process.env.INTERNAL_SERVICE_TOKEN)?.trim();if(!value)throw new Error('coverage_monitor_token_missing');return value;};
/** Existing owner contracts only. A journal observation is never itself a policy decision or a physical failure claim. */
@Injectable()
export class PolicyCoverageMonitor implements OnModuleInit,OnModuleDestroy{
  private readonly alerts:ClientProxy;private readonly client=new PolicyCoverageObservationClient();private readonly observer:PolicyCoverageObserver;private poller?:AdaptivePoller;
  constructor(@InjectConnection() private readonly connection:Connection){
    this.alerts=createInternalTcpClient({hostEnvKeys:['ALERTS_SERVICE_HOST','ALERTS_HOST'],portEnvKeys:['ALERTS_SERVICE_PORT','ALERTS_PORT']});
    this.observer=new PolicyCoverageObserver(connection,this.client);
  }
  private async monitors(tenantId:string){return PolicyCoverageMonitorsResultSchema.parse(await firstValueFrom(this.alerts.send({cmd:'alerts.response-policy.source-monitor.current.v1'},{tenantId,internalToken:token()}).pipe(timeout(5000)))).data;}
  async observeMonitor(monitor:Monitor){
    const before=await this.monitors(monitor.tenantId);if(!before.some(value=>ruleEpisodeHash(value)===ruleEpisodeHash(monitor)))return;
    const epochs=[...new Map(before.filter(value=>value.registryId===monitor.registryId).map(value=>[value.sourceId,{sourceId:value.sourceId,sourceRevision:value.sourceRevision,monitorRevision:value.monitorRevision}])).values()];
    const version=await this.observer.lastStreamVersion(monitor.tenantId,monitor.registryId);
    await this.observer.sample({version:1,tenantId:monitor.tenantId,registryId:monitor.registryId,expectedStreamPolicyVersion:version},epochs,before.filter(value=>value.registryId===monitor.registryId));
  }
  async tick(){
    if(process.env.I3_HEALTH_PATH_QUALIFIED!=='true')return false;
    const tenants=await this.connection.model('MeasurementWorkFence').find({kind:'tenant_control',state:'enabled',purgedAt:{$exists:false}}).sort({tenantId:1}).limit(65).lean().exec();
    if(tenants.length>64)throw new Error('coverage_monitor_tenant_bound');let worked=false;
    for(const tenant of tenants){if(typeof tenant.tenantId!=='string')continue;const monitors=await this.monitors(tenant.tenantId);
      const cameras=[...new Map(monitors.map(monitor=>[monitor.registryId,monitor])).values()];
      for(let offset=0;offset<cameras.length;offset+=8){const results=await Promise.allSettled(cameras.slice(offset,offset+8).map(monitor=>this.observeMonitor(monitor)));worked||=results.some(result=>result.status==='fulfilled');}}
    return worked;
  }
  onModuleInit(){if(process.env.I3_HEALTH_PATH_QUALIFIED==='true')this.poller=startAdaptivePoller({activeIntervalMs:10000,maxIdleIntervalMs:10000},async()=>{try{return await this.tick();}catch{return false;}});}
  onModuleDestroy(){this.poller?.stop();this.alerts.close();}
}
