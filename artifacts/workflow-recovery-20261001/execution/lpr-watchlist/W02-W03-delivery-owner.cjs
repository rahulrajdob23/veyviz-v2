'use strict';
const r=require('../ai-sync/runtime.cjs');
async function deliveryOwner(runtime,owners,cleanup,attempts){
 const c=runtime.current().c,load=file=>r.product('alerts',file+'.js');
 const {DeliveryJobSchema}=load('models/delivery-job.model'),{DeliveryAttemptSchema}=load('models/delivery-attempt.model'),{DeliveryOutboxService}=load('services/delivery-outbox.service'),{NotificationService}=load('notification.service');
 const jobs=c.model('W02DeliveryJob',DeliveryJobSchema),receipts=c.model('W02DeliveryAttempt',DeliveryAttemptSchema);await Promise.all([jobs.init(),receipts.init()]);
 const outbox=new DeliveryOutboxService(jobs,receipts),config={get:key=>({ALERTS_WHATSAPP_PROVIDER:'aisensy',AISENSY_DRY_RUN:'true',ALERTS_EMAIL_ENABLED:'false',ATTACH_IMAGE:'false'})[key]},notifier=new NotificationService(config,outbox);
 owners.service.notifier={notify:async event=>{attempts.push({id:event.id,type:event.type,cameraId:event.cameraId});await notifier.notify(event)}};
 cleanup.push(()=>outbox.onModuleDestroy());return{jobs,receipts,outbox,notifier};
}
module.exports={deliveryOwner};
