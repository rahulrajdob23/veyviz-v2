import {execFile} from 'node:child_process';
import {z} from 'zod';

const nanos=z.string().regex(/^(0|[1-9][0-9]{0,19})$/);
export const KernelClockSampleSchema=z.object({version:z.literal(1),state:z.literal('synchronized'),
  bootId:z.string().uuid(),realtimeNs:nanos,monotonicBeforeNs:nanos,monotonicAfterNs:nanos,
  maxErrorUs:z.number().int().positive().max(60000000),precisionUs:z.number().int().nonnegative().max(60000000),
  resolutionNs:z.union([z.literal(1),z.literal(1000)])}).strict().refine(value=>{
  const before=BigInt(value.monotonicBeforeNs),after=BigInt(value.monotonicAfterNs);
  return after>=before&&after-before<=1000000000n&&BigInt(value.realtimeNs)>0n;
});
export type KernelClockSample=z.infer<typeof KernelClockSampleSchema>;

/** Fixed first-party executable; absence or unusable host synchronization never grants authority. */
export async function readKernelClockSample():Promise<KernelClockSample|null>{
  try{
    const raw=await new Promise<string>((resolve,reject)=>{
      execFile('/app/bin/capture-clock-sample',[],{encoding:'utf8',timeout:1000,maxBuffer:2048},
        (error,stdout)=>error?reject(error):resolve(stdout));
    });
    return KernelClockSampleSchema.parse(JSON.parse(raw));
  }catch{return null;}
}

const abs=(value:bigint)=>value<0n?-value:value;
const uncertainty=(value:KernelClockSample)=>BigInt(value.maxErrorUs+value.precisionUs)*1000n+BigInt(value.resolutionNs)+
  BigInt(value.monotonicAfterNs)-BigInt(value.monotonicBeforeNs);
const ceilMillis=(value:bigint)=>Number((value+999999n)/1000000n);

/** The trusted capture callback must run after the nonce is issued and before submission. */
export function captureClockBound(issueInput:unknown,receiveInput:unknown,capturedAt:string){
  const issue=KernelClockSampleSchema.safeParse(issueInput),receive=KernelClockSampleSchema.safeParse(receiveInput);
  const captured=Date.parse(capturedAt);
  if(!issue.success||!receive.success||!Number.isSafeInteger(captured)||captured<0)return null;
  const a=issue.data,b=receive.data,ua=uncertainty(a),ub=uncertainty(b);
  const lower=BigInt(a.realtimeNs)-ua,upper=BigInt(b.realtimeNs)+ub;
  if(lower<0n||upper<lower||upper-lower>10000000000n)return null;
  if(a.bootId===b.bootId){
    const elapsedLower=BigInt(b.monotonicBeforeNs)-BigInt(a.monotonicAfterNs);
    const elapsedUpper=BigInt(b.monotonicAfterNs)-BigInt(a.monotonicBeforeNs);
    const wall=BigInt(b.realtimeNs)-BigInt(a.realtimeNs);
    if(elapsedLower<0n||wall<elapsedLower-ua-ub||wall>elapsedUpper+ua+ub)return null;
  }
  const reported=BigInt(captured)*1000000n;
  const errorNs=abs(reported-lower)>abs(upper-reported)?abs(reported-lower):abs(upper-reported);
  const errorMs=ceilMillis(errorNs),lowerAt=Number(lower/1000000n),upperAt=ceilMillis(upper);
  if(![errorMs,lowerAt,upperAt].every(Number.isSafeInteger)||errorMs<=0)return null;
  return {lowerAt,upperAt,errorMs,capturedAt:captured};
}

/** Same-boot bounded bracket for an owner-recorded business transition. */
export function businessTransitionClockBound(before: unknown, after: unknown, occurredAt: number) {
  const a = KernelClockSampleSchema.safeParse(before), b = KernelClockSampleSchema.safeParse(after);
  if (!a.success || !b.success || a.data.bootId !== b.data.bootId || !Number.isSafeInteger(occurredAt) || occurredAt < 0) return null;
  const date = new Date(occurredAt);
  if (!Number.isFinite(date.getTime())) return null;
  return captureClockBound(a.data, b.data, date.toISOString());
}
