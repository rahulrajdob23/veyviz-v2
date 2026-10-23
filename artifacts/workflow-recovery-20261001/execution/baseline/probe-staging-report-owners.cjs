const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const code=String.raw`
const {ClientProxyFactory,Transport}=require('@nestjs/microservices');
const {firstValueFrom,timeout}=require('rxjs');
const fs=require('node:fs');
(async()=>{
 const token=process.env.INTERNAL_SERVICE_TOKEN?.trim()||(process.env.INTERNAL_SERVICE_TOKEN_FILE?fs.readFileSync(process.env.INTERNAL_SERVICE_TOKEN_FILE,'utf8').trim():undefined);
 if(!token) throw new Error('Internal credential unavailable');
 const outcomes=[];
 for(const [owner,cmd,extra] of [['alerts','alerts.incidents.changes.snapshot.v2',{}],['alerts','alerts.incidents.changes.page.v2',{afterRevision:0,limit:1}],['analytics','analytics.operator_facts.current',{siteId:'workflow-recovery-reports-20261002-9a5f4244-site'}]]){
  const p=owner.toUpperCase();const host=process.env[p+'_SERVICE_HOST']||owner+'-service';
  const flag=(process.env[p+'_SERVICE_TLS_ENABLED']||process.env.INTERNAL_SERVICE_TLS_ENABLED||'true').trim().toLowerCase();
  const tlsOptions=['false','0','off'].includes(flag)?undefined:{ca:[fs.readFileSync(process.env.INTERNAL_SERVICE_CA_CERT_FILE||'/run/internal-http-pki/internal-http-ca.crt')],rejectUnauthorized:true,minVersion:'TLSv1.2',servername:host};
  const client=ClientProxyFactory.create({transport:Transport.TCP,options:{host,port:Number(process.env[p+'_SERVICE_PORT']||7001),tlsOptions}});const start=Date.now();
  try{const result=await firstValueFrom(client.send({cmd},{internalToken:token,tenantId:'gated-community',...extra}).pipe(timeout(30000)));outcomes.push({owner,cmd,tls:Boolean(tlsOptions),elapsedMs:Date.now()-start,ok:true,keys:Object.keys(result||{}).slice(0,20),totalAlerts:result?.totalAlerts,recordCount:Array.isArray(result?.detections)?result.detections.length:undefined});}
  catch(e){outcomes.push({owner,cmd,tls:Boolean(tlsOptions),elapsedMs:Date.now()-start,ok:false,errorName:e.name||'RpcError',status:typeof e.status==='number'?e.status:undefined});}
  finally{client.close();}
 }
 console.log(JSON.stringify(outcomes));
})().catch(()=>{console.log(JSON.stringify({ok:false,error:'Probe initialization failed'}));process.exitCode=1});
`;
const r=spawnSync('kubectl',['--context=gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1','-n','veyviz-staging','exec','deployment/reports-service','--','node','-e',code],{encoding:'utf8',timeout:100000,maxBuffer:1024*1024});
if(r.status!==0) {console.log(JSON.stringify({exit:r.status,error:r.error?.code}));process.exitCode=1;}
else {const line=r.stdout.trim().split(/\r?\n/).findLast(line=>line.startsWith('[')||line.startsWith('{'));const result=JSON.parse(line);fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/staging-report-owner-probes-30s.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));}
