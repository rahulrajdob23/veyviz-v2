import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {pin,writeJSON,privateDirectory,runOwned,exclusiveLease,identity,sameBirth,readPin} from './linux-custody.mjs';

export const context='gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1';
export async function captureMetadata(manifest,directory) {
  privateDirectory(directory);assert(manifest.captureInputs?.rootReviewed===true,'Root read-only admission required');
  const releaseLease=exclusiveLease('/run/veyviz-private/.cloud-runtime-observation-lease');
  const result={kind:'fresh-helm-auth-hook-retirement-observation-v1',platform:'linux-cloud-build',atUtc:new Date().toISOString(),project:'veyviz-staging',cluster:'veyviz-staging-gke-asia-south1',namespace:'veyviz-staging',context,sourceSHA:manifest.executorCommit,mutations:0,masterLogins:0,humanLoginFlows:0,captures:[],native:{},commands:[],children:[],accepted:false,initializedAuthQualified:false,completed:false,leaseReleased:false,remainingOwnedChildren:[],privateAcl:{protected:true,directory,principals:'current-linux-uid-and-root',mode:'0700'}};
  const read=async(stem,file,args)=>{let record;try{record=await runOwned(file,args,directory,stem);}catch(error){record=error.record;if(record){result.commands.push(record);result.children.push(...record.identities.map(row=>({...row,birthUtc:row.kernelBirthUtc})));}throw error;}result.commands.push(record);result.children.push(...record.identities.map(row=>({...row,birthUtc:row.kernelBirthUtc})));return record.stdout;};
  try {
    for(const target of [{release:'veyviz-staging',namespace:'veyviz-staging'},{release:'tailscale-operator',namespace:'tailscale'}]) {
      const prefix=['--kube-context',context],scope=['--namespace',target.namespace];
      const history=await read(target.release+'-history','helm',[...prefix,'history',target.release,...scope,'--max','1024','--output','json']);
      const rows=JSON.parse(readPin(history));assert(Array.isArray(rows)&&rows.length>0&&rows.length<1024,'Complete native Helm history required');
      const latest=[...rows].sort((a,b)=>Number(a.revision)-Number(b.revision)).at(-1);assert(latest.status==='deployed'&&Number.isSafeInteger(Number(latest.revision)),'Latest release not deployed');
      const revision=Number(latest.revision),fixed=['--revision',String(revision)],pins={history};
      pins.status=await read(target.release+'-status','helm',[...prefix,'status',target.release,...scope,...fixed,'--output','json']);
      const status=JSON.parse(readPin(pins.status));assert(status.name===target.release&&status.namespace===target.namespace&&status.version===revision&&status.info?.status==='deployed','Native release identity changed');
      pins.values=await read(target.release+'-values','helm',[...prefix,'get','values',target.release,...scope,...fixed,'--all','--output','json']);
      for(const kind of ['manifest','hooks'])pins[kind]=await read(target.release+'-'+kind,'helm',[...prefix,'get',kind,target.release,...scope,...fixed]);
      result.captures.push({...target,revision,pins});
    }
    const prefix=['--context',context,'--namespace','veyviz-staging','--request-timeout=15s'];
    for(const [kind,resource] of Object.entries({jobs:'jobs',pods:'pods',workloads:'deployment,statefulset,daemonset,replicaset,cronjob',networkPolicies:'networkpolicies',keycloakService:'service/keycloak'})) {
      result.native[kind]=await read('native-'+kind,'kubectl',[...prefix,'get',resource,'-o','json']);
      const list=JSON.parse(readPin(result.native[kind]));assert(list.apiVersion&&list.kind&&list.metadata,'Native Kubernetes object required');
      if(kind!=='keycloakService')assert(Array.isArray(list.items),'Complete Kubernetes list required');
    }
    for(const capture of result.captures) {
      const end=await read(capture.release+'-end-history','helm',['--kube-context',context,'history',capture.release,'--namespace',capture.namespace,'--max','1024','--output','json']);
      assert(end.sha256===capture.pins.history.sha256,'Helm history changed during capture');capture.pins.endHistory=end;
    }
    result.completed=true;
  } catch(error) {result.failureCode='cloud_native_capture_refused';throw error;}
  finally {
    result.children=[...new Map(result.children.map(row=>[`${row.pid}/${row.bootId}/${row.kernelStartTicks}`,row])).values()];
    result.remainingOwnedChildren=result.children.filter(sameBirth);releaseLease();result.leaseReleased=true;
    result.finishedUtc=new Date().toISOString();result.workerIdentity=identity(process.pid);
    writeJSON(path.join(directory,'native-observation.actual.json'),result);
  }
  return result;
}
if(path.resolve(process.argv[1]??'')===fileURLToPath(import.meta.url)&&process.argv[2]==='--worker') {
  const manifest=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));
  captureMetadata(manifest,process.argv[4]).catch(()=>{console.error('CLOUD_NATIVE_METADATA_REFUSED');process.exitCode=1;});
}
