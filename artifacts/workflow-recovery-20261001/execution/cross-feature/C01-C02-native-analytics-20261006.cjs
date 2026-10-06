'use strict';
require('reflect-metadata');
const assert=require('node:assert/strict'),r=require('../ai-sync/runtime.cjs');
async function prepare({connection,cleanup,receipt}){
 assert.match(connection.name,/^workflow_d21_[a-f0-9]{32}_telemetry$/);
 const p=f=>r.product('analytics',f+'.js'),models={};
 for(const[key,file,entity]of [['cameras','camera','Camera'],['agents','agent','Agent'],['heartbeats','heartbeat','Heartbeat'],['live','live-state','LiveState'],['perimeters','perimeter','Perimeter'],['events','perimeter-event','PerimeterEvent']])models[key]=connection.model('C01Telemetry'+key,p('models/'+file+'.model')[entity+'Schema']);
 const Telemetry=p('services/operational-telemetry.service').OperationalTelemetryService,Domain=p('domains/analytics/analytics.service').AnalyticsDomainService;
 const telemetry=new Telemetry(models.cameras,models.agents,models.heartbeats,models.live,models.perimeters,models.events);cleanup.push(()=>telemetry.topologyClient.close());
 const args=Array(Reflect.getMetadata('design:paramtypes',Domain).length).fill(undefined),index=Reflect.getMetadata('design:paramtypes',Domain).findIndex(t=>t===Telemetry);assert(index>=0);args[index]=telemetry;
 const domain=new Domain(...args),Measurement=p('services/measurement-v2.service').MeasurementV2Service,Projection=p('services/measurement-config-projection.service').MeasurementConfigProjectionService,Outbox=p('services/measurement-v2-outbox.service').MeasurementV2OutboxService;
 // Register native schemas before the projection constructor; Nest owns actual lifecycle below.
 for(const{name,schema}of p('models/measurement-v2.model').MEASUREMENT_V2_DURABLE_MODELS)connection.models[name]??connection.model(name,schema);
 const measurement=new Measurement(connection),projection=new Projection(connection.model(p('models/measurement-v2.model').MeasurementConfigProjectionEntity.name)),outbox=new Outbox(connection),port=await r.freePort();
 const app=await require('../dashboard-alerts/DA06-tcp-native.cjs').tcpOwner([p('domains/analytics-core/analytics-core.controller').AnalyticsCoreController],[{provide:Domain,useValue:domain},{provide:Measurement,useValue:measurement},{provide:Projection,useValue:projection},{provide:Outbox,useValue:outbox}],port,new(p('http-rpc-exception.filter').HttpRpcExceptionFilter)());cleanup.push(()=>app.close());
 Object.assign(process.env,{ANALYTICS_SERVICE_HOST:'127.0.0.1',ANALYTICS_SERVICE_PORT:String(port),ANALYTICS_SERVICE_TLS_ENABLED:'false'});
 receipt.c01Analytics={database:connection.name,port,nativeMeasurementLifecycle:true,nativeProjectionLifecycle:true,nativeOutboxSender:'authenticated Alerts TCP; no injected sender'};
 return {port,telemetry,domain,app,measurement,projection,outbox,connection};
}
module.exports={prepare};
