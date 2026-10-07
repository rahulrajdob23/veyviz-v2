'use strict';
const assert=require('node:assert/strict'),r=require('../ai-sync/runtime.cjs');
require('reflect-metadata');
async function prepare({connection,cleanup,receipt,topology,readOnly=true,taxonomyOperations=false,expectedDatabase=require('../applying-human/Applying-human-common.cjs').selected.database,admissionOnly=false}){
 assert.equal(connection.name,expectedDatabase);assert(expectedDatabase===require('../applying-human/Applying-human-common.cjs').selected.database||/^workflow_d21_[a-f0-9]{32}$/.test(expectedDatabase));
 const load=file=>r.product('alerts',file+'.js');
 const defs={alerts:['models/alert.model','AlertSchema'],incidents:['models/alert-incident.model','AlertIncidentSchema'],types:['models/alert-type.model','AlertTypeSchema'],workflows:['workflow/alerts-outbox.store','AlertsWorkflowOutboxSchema'],journal:['models/alerts-incident-journal.model','AlertsIncidentJournalSchema'],journalCursors:['models/alerts-incident-journal.model','AlertsIncidentJournalCursorSchema'],changes:['models/alerts-incident-change.model','AlertsIncidentChangeSchema'],changeCursors:['models/alerts-incident-change.model','AlertsIncidentChangeCursorSchema']};
 const m=Object.fromEntries(Object.entries(defs).map(([key,[file,name]])=>[key,connection.model('ApplyingHumanAlerts'+key,load(file)[name])]));
 if(!readOnly)await Promise.all(Object.values(m).map(value=>value.init()));
 let operations;if(taxonomyOperations){m.taxonomyOperations=connection.model('ApplyingHumanAlertsTaxonomyOperation',load('models/taxonomy-operation.model').TaxonomyOperationSchema);const {TaxonomyOperationService}=load('services/taxonomy-operation.service');assert.equal(Reflect.getMetadata('design:paramtypes',TaxonomyOperationService)?.length,2);operations=new TaxonomyOperationService(m.taxonomyOperations,m.types);cleanup.push(()=>operations.onModuleDestroy());}
 const c08Stops=[];if(operations)c08Stops.push(require('./C06-C07-C05-C08-image06-lifecycle.cjs').track(operations,['drain'],()=>operations.onModuleDestroy()));const taxonomy=new(load('services/alert-types.service').AlertTypesService)(m.types,operations);
 const watchlist=new(load('services/watchlist-events.service').WatchlistEventsService)();c08Stops.push(require('./C06-C07-C05-C08-image06-lifecycle.cjs').track(watchlist,['ingestAlertMatch'],()=>watchlist.onModuleDestroy()));if(!readOnly)watchlist.onModuleInit();cleanup.push(()=>watchlist.onModuleDestroy());
 const storage=new(load('services/storage.service').StorageService)();assert.equal(storage.isEnabled(),true,'owned real storage SDK emulator required');
 const {ConfigService}=require('@nestjs/config');
 const notifications=new(load('notification.service').NotificationService)(new ConfigService({ALERTS_WHATSAPP_PROVIDER:'disabled',ALERTS_TWILIO_ENABLED:'false',ALERTS_EMAIL_ENABLED:'false'}));
 const outbox=new(load('workflow/alerts-outbox.store').AlertsOutboxStore)(m.workflows),journal=new(load('services/alerts-incident-journal.service').AlertsIncidentJournalService)(m.journal,m.journalCursors),changes=new(load('services/alerts-incident-changes.service').AlertsIncidentChangesService)(m.changes,m.changeCursors,m.alerts);
 const {AppService}=load('app.service');
 const service=new AppService(m.alerts,topology.cameras,topology.zones,topology.agents,taxonomy,storage,notifications,watchlist,outbox,m.incidents,journal,changes);
 cleanup.push(()=>service.topologyClient.close());if(service.redis)cleanup.push(()=>service.redis.quit());
 if(!readOnly){assert(service.redis,'native_real_publisher_required');await service.redis.connect();assert.equal(await service.redis.ping(),'PONG');}
 const jobs=connection.model('ApplyingHumanDeliveryJob',load('models/delivery-job.model').DeliveryJobSchema),attempts=connection.model('ApplyingHumanDeliveryAttempt',load('models/delivery-attempt.model').DeliveryAttemptSchema),Delivery=load('services/delivery-outbox.service').DeliveryOutboxService;assert.equal(Reflect.getMetadata('design:paramtypes',Delivery)?.length,2);const deliveryOutbox=new Delivery(jobs,attempts);c08Stops.push(require('./C06-C07-C05-C08-image06-lifecycle.cjs').track(deliveryOutbox,['processDueJobs'],()=>deliveryOutbox.onModuleDestroy()));cleanup.push(()=>deliveryOutbox.onModuleDestroy());
 const {AlertsDomainService}=load('domains/alerts/alerts.service');
 const routingModel=connection.model('C01NotificationRouting',load('models/notification-routing.model').NotificationRoutingSchema),routing=new(load('services/notification-routing.service').NotificationRoutingService)(routingModel,m.types);await routingModel.init();
 const domain=new AlertsDomainService(service,taxonomy,undefined,routing,deliveryOutbox,new(load('services/media-owner.service').AlertsMediaOwnerService)(storage),outbox,m.alerts,m.types,changes);
 if(admissionOnly){assert.equal(readOnly,true);assert.equal(taxonomyOperations,false);return {...m,deliveryOutbox,deliveryJobs:jobs,deliveryAttempts:attempts,service,domain,taxonomy,outbox,journal,changes,initialized:false,listeners:0};}
 const port=await r.freePort(),app=await require('../dashboard-alerts/DA06-tcp-native.cjs').tcpOwner([load('domains/alerts/alerts.controller').AlertsDomainController],[{provide:AlertsDomainService,useValue:domain}],port,new(load('http-rpc-exception.filter').HttpRpcExceptionFilter)());cleanup.push(()=>app.close());
 Object.assign(process.env,{ALERTS_SERVICE_HOST:'127.0.0.1',ALERTS_SERVICE_PORT:String(port),ALERTS_SERVICE_TLS_ENABLED:'false'});
 receipt.alerts={port,channel:process.env.ALERTS_EVENT_CHANNEL,collections:Object.fromEntries(Object.entries(m).map(([key,value])=>[key,value.collection.name])),publisher:'native AppService Redis publish',outbox:'native AlertsOutboxStore',lifecycle:{appServiceOnModuleDestroy:typeof service.onModuleDestroy,topologyClientClose:true,redisQuit:true}};
 return {stopC08Producer:()=>require('./C06-C07-C05-C08-image06-lifecycle.cjs').stopAll(c08Stops.map(x=>()=>x.stop())),...m,app,deliveryOutbox,deliveryJobs:jobs,deliveryAttempts:attempts,journalModel:m.journal,changesModel:m.changes,service,domain,taxonomy,outbox,journal,changes,port};
}
module.exports={prepare};
