import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import yaml from 'js-yaml';
import {filterRuntimeDocuments,renderBundle} from '../../../../tools/deploy/render-helm-runtime-bundle.mjs';
const dir=new URL('.',import.meta.url),key='DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET';
const pattern=/checksum\.veyviz\.com\/(?:configmap-(?:device-identity-config|forensics-service-config)|secretproviderclass-(?:device-identity-service-secret-[^:\s]+|forensics-service-secret-manag-[^:\s]+)): sha256:[a-f0-9]{64}/g;
const result=[];
for(const profile of ['default','cost-cell']){
 const source=`deploy/k8s/overlays/env/${profile==='default'?'prod':'cost-cell'}`;
 const raw=execFileSync('kubectl',['kustomize',source],{encoding:'utf8',maxBuffer:32*1024*1024,timeout:60000});
 const documents=yaml.loadAll(raw).filter(Boolean);
 const previous=structuredClone(documents);
 for(const document of previous){
  if(document.kind==='ConfigMap'&&document.metadata.name==='device-identity-config')for(const field of [`${key}_FILE`,'FORENSICS_SERVICE_HOST','FORENSICS_SERVICE_PORT','FORENSICS_SERVICE_TLS_ENABLED'])delete document.data[field];
  if(document.kind==='ConfigMap'&&document.metadata.name==='forensics-service-config')for(const field of [`${key}_FILE`,'FORENSICS_AI_INBOX_ENABLED'])delete document.data[field];
  if(document.kind==='SecretProviderClass'&&document.spec.parameters.secrets.includes(key))document.spec.parameters.secrets=document.spec.parameters.secrets.replace(/^.*device-identity-forensics-validation-jwt-secret.*\r?\n\s*path:.*\r?\n/gm,'');
 }
 const currentBundle=fs.readFileSync(`deploy/helm/veyviz-hub/templates/runtime-bundle${profile==='default'?'':'-cost-cell'}.yaml`,'utf8');
 const rendered=renderBundle(filterRuntimeDocuments(documents),{source,profile});
 const oldRendered=renderBundle(filterRuntimeDocuments(previous),{source,profile});
 const existing=currentBundle.match(pattern),expected=rendered.match(pattern),old=oldRendered.match(pattern);
 assert.equal(expected.length,6);assert.equal(old.length,6);assert.equal(existing.length,6);
 const rows=existing.map((line,index)=>({before:line,generatorBefore:old[index],after:expected[index],beforeMatchesGenerator:line===expected[index]}));
 assert(rows.every(row=>row.beforeMatchesGenerator),'current annotation differs from the exact native generator');
 result.push({profile,source,inputSha256:crypto.createHash('sha256').update(raw).digest('hex'),rows});
}
fs.writeFileSync(new URL('AI06-AI07-runtime-checksum-after-verification.json',dir),JSON.stringify({capturedAt:new Date().toISOString(),status:'current_generator_verified',result},null,2)+'\n');
console.log(JSON.stringify({status:'current_generator_verified',profiles:result.map(row=>({profile:row.profile,matchingBefore:row.rows.filter(row=>row.beforeMatchesGenerator).length,changed:row.rows.filter(row=>row.before!==row.after).length}))}));
