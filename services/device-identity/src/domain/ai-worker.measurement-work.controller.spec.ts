// Candidate target: services/device-identity/src/domain/ai-worker.measurement-work.controller.spec.ts
import 'reflect-metadata';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {RpcException} from '@nestjs/microservices';
import {AiWorkerController} from './ai-worker.controller';
test('new read/ACK commands require owner token and strip it; no machine transition handler',async()=>{
  const before=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN,oldFile=process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN='d1-controller-test-only';delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
  try{
    const calls:any[]=[];const invoke=async(input:unknown)=>{calls.push(input);return {data:{ok:true}};};
    const controller=new AiWorkerController({resolveMeasurementWork:invoke,authorizeLegacyMeasurementWork:invoke,measurementWorkForCamera:invoke} as never,{acknowledgeMeasurementWork:invoke} as never);
    for(const method of ['resolveMeasurementWork','authorizeLegacyMeasurementWork','measurementWorkForCamera','acknowledgeMeasurementWork'] as const){
      await assert.rejects(controller[method]({tenantId:'tenant'}),(error:any)=>error instanceof RpcException&&(error.getError() as any).statusCode===401);
      assert.equal(calls.length,0);
      await controller[method]({tenantId:'tenant',internalToken:'d1-controller-test-only'});assert.deepEqual(calls.pop(),{tenantId:'tenant'});
    }
    assert.equal((controller as any).transitionMeasurementWork,undefined);
  }finally{if(before===undefined)delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN=before;
    if(oldFile===undefined)delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
});
