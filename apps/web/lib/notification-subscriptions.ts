import { z } from 'zod';

const subscription = z.object({ groupOpen: z.boolean(), eventTypes: z.array(z.string().min(1).max(64).regex(/^[a-z0-9_\-:.]+$/i)).max(100).refine(value=>new Set(value).size===value.length) }).strict();
const binding = z.object({ principalId: z.string().min(1).max(160), consent: z.enum(['opted_in','opted_out']), subscriptions: subscription.optional() }).strict();
const response = z.object({ revision: z.number().int().safe().positive().nullable(), recipients: z.array(z.object({ id: z.string().min(1).max(160), i4Binding: binding.optional() }).strict()).max(1000) }).strict();
export type SubscriptionSettings = z.infer<typeof subscription>;
export type BindingSnapshot = z.infer<typeof response>;
export type SubscriptionWrite = {recipientId:string;principalId:string;consent:'opted_in'|'opted_out';subscriptions:SubscriptionSettings;expectedRevision:number;commandId:string};
export function parseBindings(value:unknown):BindingSnapshot {
  const parsed=response.parse(value);
  if(new Set(parsed.recipients.map(row=>row.id)).size!==parsed.recipients.length || (parsed.revision===null && parsed.recipients.length)) throw new Error('invalid recipient snapshot');
  return parsed;
}
export function parseEventTypes(value:unknown):Array<{key:string;label:string}> {
  const data=Array.isArray(value)?value:(value&&typeof value==='object'?(value as {data?:unknown;items?:unknown}).data??(value as {items?:unknown}).items:undefined);
  if(!Array.isArray(data)||data.length>1000)throw new Error('types unavailable');
  const byKey=new Map<string,string>();
  for(const item of data){
    if(!item||typeof item!=='object')throw new Error('invalid type');
    const row=item as {key?:unknown;label?:unknown;enabled?:unknown};
    if(typeof row.key!=='string'||!/^[a-z0-9_\-:.]{1,64}$/i.test(row.key)||typeof row.label!=='string'||!row.label.trim())throw new Error('invalid type');
    if(row.enabled===false)continue;
    const label=row.label.trim();if(byKey.has(row.key)&&byKey.get(row.key)!==label)throw new Error('ambiguous type');byKey.set(row.key,label);
  }
  return [...byKey].map(([key,label])=>({key,label})).sort((a,b)=>a.label.localeCompare(b.label));
}
export async function readSubscriptionSnapshot(signal?:AbortSignal) {
  const [bindings,types]=await Promise.all([
    fetch('/web-api/alerts/notification-routing/i4-binding',{cache:'no-store',signal}),
    fetch('/web-api/alert-types',{cache:'no-store',signal}),
  ]);
  if(!bindings.ok||!types.ok)throw new Error(`read:${!bindings.ok?bindings.status:types.status}`);
  return {bindings:parseBindings(await bindings.json()),types:parseEventTypes(await types.json())};
}
export async function writeSubscription(body:SubscriptionWrite) {
  return fetch('/web-api/alerts/notification-routing/i4-binding',{method:'PUT',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
}
