'use client';
import {ResponsePolicyResultV1Schema} from '@veyviz/contracts/dist/response-policy-result-v1';
import {ResponseTaskLink} from './response-task-link';

/** Displays the authorized committed result; no condition or priority evaluation occurs here. */
export function PolicyResponseDetails({value,locale,onOpen}:{value:unknown;locale:string;onOpen:(incidentId:string,eventId:string)=>void}){
  const parsed=ResponsePolicyResultV1Schema.safeParse(value);if(!parsed.success)return null;
  const response=parsed.data,ar=locale.startsWith('ar'),time=(at:number)=>new Date(at).toLocaleString(locale);
  return <section aria-label={ar?'استجابة السياسة':'Policy response'}>
    <h3>{response.policyName}</h3><p>{response.explanation}</p>
    {response.staffInstruction&&<p>{response.staffInstruction}</p>}
    <p>{response.occurredAtAuthority==='owner_decision'?(ar?'وقت القرار':'Decision time'):(ar?'وقت التصعيد':'Response time')}: <time>{time(response.occurredAt)}</time></p>
    {response.notification&&<p>{ar?'الإشعار':'Notification'}: {response.notification.occasion} · {response.notification.status}</p>}
    {response.task&&<div><p>{ar?'استجابة الموظف':'Staff response'}: {response.task.state}</p>
      {response.task.nextAction&&<p>{ar?'الإجراء التالي':'Next action'}: {response.task.nextAction}</p>}
      {response.task.dueAt!==undefined&&<p>{ar?'الموعد':'Due'}: {time(response.task.dueAt)}</p>}
      <ResponseTaskLink eventId={response.task.id} locale={locale}/></div>}
    <ul>{response.facts.map(fact=><li key={fact.id}>
      <strong>{fact.eventName}</strong>{fact.locationName&&<> · {fact.locationName}</>}
      {fact.value!==undefined&&<> · {fact.value} {fact.unit??''}</>}
      <p>{fact.sourceTimeAssurance==='producer_reported_unverified'?(ar?'وقت الحدث المبلغ (غير متحقق)':'Reported event time (unverified)'):fact.sourceTimeAssurance==='producer_reported_bounded'?(ar?'وقت الحدث المبلغ (محدد)':'Reported event time (bounded)'):(ar?'وقت المصدر':'Source time')}: {time(fact.sourceAt)} · {fact.sourceTimeAssurance?(ar?'وقت استلام النظام':'Received by owner'):(ar?'وقت التأكيد':'Confirmed')}: {time(fact.confirmedAt)}</p>
      {fact.receivedAt!==undefined&&(!fact.sourceTimeAssurance||fact.receivedAt!==fact.confirmedAt)&&<p>{ar?'وقت الاستلام':'Received'}: {time(fact.receivedAt)}</p>}
      <button type="button" onClick={()=>onOpen(fact.incidentId,fact.eventId)}>{ar?'فتح الدليل':'Open supporting event'}</button>
    </li>)}</ul>
  </section>;
}
