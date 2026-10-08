'use strict';
const fs=require('node:fs'),cp=require('node:child_process'),crypto=require('node:crypto'),path=require('node:path');
const output=path.join(__dirname,'keycloak-readonly-runtime-config-20261008.actual.json');
const env={...process.env,GOOGLE_APPLICATION_CREDENTIALS:'C:/secure/veyviz-staging-terraform-sa.json',CLOUDSDK_CONTAINER_USE_APPLICATION_DEFAULT_CREDENTIALS:'true',KUBECONFIG:'C:/secure/acceptance-runtime-1369dcfe-20261007-final04/staging-adc.kubeconfig.json'};
const hash=value=>crypto.createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');
const kubectl=args=>{const r=cp.spawnSync('C:/Program Files/Docker/Docker/resources/bin/kubectl.exe',['--namespace','veyviz-staging',...args],{env,encoding:'utf8',timeout:15000,maxBuffer:1048576,windowsHide:true});return {exitCode:r.status,text:r.stdout||''};};
if(fs.existsSync(output))throw new Error('immutable_receipt_exists');
const names=['keycloak-664fccdb4f-xz69x','keycloak-84f7ccc76-hbhw5'];
const response=kubectl(['get','pod',...names,'-o','json']);if(response.exitCode!==0)throw new Error('pod_read_failed');
const pods=JSON.parse(response.text).items.map(p=>{
 const proxy=p.spec.containers.find(c=>c.name==='cloud-sql-proxy'),kc=p.spec.containers.find(c=>c.name==='keycloak');
 const runtime=kubectl(['exec',p.metadata.name,'-c','keycloak','--','sh','-c','printf "KC_DB=%s\\nKC_DB_URL=%s\\nKC_DB_POOL_INITIAL_SIZE=%s\\nKC_DB_POOL_MIN_SIZE=%s\\nKC_DB_POOL_MAX_SIZE=%s\\n" "$KC_DB" "$KC_DB_URL" "$KC_DB_POOL_INITIAL_SIZE" "$KC_DB_POOL_MIN_SIZE" "$KC_DB_POOL_MAX_SIZE"']);
 const publicEnvironment=runtime.exitCode===0?Object.fromEntries(runtime.text.trim().split(/\r?\n/).map(line=>{const i=line.indexOf('=');return [line.slice(0,i),line.slice(i+1)];})):undefined;
 return {pod:p.metadata.name,created:p.metadata.creationTimestamp,status:p.status.containerStatuses.map(c=>({container:c.name,ready:c.ready,restartCount:c.restartCount})),keycloakImage:kc.image,proxyImage:proxy.image,proxyPublicArgs:proxy.args,keycloakEnvFrom:kc.envFrom,publicRuntimeReadExit:runtime.exitCode,publicEnvironment,publicConfigSHA256:publicEnvironment?hash(publicEnvironment):undefined};
});
const metricsPath=path.join(__dirname,'keycloak-readonly-connections-20261008.actual.json'),metrics=JSON.parse(fs.readFileSync(metricsPath,'utf8'));
const series=metrics.metrics.find(m=>m.type.endsWith('/num_backends')).series;
const sums=new Map();for(const s of series)for(const p of s.points){const item=sums.get(p.at)||{at:p.at,total:0,databases:{}};item.total+=Number(p.value);item.databases[s.metricLabels.database]=Number(p.value);sums.set(p.at,item);}
const receipt={kind:'actual-readonly-Keycloak-database-target-and-config',capturedAt:new Date().toISOString(),pods,sameProxyTarget:JSON.stringify(pods[0].proxyPublicArgs)===JSON.stringify(pods[1].proxyPublicArgs),samePublicRuntimeConfig:pods.every(p=>p.publicConfigSHA256)&&pods[0].publicConfigSHA256===pods[1].publicConfigSHA256,metrics:{path:metricsPath,sha256:hash(fs.readFileSync(metricsPath,'utf8')),completePagination:metrics.metrics.every(m=>m.completePagination),observedBackendSums:[...sums.values()].sort((a,b)=>b.at.localeCompare(a.at)).slice(0,5)},failure:{previousNewPodLogAt:'2026-10-08T01:39:25Z',sqlState:'53300',message:'remaining connection slots are reserved for roles with privileges of the pg_use_reserved_connections role'},effectiveMaxConnections:'unknown',reservedConnections:'unknown',perPodConnectionAttribution:'unknown',newSqlSessions:0,secretValuesRead:false,tokenValuesEmitted:false,mutations:0,acceptanceAwarded:false};
fs.writeFileSync(output,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({path:output,sha256:hash(fs.readFileSync(output,'utf8')),sameProxyTarget:receipt.sameProxyTarget,samePublicRuntimeConfig:receipt.samePublicRuntimeConfig,pods:pods.map(p=>({pod:p.pod,status:p.status,publicConfigSHA256:p.publicConfigSHA256})),backendSums:receipt.metrics.observedBackendSums}));
