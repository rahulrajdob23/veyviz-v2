'use strict';
const fs=require('node:fs'), cp=require('node:child_process'), crypto=require('node:crypto'), path=require('node:path');
const output=path.join(__dirname,'keycloak-readonly-connections-20261008.actual.json');
const env={...process.env,GOOGLE_APPLICATION_CREDENTIALS:'C:/secure/veyviz-staging-terraform-sa.json',CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS:'true'};
const gcloud='C:/Users/rahul/AppData/Local/Google/Cloud SDK/google-cloud-sdk/bin/gcloud.ps1';
(async()=>{
 if(fs.existsSync(output))throw new Error('immutable_receipt_exists');
 const tokenResult=cp.spawnSync('powershell.exe',['-NoProfile','-File',gcloud,'auth','application-default','print-access-token'],{env,encoding:'utf8',timeout:30000,maxBuffer:65536,windowsHide:true});
 if(tokenResult.status!==0)throw new Error('ADC_token_unavailable');
 const token=tokenResult.stdout.trim();if(!token||/\s/.test(token))throw new Error('ADC_token_shape');
 const base='https://monitoring.googleapis.com/v3/projects/veyviz-staging/';
 const get=async(route,query)=>{const url=new URL(route,base);for(const [k,v]of Object.entries(query))url.searchParams.set(k,v);const r=await fetch(url,{headers:{authorization:'Bearer '+token},signal:AbortSignal.timeout(15000)});const value=await r.json();if(!r.ok)return {status:r.status,errorStatus:value.error?.status};return {status:r.status,value};};
 const types=['cloudsql.googleapis.com/database/postgresql/num_backends','cloudsql.googleapis.com/database/network/connections'];
 const end=new Date(),start=new Date(end.getTime()-15*60*1000),metrics=[];
 for(const type of types){
  let nextPage='',pages=0,series=[],failure;
  for(;pages<8;pages++){
   const r=await get('timeSeries',{filter:'metric.type="'+type+'" AND resource.type="cloudsql_database" AND resource.labels.database_id="veyviz-staging:veyviz-veyviz-staging-keycloak-pg"','interval.startTime':start.toISOString(),'interval.endTime':end.toISOString(),view:'FULL',pageSize:'1000',...(nextPage?{pageToken:nextPage}:{})});
   if(!r.value){failure={status:r.status,errorStatus:r.errorStatus};break;}
   series.push(...(r.value.timeSeries||[]).map(s=>({metricLabels:s.metric.labels,resourceLabels:s.resource.labels,points:(s.points||[]).map(p=>({at:p.interval.endTime,value:p.value.int64Value??p.value.doubleValue})).slice(0,20)})));
   nextPage=r.value.nextPageToken||'';if(!nextPage){pages++;break;}
  }
  metrics.push({type,pages,completePagination:!nextPage,series,...(failure?{failure}:{})});
 }
 const receipt={kind:'readonly-bounded-CloudSQL-connection-metrics',capturedAt:new Date().toISOString(),target:'veyviz-staging:asia-south1:veyviz-veyviz-staging-keycloak-pg',interval:{start:start.toISOString(),end:end.toISOString()},descriptorsQueried:false,metrics,effectiveMaxConnections:'unknown_no_existing_authorized_SQL_session',reservedConnections:'unknown_no_existing_authorized_SQL_session',secretValuesRead:false,tokensEmitted:false,newProxy:false,databaseMutation:false,kubernetesMutation:false};
 fs.writeFileSync(output,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({path:output,sha256:crypto.createHash('sha256').update(fs.readFileSync(output)).digest('hex'),metrics:metrics.map(m=>({type:m.type,pages:m.pages,completePagination:m.completePagination,series:m.series.map(s=>({...s,points:s.points.slice(0,4)})),...(m.failure?{failure:m.failure}:{})}))}));
})().catch(()=>{console.error('bounded_readonly_connection_diagnostic_failed');process.exitCode=1;});
