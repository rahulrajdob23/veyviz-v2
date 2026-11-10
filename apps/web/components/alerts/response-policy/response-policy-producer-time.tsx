'use client';

import {useEffect,useRef,useState} from 'react';
import {PolicyProducerTimeSaveRequestSchema,type PolicyProducerTimeResult} from '@veyviz/contracts/dist/response-policy-producer-time-v1';
import {Button} from '@/components/ui/button';
import {readPolicyProducerTime,savePolicyProducerTime} from './response-policy-client';

const labels={precisionMs:'Timestamp precision',clockErrorMs:'Maximum clock error',maxFutureSkewMs:'Allowed future clock skew',maxAdmissionAgeMs:'Maximum event age on arrival'};
type Limit=keyof typeof labels;
const empty={precisionMs:'',clockErrorMs:'',maxFutureSkewMs:'',maxAdmissionAgeMs:''};

export function ResponsePolicyProducerTime({scope,registryId,onSaved}:{scope:string;registryId:string;onSaved:()=>void}){
  const [clientId,setClientId]=useState('');
  const [loaded,setLoaded]=useState<PolicyProducerTimeResult|null>(null);
  const [values,setValues]=useState<Record<Limit,string>>(empty);
  const [enabled,setEnabled]=useState(false);
  const [pending,setPending]=useState(false);
  const [message,setMessage]=useState('');
  const active=useRef<AbortController|null>(null);
  useEffect(()=>()=>active.current?.abort(),[scope,registryId]);
  const read=async()=>{
    active.current?.abort();const controller=new AbortController();active.current=controller;
    setPending(true);setLoaded(null);setMessage('');
    try{
      const result=await readPolicyProducerTime(scope,registryId,clientId,controller.signal);
      if(controller.signal.aborted)return;
      setLoaded(result);setEnabled(result.data?.enabled??false);
      setValues(result.data?Object.fromEntries(Object.keys(labels).map(key=>[key,String(result.data!.assumptions[key as Limit])])) as Record<Limit,string>:empty);
      setMessage(result.data?'Saved producer timing loaded.':'No timing profile is configured for this producer and camera.');
    }catch{if(!controller.signal.aborted)setMessage('Producer timing is unavailable. Check the producer and your current access, then reload.');}
    finally{if(!controller.signal.aborted)setPending(false);}
  };
  const save=async()=>{
    if(!loaded||pending)return;
    if(Object.values(values).some(value=>!/^\d+$/.test(value))){setMessage('Enter every time limit explicitly in whole milliseconds. Timestamp precision must be greater than zero.');return;}
    const request=PolicyProducerTimeSaveRequestSchema.safeParse({registryId,clientId,expectedRevision:loaded.data?.revision??0,enabled,
      assumptions:{version:'veyviz.generic-event-time.v1',configId:loaded.data?.assumptions.configId??crypto.randomUUID(),
        configRevision:crypto.randomUUID(),unit:'unix_epoch_milliseconds',precisionMs:Number(values.precisionMs),clockErrorMs:Number(values.clockErrorMs),
        maxFutureSkewMs:Number(values.maxFutureSkewMs),maxAdmissionAgeMs:Number(values.maxAdmissionAgeMs)}});
    if(!request.success){setMessage('Enter valid whole-millisecond limits. Timestamp precision must be greater than zero.');return;}
    active.current?.abort();const controller=new AbortController();active.current=controller;
    setPending(true);setMessage('');
    try{
      const result=await savePolicyProducerTime(scope,request.data,controller.signal);
      if(controller.signal.aborted)return;
      setLoaded(result);setMessage('Producer timing saved.');onSaved();
    }catch{
      if(!controller.signal.aborted){setLoaded(null);setMessage('Save could not be confirmed. Reload the saved profile before making another change.');}
    }finally{if(!controller.signal.aborted)setPending(false);}
  };
  return <section aria-label="Producer timing configuration" className="space-y-3">
    <h3>Producer timing</h3>
    <p>Configure the time guarantees of an existing event producer for this camera. This configuration applies across its custom alert types.</p>
    <label>Producer ID <input aria-label="Producer ID" value={clientId} onChange={event=>{
      active.current?.abort();setPending(false);setClientId(event.target.value);setLoaded(null);setValues(empty);setEnabled(false);setMessage('');
    }}/></label>
    <Button type="button" disabled={pending||!clientId} onClick={()=>void read()}>Load producer timing</Button>
    {loaded&&<fieldset disabled={pending} className="space-y-2">
      <label><input type="checkbox" checked={enabled} onChange={event=>setEnabled(event.target.checked)}/>Use the configured producer time guarantees</label>
      {(Object.keys(labels) as Limit[]).map(key=><label key={key}>{labels[key]} (milliseconds)
        <input aria-label={`${labels[key]} (milliseconds)`} inputMode="numeric" value={values[key]} onChange={event=>setValues(previous=>({...previous,[key]:event.target.value}))}/>
      </label>)}
      <p>These are operator-declared producer limits. They do not set a policy condition's waiting period. No time limit is supplied automatically.</p>
      <p>Disabling this profile stops future timed evidence. It does not cancel a response that was already committed.</p>
      <Button type="button" onClick={()=>void save()}>Save producer timing</Button>
    </fieldset>}
    {loaded&&!loaded.orderedRuntimeAvailable&&<p role="status">Ordered response processing is unavailable on this installation.</p>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
