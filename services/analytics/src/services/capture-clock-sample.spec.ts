import {captureClockBound,KernelClockSampleSchema} from './capture-clock-sample';

const bootId='11111111-2222-4333-8444-555555555555';
const origin=1793808000000000000n;
function sample(delta:bigint){return {version:1,state:'synchronized',bootId,realtimeNs:String(origin+delta),
  monotonicBeforeNs:String(1000000000n+delta),monotonicAfterNs:String(1000001000n+delta),maxErrorUs:500,precisionUs:1,resolutionNs:1000};}

it('derives a nonzero endpoint bound without replacing the claimed capture time',()=>{
  const captured=new Date(Number((origin+20000000n)/1000000n)).toISOString();
  expect(captureClockBound(sample(0n),sample(50000000n),captured)).toEqual({
    lowerAt:Number(origin/1000000n)-1,upperAt:Number(origin/1000000n)+51,
    capturedAt:Number(origin/1000000n)+20,errorMs:31});
});
it('does not hide an old claimed timestamp by using receive time',()=>{
  const old=new Date(Number(origin/1000000n)-60000).toISOString();
  expect(captureClockBound(sample(0n),sample(50000000n),old)?.errorMs).toBeGreaterThan(60000);
});
it('refuses unavailable, zero-error, reversed, discontinuous and excessive samples',()=>{
  const captured=new Date(Number(origin/1000000n)).toISOString();
  for(const input of [null,{...sample(0n),state:'unavailable'},{...sample(0n),maxErrorUs:0},
    {...sample(0n),monotonicAfterNs:'0'}]){
    expect(KernelClockSampleSchema.safeParse(input).success).toBe(false);
    expect(captureClockBound(input,sample(50000000n),captured)).toBeNull();
  }
  expect(captureClockBound(sample(0n),{...sample(50000000n),realtimeNs:String(origin+2000000000n)},captured)).toBeNull();
  expect(captureClockBound(sample(0n),sample(20000000000n),captured)).toBeNull();
});
it('uses independent certified UTC endpoints when a different host receives the frame',()=>{
  const receive={...sample(50000000n),bootId:'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',monotonicBeforeNs:'10',monotonicAfterNs:'20'};
  expect(captureClockBound(sample(0n),receive,new Date(Number(origin/1000000n)+20).toISOString())?.errorMs).toBe(31);
});
