'use strict';
// Run with node stdin in an existing Alerts container: no application bootstrap.
const tenantId='__veyviz_reserved_readiness_no_customer__';
let client;
const deadline=setTimeout(()=>{process.stdout.write('{"complete":false,"code":"DRAWING_CAPABILITY_DEADLINE"}\n');process.exit(2);},25000);
(async()=>{
 try {
  require('reflect-metadata');
  const fs=require('node:fs');
  const {firstValueFrom,timeout}=require('rxjs');
  const {createInternalTcpClient}=require('/app/dist/common/internal-tcp-client.js');
  const {resolveSecretEnvValue}=require('@veyviz/shared/dist/config/secret-env');

  const internalToken=resolveSecretEnvValue({fileKeys:['INTERNAL_SERVICE_TOKEN_FILE'],valueKeys:['INTERNAL_SERVICE_TOKEN'],readFile:p=>fs.readFileSync(p,'utf8')});
  if(!internalToken)throw new Error();
  client=createInternalTcpClient({hostEnvKeys:['TOPOLOGY_SERVICE_HOST','TOPOLOGY_HOST'],portEnvKeys:['TOPOLOGY_SERVICE_PORT','TOPOLOGY_PORT'],defaultHost:'topology-service'});
  const reply=await firstValueFrom(client.send({cmd:'drawing-presentation.list'},{tenantId,registryIds:['__veyviz_reserved_readiness_missing_registry__'],internalToken}).pipe(timeout(20000)));
  if(!reply||typeof reply!=='object'||Array.isArray(reply)||Object.keys(reply).sort().join(',')!=='items,tenantId'||reply.tenantId!==tenantId||!Array.isArray(reply.items)||reply.items.length!==0)throw new Error();
  process.stdout.write('{"complete":true,"typedEmptyReply":true,"providerRequests":0,"sendRequests":0}\n');
 } catch {
  process.stdout.write('{"complete":false,"code":"DRAWING_CAPABILITY_REFUSED"}\n');process.exitCode=2;
 } finally {try{if(client)client.close();}catch{process.exitCode=2;}clearTimeout(deadline);}
})();
