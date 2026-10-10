jest.mock('@/lib/auth/request-auth',()=>({requireRequestAuth:jest.fn()}));
jest.mock('@/app/web-api/pwa-replay-audit',()=>({requireTenantScopedCaller:jest.fn(),recordPwaReplayAudit:jest.fn()}));
jest.mock('@/app/web-api/request-guards',()=>({guardMutationRequest:jest.fn(async()=>null)}));
jest.mock('@/lib/server/upstream-policy',()=>({resolveCoreApiBase:()=> 'https://api-gateway-core:3443'}));
jest.mock('@/app/web-api/locale',()=>({withLocaleHeaders:(_:Request,headers:Record<string,string>)=>headers}));
import {NextRequest} from 'next/server';
import {requireTenantScopedCaller} from '@/app/web-api/pwa-replay-audit';
import {GET,PUT} from './route';

describe('Reports recipient upstream refusals',()=>{
 const nativeFetch=global.fetch;
 beforeEach(()=>{(requireTenantScopedCaller as jest.Mock).mockResolvedValue({accessToken:'fixture-token',tenantId:'owned',actorId:'actor'});global.fetch=jest.fn();});
 afterEach(()=>{global.fetch=nativeFetch;jest.clearAllMocks();});
 it.each(['application/problem+json','application/json'])('keeps GET and PUT %s denial bytes structured and private',async contentType=>{
  const body=JSON.stringify({type:'about:blank',title:'Forbidden',status:403});
  for(const method of ['GET','PUT']){
   (global.fetch as jest.Mock).mockResolvedValueOnce(new Response(body,{status:403,headers:{'content-type':contentType}}));
   const req=new NextRequest('https://hub.localtest.me/web-api/reports/recipients',{method,...(method==='PUT'?{body:'{"emails":[]}'}:{})});
   const response=await(method==='GET'?GET(req):PUT(req));
   expect(response.status).toBe(403);expect(response.headers.get('content-type')).toBe(contentType);
   expect(response.headers.get('cache-control')).toBe('no-store');expect(await response.text()).toBe(body);
  }
 });
 it('keeps supported recipient normalization on successful responses',async()=>{
  (global.fetch as jest.Mock).mockResolvedValueOnce(new Response(JSON.stringify({emails:[' Owner@Example.com ','invalid'],delivery:{email:{enabled:true,recipientSites:[{email:'owner@example.com',siteIds:['owned']},{email:'other@example.com',siteIds:['other']}]}}}),{headers:{'content-type':'application/json'}}));
  const response=await GET(new NextRequest('https://hub.localtest.me/web-api/reports/recipients'));
  expect(await response.json()).toEqual({emails:['owner@example.com'],delivery:{email:{enabled:true,recipientSites:[{email:'owner@example.com',siteIds:['owned']}]}}});
 });
});
