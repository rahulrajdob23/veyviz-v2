import {createHash,X509Certificate} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server';
import {requireRequestAuth} from '@/lib/auth/request-auth';
import {AUTHENTICATED_SCOPE_HEADER} from '@/lib/authenticated-scope';
import {guardMutationRequest} from '@/app/web-api/request-guards';
import {PublicServiceClientCertificateSchema,ServiceClientPublicCsrSchema} from '@/lib/service-client-csr';
import {proxyServiceClientsRequest} from '../_shared';

export const dynamic='force-dynamic';
const reply=(error:string,status:number)=>NextResponse.json({error},{status,headers:{'cache-control':'no-store'}});
export async function POST(req:NextRequest){
  const denied=await guardMutationRequest(req);if(denied)return denied;
  if(!req.headers.get('origin'))return reply('Browser origin required',403);
  if(req.nextUrl.search)return reply('Query parameters are not allowed',400);
  // This browser enrollment route accepts the current session, never a caller-supplied bearer.
  const auth=await requireRequestAuth(req);if(auth instanceof NextResponse)return auth;
  if(!auth.tenant||!auth.subject||!auth.roles.includes('admin')||typeof auth.token.sessionHandle!=='string'||!auth.token.sessionHandle)return reply('Forbidden',403);
  let body:unknown;try{body=await req.json();}catch{return reply('Invalid public CSR',400);}
  const parsed=ServiceClientPublicCsrSchema.safeParse(body);if(!parsed.success)return reply('Invalid public CSR',400);
  const input=parsed.data;
  const headers=new Headers(req.headers);headers.set('authorization',`Bearer ${auth.accessToken}`);
  headers.delete(AUTHENTICATED_SCOPE_HEADER);headers.delete('cookie');headers.delete('content-length');
  // GET :clientId is the existing canonical admin + topology.service_identity.configure guard.
  const current=await proxyServiceClientsRequest(new NextRequest(req.url,{method:'GET',headers}),`service-clients/${encodeURIComponent(input.clientId)}`);
  if(!current.ok)return reply('Current service-client configuration authority required',current.status);
  let client:Record<string,unknown>;try{const data=await current.json();client=data.data;}catch{return reply('Current client unavailable',502);}
  if(!client||client.clientId!==input.clientId||client.tenantId!==auth.tenant||client.adminStatus!=='active')return reply('Current client unavailable',409);
  if((client.certificateSummary as {status?:string}|undefined)?.status==='active')return reply('Client already has an active certificate',409);
  const fresh=await requireRequestAuth(req);if(fresh instanceof NextResponse)return fresh;
  if(fresh.tenant!==auth.tenant||fresh.subject!==auth.subject||fresh.token.sessionHandle!==auth.token.sessionHandle||!fresh.roles.includes('admin'))return reply('Session changed',409);
  headers.set('authorization',`Bearer ${fresh.accessToken}`);headers.set('content-type','application/json');
  const issued=await proxyServiceClientsRequest(new NextRequest(req.url,{method:'POST',headers,body:JSON.stringify({...input,tenantId:auth.tenant})}),'service-clients/bootstrap-cert');
  if(!issued.ok)return reply('Certificate exchange was not confirmed',issued.status);
  try{
    const raw=await issued.json(),data=raw.data;
    if(data?.tenantId!==auth.tenant||data?.clientId!==input.clientId)throw new Error('scope');
    const certificate=new X509Certificate(data.certificatePem);
    const identities=(certificate.subjectAltName??'').split(/,\s*/).filter(value=>/^URI:urn:veyviz:(device|service-client):/.test(value));
    if(identities.length!==1||identities[0]!==`URI:urn:veyviz:service-client:${auth.tenant}:${input.clientId}`||certificate.ca)throw new Error('identity');
    const publicResult=PublicServiceClientCertificateSchema.parse({version:1,tenantId:auth.tenant,clientId:input.clientId,
      csrSha256:createHash('sha256').update(input.csr+'\n').digest('hex'),certificatePem:data.certificatePem,certificateChainPem:data.certificateChainPem,
      fingerprint:certificate.fingerprint256.replaceAll(':','').toLowerCase(),validFrom:new Date(certificate.validFrom).toISOString(),validTo:new Date(certificate.validTo).toISOString()});
    const confirmed=await proxyServiceClientsRequest(new NextRequest(req.url,{method:'GET',headers}),`service-clients/${encodeURIComponent(input.clientId)}`);
    if(!confirmed.ok)return reply('Current certificate unavailable; reload certificate inventory',409);
    const latest=(await confirmed.json()).data;
    if(latest?.clientId!==input.clientId||latest?.tenantId!==auth.tenant||latest?.adminStatus!=='active'||latest?.certificateSummary?.status!=='active'||
      latest.certificateSummary.fingerprint?.replaceAll(':','').toLowerCase()!==publicResult.fingerprint)return reply('Current certificate changed; reload certificate inventory',409);
    const final=await requireRequestAuth(req);if(final instanceof NextResponse)return final;
    if(final.tenant!==auth.tenant||final.subject!==auth.subject||final.token.sessionHandle!==auth.token.sessionHandle||!final.roles.includes('admin'))return reply('Session changed; reload certificate inventory',409);
    return NextResponse.json({data:publicResult},{status:201,headers:{'cache-control':'no-store'}});
  }catch{return reply('Certificate exchange was not confirmed; reload certificate inventory',502);}
}
