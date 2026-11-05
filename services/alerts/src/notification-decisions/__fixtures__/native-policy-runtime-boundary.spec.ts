import {NativePolicyRuntimeWriterFixture} from './native-policy-runtime.fixture';
import {CAPTURE_CLOCK_COMMANDS} from '@veyviz/contracts/dist/measurement-capture-clock-v1';
describe('native fixture controller boundary',()=>{
 it('authenticates and strips only the service token before forwarding exact owner scopes',async()=>{
  const old=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  try{
   const fixture=Object.create(NativePolicyRuntimeWriterFixture.prototype) as NativePolicyRuntimeWriterFixture;
   const writer={readConfiguredAction:jest.fn(),readConfiguredActionDecision:jest.fn(),readConfiguredActionEffect:jest.fn(),readConfiguredActionMilestone:jest.fn(),readCaptureClockReceipt:jest.fn()};
   Reflect.set(fixture,'writer',writer);const scope={tenantId:'tenant',registryId:'camera',actionId:'action',receiptHash:'a'.repeat(64)};
   for(const [command,method,body] of [
    ['analytics.measurements.configured-action.read.v1','readConfiguredAction',scope],
    ['analytics.measurements.configured-action.decision.read.v1','readConfiguredActionDecision',{...scope,decisionId:'decision'}],
    ['analytics.measurements.configured-action.effect.read.v1','readConfiguredActionEffect',{...scope,effectHash:'b'.repeat(64)}],
    ['analytics.measurements.configured-action.milestone.read.v1','readConfiguredActionMilestone',{...scope,decisionId:'decision'}],
    [CAPTURE_CLOCK_COMMANDS.read,'readCaptureClockReceipt',{tenantId:'tenant',registryId:'camera',publisherId:'publisher',eventId:'frame',framePayloadHash:'c'.repeat(64)}],
   ] as const){
    await fixture.read(command,{...body,internalToken:'fixture-token'});expect(writer[method]).toHaveBeenCalledWith(body);
    await expect(fixture.read(command,{...body,internalToken:'wrong'})).rejects.toThrow('invalid internal token');
    await expect(fixture.read(command,{...body,internalToken:'fixture-token',unexpected:'value'})).rejects.toThrow();
   }
  }finally{if(old===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=old;
    if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;}
 });
});
