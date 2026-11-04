import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { ClientProxyFactory } from '@nestjs/microservices';
import { of, throwError } from 'rxjs';
import { MeasurementWorkWriterClient } from './measurement-work-writer.client';
import type { MeasurementWorkInstall } from '@veyviz/contracts/dist/ai-measurement-work-v1';

const keys=['INTERNAL_SERVICE_TOKEN','INTERNAL_SERVICE_TOKEN_FILE','ANALYTICS_SERVICE_HOST','ANALYTICS_SERVICE_PORT',
  'ANALYTICS_SERVICE_TLS_ENABLED','ALERTS_SERVICE_HOST','ALERTS_SERVICE_PORT','ALERTS_SERVICE_TLS_ENABLED'] as const;
let saved:Record<string,string|undefined>;
beforeEach(()=>{
  saved=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
  process.env.INTERNAL_SERVICE_TOKEN='synthetic-projection-client';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  process.env.ANALYTICS_SERVICE_HOST='analytics-service';process.env.ANALYTICS_SERVICE_PORT='7001';process.env.ANALYTICS_SERVICE_TLS_ENABLED='false';
  process.env.ALERTS_SERVICE_HOST='alerts-service';process.env.ALERTS_SERVICE_PORT='7001';process.env.ALERTS_SERVICE_TLS_ENABLED='false';
});
afterEach(()=>{mock.restoreAll();for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}});
const install:MeasurementWorkInstall={authorityEventId:'intent',payloadHash:'a'.repeat(64),expectedGeneration:0,
  fence:{tenantId:'tenant',registryId:'camera',assignmentId:'assignment',measurementBindingIds:['binding'],publisherId:'publisher',
    installationRef:'installation',sessionEpoch:1,sourceInstanceId:'source',expiresAt:'2030-01-01T00:00:00.000Z',workGeneration:1,state:'active'}};
const ack=()=>{const {expectedGeneration:_,...data}=install;return {data:structuredClone(data)};};

test('Alerts destination has its own client and complete ACK mismatch is refused before caller can advance',async()=>{
  const calls:{host:string;command:string}[]=[];let mismatch=false;
  mock.method(ClientProxyFactory,'create',((options:any)=>({
    send:({cmd}:{cmd:string},body:any)=>{
      calls.push({host:options.options.host,command:cmd});assert.equal(body.internalToken,'synthetic-projection-client');
      return of(mismatch?{data:{...ack().data,payloadHash:'0'.repeat(64)}}:ack());
    },close:async()=>{},
  })) as any);
  const client=new MeasurementWorkWriterClient();
  try{
    assert.deepEqual(await client.installAlertsWork(install),ack());
    assert.deepEqual(calls,[{host:'alerts-service',command:'alerts.measurement-work.fence.install.v1'}]);
    mismatch=true;await assert.rejects(client.installAlertsWork(install),/differs from complete owner intent/);
    assert.equal(calls.some(row=>row.host==='analytics-service'),false);
  }finally{await client.onModuleDestroy();}
});

test('Alerts transient retry recreates only Alerts transport and reuses the exact envelope',async()=>{
  const created:string[]=[],sent:unknown[]=[];let first=true;
  mock.method(ClientProxyFactory,'create',((options:any)=>{
    created.push(options.options.host);
    return {send:(_command:unknown,body:unknown)=>{
      sent.push(structuredClone(body));if(first){first=false;return throwError(()=>Object.assign(new Error('connection reset'),{code:'ECONNRESET'}));}return of(ack());
    },close:async()=>{}};
  }) as any);
  const client=new MeasurementWorkWriterClient();
  try{assert.deepEqual(await client.installAlertsWork(install),ack());assert.deepEqual(created,['analytics-service','alerts-service','alerts-service']);assert.equal(sent.length,2);assert.deepEqual(sent[0],sent[1]);}
  finally{await client.onModuleDestroy();}
});
