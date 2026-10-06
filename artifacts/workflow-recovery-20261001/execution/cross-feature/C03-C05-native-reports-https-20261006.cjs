'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),dns=require('node:dns'),runtime=require('../ai-sync/runtime.cjs');

// Reuse the actual held Gateway provider and its native Forensics TCP client.
// No response adapter, copied summary, alternate signing key or TLS bypass.
async function start({gateway,cleanup,receipt,additionalCA,localWorkerHost}){
  assert(process.env.INTERNAL_SERVICE_TOKEN?.trim(),'existing_internal_token_required');
  assert.equal(process.env.FORENSICS_SERVICE_HOST,'127.0.0.1');
  const native=file=>runtime.product('api-gateway',file+'.js');
  const Service=native('api/forensics/forensics.service').ForensicsService;
  const Controller=native('api/forensics/forensics-report-summary.internal.controller').ForensicsReportSummaryInternalController;
  const Guard=native('auth/internal-service.guard').InternalServiceGuard;
  const service=gateway.get(Service);
  assert.equal(typeof service.reportSiteSummary,'function');
  const {Module}=require('@nestjs/common'),{NestFactory}=require('@nestjs/core');
  class SummaryGateway{}
  Module({controllers:[Controller],providers:[{provide:Service,useValue:service},Guard]})(SummaryGateway);
  const tls=runtime.serverPki(),port=await runtime.freePort();
  const app=await NestFactory.create(SummaryGateway,{logger:false,abortOnError:false,httpsOptions:{key:tls.key,cert:tls.cert}});
  cleanup.push(()=>app.close());
  await app.listen(port,'127.0.0.1');
  const {Agent,getGlobalDispatcher,setGlobalDispatcher}=require('undici');
  const previousDispatcher=getGlobalDispatcher(),dispatcher=new Agent({connect:{ca:[tls.ca,additionalCA],rejectUnauthorized:true,lookup:(name,opts,done)=>name===localWorkerHost?(opts?.all?done(null,[{address:'127.0.0.1',family:4}]):done(null,'127.0.0.1',4)):dns.lookup(name,opts,done)}});
  const previousBase=process.env.REPORTS_GATEWAY_BASE_URL,origin='https://127.0.0.1:'+port;
  setGlobalDispatcher(dispatcher);process.env.REPORTS_GATEWAY_BASE_URL=origin;
  cleanup.push(async()=>{setGlobalDispatcher(previousDispatcher);if(previousBase===undefined)delete process.env.REPORTS_GATEWAY_BASE_URL;else process.env.REPORTS_GATEWAY_BASE_URL=previousBase;await dispatcher.close();});
  receipt.forensicsReportsHttps={origin,nativeController:Controller.name,nativeProvider:Service.name,caSHA256:crypto.createHash('sha256').update(tls.ca).digest('hex'),certificateGeneratedInMemory:true,retainedPrivateFiles:0,tlsVerification:true,internalGuard:true,productResponsesFulfilled:0};
  return{origin,async verify(payload){
    const url=origin+'/api/internal/reports/forensics/site-summary',base={method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'content-type':'application/json'},body:JSON.stringify(payload)};
    const denied=await fetch(url,base);assert.equal(denied.status,403,'native_internal_summary_missing_token_denied');
    const allowed=await fetch(url,{...base,headers:{...base.headers,'x-internal-token':process.env.INTERNAL_SERVICE_TOKEN}});
    assert.equal(allowed.status,201,'native_internal_summary_authorized');
    const summary=await allowed.json();receipt.forensicsReportsHttps.readAdmission={anonymous:denied.status,authorized:allowed.status,summary};return summary;
  }};
}
module.exports={start};
