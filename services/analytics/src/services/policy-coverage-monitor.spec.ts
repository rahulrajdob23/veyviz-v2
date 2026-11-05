import {PolicyCoverageMonitor} from './policy-coverage-monitor';
import type {PolicyCoverageMonitor as Monitor} from '@veyviz/contracts/dist/policy-coverage-observation-v1';
describe('coverage monitoring epoch',()=>{
 const monitor:Monitor={version:1,tenantId:'tenant-a',policyId:'policy-a',policyRevision:1,policyHash:'a'.repeat(64),sourceId:'approved-a',sourceRevision:2,sourceName:'Observed gate coverage',typeKey:'camera-health',registryId:'camera-a',siteId:'site-a',monitorRevision:'b'.repeat(64)};
 it('passes all current camera epochs to one observation before any delivery',async()=>{
  const second={...monitor,sourceId:'approved-b',sourceRevision:3,monitorRevision:'d'.repeat(64)},owner=Object.create(PolicyCoverageMonitor.prototype);
  const sample=jest.fn(async(_input:unknown,_epochs:unknown,_monitors:unknown)=>({}));
  Reflect.set(owner,'observer',{lastStreamVersion:async()=>7,sample});Reflect.set(owner,'monitors',async()=>[monitor,second]);
  await owner.observeMonitor(monitor);expect(sample).toHaveBeenCalledTimes(1);
  expect(sample.mock.calls[0][1]).toEqual([{sourceId:'approved-a',sourceRevision:2,monitorRevision:'b'.repeat(64)},
   {sourceId:'approved-b',sourceRevision:3,monitorRevision:'d'.repeat(64)}]);
  expect(sample.mock.calls[0][2]).toEqual([monitor,second]);
 });
 it('does not observe a withdrawn monitor',async()=>{
  const owner=Object.create(PolicyCoverageMonitor.prototype),sample=jest.fn();Reflect.set(owner,'observer',{sample});Reflect.set(owner,'monitors',async()=>[]);
  await owner.observeMonitor(monitor);expect(sample).not.toHaveBeenCalled();
 });
});
