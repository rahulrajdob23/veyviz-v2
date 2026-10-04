'use strict';
const {r,assert}=require('./LP06-common.cjs');
// Invoke the installed Nest Mongoose provider factory with the exact native LprModule option.
// Await the model's normal initialization; never manufacture or bypass the owner index guard.
async function models(conn) {
  const {LNPR_EVENT_MODEL,createLprLnprEventSchema,LPR_POLICY_EVALUATION_INDEX}=r.product('lpr','domains/lpr-read.schemas');
  const {createMongooseProviders}=require('@nestjs/mongoose/dist/mongoose.providers');
  const provider=createMongooseProviders(undefined,[{name:LNPR_EVENT_MODEL,schema:createLprLnprEventSchema(),collection:'lnpr_events'}])[0];
  const nativeRecognition=provider.useFactory(conn);
  await nativeRecognition.init();
  const indexes=await nativeRecognition.collection.indexes();
  assert.ok(indexes.some(index=>index.name===LPR_POLICY_EVALUATION_INDEX && index.unique===true && JSON.stringify(index.key)===JSON.stringify({tenantId:1,sourceEventId:1}) && JSON.stringify(index.partialFilterExpression)===JSON.stringify({'policyEvaluation.schemaVersion':1})), 'actual normal native initialization index');
  // Reuse retained model setup for other collections; its loose recognition constructor is skipped.
  const {createLprLooseSchema}=r.product('lpr','domains/lpr-read.schemas');
  const {LprOutboxEventSchema}=r.product('lpr','domains/lpr-outbox.schemas');
  const loose=(name,collection)=>conn.model(name,createLprLooseSchema(),collection);
  return {recognitions:nativeRecognition,visits:loose('LprVisitSession','lpr_visit_sessions'),policies:loose('LprVehiclePolicy','lpr_vehicle_policies'),purposes:loose('LprPurpose','lpr_purpose_catalog'),outbox:conn.model('LprOutboxEvent',LprOutboxEventSchema,'lpr_outbox_events'),nativeRecognitionIndexes:indexes};
}
module.exports={models};
