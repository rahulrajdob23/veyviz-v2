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
import type {AlertCreateMessage} from './alert-create-message';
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
    const version=await this.observer.lastStreamVersion(monitor.tenantId,monitor.registryId);
    const state=await this.observer.sample({version:1,tenantId:monitor.tenantId,registryId:monitor.registryId,expectedStreamPolicyVersion:version});
    if(state.observation.state!=='not_ready'||state.observation.scope?.siteId!==monitor.siteId||!state.episodeId)return;
    const opening=await this.observer.opening(state);if(!opening?.firstBad||!opening.lastGood||!opening.observation.scope)return;
    const current=await this.monitors(monitor.tenantId);if(!current.some(value=>ruleEpisodeHash(value)===ruleEpisodeHash(monitor)))return;
    const message:AlertCreateMessage={tenantId:monitor.tenantId,internalToken:token(),body:{
      id:`observed-coverage:${ruleEpisodeHash([monitor.tenantId,monitor.registryId,monitor.sourceId,state.episodeId])}`,
      cameraId:monitor.registryId,ts:opening.firstBad.lowerAt,type:monitor.typeKey,
      payload:{policyCoverage:{version:1,sourceId:monitor.sourceId,sourceRevision:monitor.sourceRevision,monitorRevision:monitor.monitorRevision,episodeId:state.episodeId,
        openingObservationId:opening.observationId,openingCutHash:opening.cutHash,scopeHash:ruleEpisodeHash(opening.observation.scope),meaning:'observed_stream_readiness_loss'}}}};
    // Existing Alerts owner resolves canonical camera, taxonomy/severity, persistence/journal and original SOURCE. Retry uses exact immutable opening identity.
    await firstValueFrom(this.alerts.send({cmd:'alerts.create'},message).pipe(timeout(5000)));
  }
  async tick(){
    const tenants=await this.connection.model('MeasurementWorkFence').find({kind:'tenant_control',state:'enabled',purgedAt:{$exists:false}}).sort({tenantId:1}).limit(65).lean().exec();
    if(tenants.length>64)throw new Error('coverage_monitor_tenant_bound');let worked=false;
    for(const tenant of tenants){if(typeof tenant.tenantId!=='string')continue;const monitors=await this.monitors(tenant.tenantId);
      for(let offset=0;offset<monitors.length;offset+=8){const results=await Promise.allSettled(monitors.slice(offset,offset+8).map(monitor=>this.observeMonitor(monitor)));worked||=results.some(result=>result.status==='fulfilled');}}
    return worked;
  }
  onModuleInit(){this.poller=startAdaptivePoller({activeIntervalMs:10000,maxIdleIntervalMs:10000},async()=>{try{return await this.tick();}catch{return false;}});}
  onModuleDestroy(){this.poller?.stop();this.alerts.close();}
}
