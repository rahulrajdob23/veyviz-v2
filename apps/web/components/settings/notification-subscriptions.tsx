'use client';
import { useCallback,useEffect,useRef,useState } from 'react';
import { useLocale } from 'next-intl';
import { readSubscriptionSnapshot,writeSubscription,type BindingSnapshot,type SubscriptionWrite } from '@/lib/notification-subscriptions';

type Recipient={id:string;label:string;channel:'email'|'whatsapp';contact:string};
type Props={scope:string;recipients:Recipient[];disabled:boolean};
const messages={
  en:{title:'Incident notifications',description:'Choose which events each existing recipient binding receives. Specific events also require the recipient and severity to be selected in that alert type.',recipient:'Recipient',group:'When an incident opens',events:'Specific event types',save:'Save subscriptions',retry:'Retry',loading:'Loading subscriptions…',unavailable:'Subscriptions are unavailable. Reload before editing.',conflict:'Settings changed. Review the current choices before saving again.',denied:'You no longer have access to these settings.',saved:'Subscriptions saved.',inactive:'This recipient has not opted in; no notification will be sent.',unbound:'No recipient has an existing authorization and consent binding.',missing:'A saved event type is unavailable. Restore access before editing.',legacy:'Saving replaces this recipient’s previous event selection with the choices below.'},
  ar:{title:'إشعارات الحوادث',description:'اختر الأحداث التي يتلقاها كل مستلم مرتبط بالفعل. تتطلب الأحداث المحددة أيضاً اختيار المستلم ودرجة الخطورة في نوع التنبيه.',recipient:'المستلم',group:'عند فتح حادث',events:'أنواع الأحداث المحددة',save:'حفظ الاشتراكات',retry:'إعادة المحاولة',loading:'جارٍ تحميل الاشتراكات…',unavailable:'الاشتراكات غير متاحة. أعد التحميل قبل التعديل.',conflict:'تغيرت الإعدادات. راجع الخيارات الحالية قبل الحفظ مجدداً.',denied:'لم يعد لديك حق الوصول إلى هذه الإعدادات.',saved:'تم حفظ الاشتراكات.',inactive:'لم يوافق هذا المستلم على الإشعارات؛ لن يتم إرسال إشعار.',unbound:'لا يوجد مستلم مرتبط بتفويض وموافقة مسجلين.',missing:'نوع حدث محفوظ غير متاح. استعد الوصول قبل التعديل.',legacy:'يستبدل الحفظ اختيار الأحداث السابق لهذا المستلم بالخيارات أدناه.'},
};
export function NotificationSubscriptions({scope,recipients,disabled}:Props){
  const t=useLocale().startsWith('ar')?messages.ar:messages.en;
  const [snapshot,setSnapshot]=useState<BindingSnapshot|null>(null),[types,setTypes]=useState<Array<{key:string;label:string}>>([]);
  const [selected,setSelected]=useState(''),[groupOpen,setGroupOpen]=useState(false),[eventTypes,setEventTypes]=useState<string[]>([]);
  const [status,setStatus]=useState<'loading'|'ready'|'error'|'denied'|'conflict'|'saved'>('loading'),[saving,setSaving]=useState(false);
  const generation=useRef(0),pending=useRef<SubscriptionWrite|null>(null);
  const visible=recipients.map(row=>`${row.id}:${row.channel}`).sort().join('|');
  const load=useCallback(async (next:'ready'|'conflict'='ready')=>{
    const gen=++generation.current;setSaving(false);setStatus('loading');setSnapshot(null);
    try{const value=await readSubscriptionSnapshot();if(gen!==generation.current)return;
      setSnapshot(value.bindings);setTypes(value.types);setSelected('');setEventTypes([]);setGroupOpen(false);setStatus(next);
    }catch(error){if(gen!==generation.current)return;setSnapshot(null);setStatus(String(error).includes('read:403')||String(error).includes('read:401')?'denied':'error');}
  },[]);
  useEffect(()=>{pending.current=null;if(disabled){generation.current++;setSnapshot(null);setStatus('loading');}else void load();return()=>{generation.current++;};},[scope,visible,disabled,load]);
  const available=recipients.filter(item=>snapshot?.recipients.some(row=>row.id===item.id&&!!row.i4Binding));
  const row=snapshot?.recipients.find(item=>item.id===selected),binding=row?.i4Binding;
  const missing=eventTypes.some(key=>!types.some(type=>type.key===key));
  function choose(id:string){pending.current=null;setSelected(id);const sub=snapshot?.recipients.find(item=>item.id===id)?.i4Binding?.subscriptions;
    setGroupOpen(sub?.groupOpen??false);setEventTypes(sub?.eventTypes??[]);setStatus('ready');}
  function update(next:SubscriptionWrite['subscriptions']){pending.current=null;setGroupOpen(next.groupOpen);setEventTypes(next.eventTypes);setStatus('ready');}
  async function save(){
    if(disabled||saving||!scope||!snapshot?.revision||!binding||!selected||missing)return;
    const gen=generation.current;
    let request=pending.current;
    if(!request){try{request={recipientId:selected,principalId:binding.principalId,consent:binding.consent,subscriptions:{groupOpen,eventTypes:[...eventTypes].sort()},expectedRevision:snapshot.revision,commandId:crypto.randomUUID()};pending.current=request;}catch{setStatus('error');return;}}
    setSaving(true);
    try{
      const result=await writeSubscription(request);if(gen!==generation.current)return;
      if(result.status===401||result.status===403){pending.current=null;setSnapshot(null);setStatus('denied');return;}
      if(result.status===409){pending.current=null;await load('conflict');return;}
      if(!result.ok)throw new Error('write unavailable');
      const receipt=await result.json() as {revision?:unknown};if(receipt.revision!==request.expectedRevision+1)throw new Error('invalid receipt');
      const fresh=await readSubscriptionSnapshot();if(gen!==generation.current)return;
      if(fresh.bindings.revision!==request.expectedRevision+1){pending.current=null;setSnapshot(fresh.bindings);setTypes(fresh.types);setSelected('');setStatus('conflict');return;}
      const confirmed=fresh.bindings.recipients.find(item=>item.id===request!.recipientId)?.i4Binding;
      if(confirmed?.principalId!==request.principalId||confirmed.consent!==request.consent||
        confirmed.subscriptions?.groupOpen!==request.subscriptions.groupOpen||JSON.stringify([...(confirmed.subscriptions?.eventTypes??[])].sort())!==JSON.stringify(request.subscriptions.eventTypes))throw new Error('unconfirmed');
      pending.current=null;setSnapshot(fresh.bindings);setTypes(fresh.types);setStatus('saved');
    }catch(error){if(gen===generation.current){if(String(error).includes('read:403')||String(error).includes('read:401')){pending.current=null;setSnapshot(null);setStatus('denied');}else setStatus('error');}}finally{if(gen===generation.current)setSaving(false);}
  }
  return <section className="space-y-3 rounded-md border p-4" aria-labelledby="notification-subscriptions-title">
    <h2 id="notification-subscriptions-title" className="font-semibold">{t.title}</h2><p className="text-muted-foreground text-sm">{t.description}</p>
    {status==='loading'?<p role="status">{t.loading}</p>:null}
    {status==='denied'?<p role="alert">{t.denied}</p>:null}
    {status==='error'?<div role="alert"><p>{t.unavailable}</p><button type="button" onClick={()=>pending.current?void save():void load()} disabled={saving||disabled}>{t.retry}</button></div>:null}
    {status==='conflict'?<p role="alert">{t.conflict}</p>:null}{status==='saved'?<p role="status">{t.saved}</p>:null}
    {snapshot&&available.length===0?<p>{t.unbound}</p>:null}
    {snapshot&&available.length>0?<><label className="grid gap-1">{t.recipient}<select value={selected} onChange={e=>choose(e.target.value)} disabled={disabled||saving||(status==='error'&&!!pending.current)}><option value="">—</option>{available.map(item=><option key={`${item.id}:${item.channel}`} value={item.id}>{item.label} ({item.channel==='email'?'Email':'WhatsApp'})</option>)}</select></label>
      {binding?<fieldset disabled={disabled||saving||(status==='error'&&!!pending.current)} className="space-y-2"><p className="text-sm">{t.legacy}</p>{binding.consent==='opted_out'?<p>{t.inactive}</p>:null}
        <label className="flex gap-2"><input type="checkbox" checked={groupOpen} onChange={e=>update({groupOpen:e.target.checked,eventTypes})}/>{t.group}</label>
        <p className="font-medium">{t.events}</p>{types.map(type=><label key={type.key} className="flex gap-2"><input type="checkbox" checked={eventTypes.includes(type.key)} onChange={e=>update({groupOpen,eventTypes:e.target.checked?[...eventTypes,type.key]:eventTypes.filter(key=>key!==type.key)})}/>{type.label}</label>)}
        {missing?<p role="alert">{t.missing}</p>:null}<button type="button" disabled={missing} onClick={()=>void save()}>{t.save}</button></fieldset>:null}</>:null}
  </section>;
}
