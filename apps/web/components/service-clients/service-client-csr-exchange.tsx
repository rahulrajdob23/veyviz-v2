'use client';
import * as React from 'react';
import {useSession} from 'next-auth/react';
import {useTranslations} from 'next-intl';
import {Button} from '@/components/ui/button';
import {Textarea} from '@/components/ui/textarea';
import {Label} from '@/components/ui/label';
import {useAuthenticatedScope} from '@/hooks/use-authenticated-scope';
import {AUTHENTICATED_SCOPE_HEADER} from '@/lib/authenticated-scope';
import {downloadTextFile} from '@/lib/download-file';
import {requestJson} from '@/lib/ops-console-request';
import type {BootstrapBundle,ServiceClientSummary} from '@/lib/service-clients';
import {PublicServiceClientCertificateSchema,ServiceClientPublicCsrSchema,type PublicServiceClientCertificate} from '@/lib/service-client-csr';

export function ServiceClientCsrExchange({bundle,client}:{bundle:BootstrapBundle;client:Pick<ServiceClientSummary,'clientId'|'adminStatus'>}){
  const t=useTranslations('settings.serviceClients.csrExchange'),scope=useAuthenticatedScope(),{data:session}=useSession();
  const [csr,setCsr]=React.useState(''),[saving,setSaving]=React.useState(false),[failed,setFailed]=React.useState(false);
  const [result,setResult]=React.useState<PublicServiceClientCertificate|null>(null);
  const issuedFor=React.useRef<{bundle:BootstrapBundle;scope:string}|null>(null);
  const current=React.useRef({bundle,scope,client});current.current={bundle,scope,client};
  const controller=React.useRef<AbortController|null>(null);
  React.useEffect(()=>()=>{controller.current?.abort();},[]);
  React.useEffect(()=>{controller.current?.abort();setResult(null);setCsr('');setSaving(false);setFailed(false);},[scope,bundle,client.clientId,client.adminStatus]);
  const exchange=async()=>{
    const tenantId=session?.tenant,requestScope=scope,requestBundle=bundle;
    if(!tenantId||!requestScope||client.clientId!==bundle.clientId||client.adminStatus!=='active'||!Number.isFinite(Date.parse(bundle.expiresAt))||Date.parse(bundle.expiresAt)<=Date.now()){setFailed(true);return;}
    const parsed=ServiceClientPublicCsrSchema.safeParse({clientId:client.clientId,bootstrapToken:bundle.bootstrapToken,csr});
    if(!parsed.success){setFailed(true);return;}
    const abort=new AbortController();controller.current?.abort();controller.current=abort;setSaving(true);setFailed(false);
    try{
      const response=await requestJson<{data:unknown}>('/web-api/service-clients/bootstrap-cert',{method:'POST',signal:abort.signal,
        headers:{'Content-Type':'application/json',[AUTHENTICATED_SCOPE_HEADER]:requestScope},body:JSON.stringify(parsed.data)});
      const certificate=PublicServiceClientCertificateSchema.parse(response.data);
      if(abort.signal.aborted||current.current.bundle!==requestBundle||current.current.scope!==requestScope||current.current.client.adminStatus!=='active')return;
      if(certificate.clientId!==requestBundle.clientId||certificate.tenantId!==tenantId||Date.parse(requestBundle.expiresAt)<=Date.now())throw new Error('changed');
      issuedFor.current={bundle:requestBundle,scope:requestScope};setResult(certificate);setCsr('');
    }catch{if(!abort.signal.aborted&&current.current.bundle===requestBundle&&current.current.scope===requestScope)setFailed(true);}
    finally{if(controller.current===abort)setSaving(false);}
  };
  const currentResult=result&&issuedFor.current?.scope===scope&&issuedFor.current?.bundle===bundle&&client.adminStatus==='active'?result:null;
  return <section className="space-y-3 rounded-xl border p-4" aria-label={t('title')}>
    <h3 className="font-medium">{t('title')}</h3><p className="text-sm text-muted-foreground">{t('description')}</p>
    {currentResult?<><p role="status">{t('issued')}</p><code className="block break-all text-xs">{currentResult.fingerprint}</code>
      <Button type="button" onClick={()=>downloadTextFile(`${currentResult.clientId}-public-certificate.json`,JSON.stringify({data:currentResult},null,2),'application/json')}>{t('download')}</Button></>:
      <><Label htmlFor="service-client-public-csr">{t('csr')}</Label><Textarea id="service-client-public-csr" value={csr} maxLength={65536} onChange={event=>setCsr(event.target.value)} disabled={saving}/>
      <Button type="button" onClick={exchange} disabled={saving||!scope||!csr.trim()||client.adminStatus!=='active'}>{saving?t('issuing'):t('exchange')}</Button></>}
    {failed&&<p role="alert">{t('failed')}</p>}
  </section>;
}
