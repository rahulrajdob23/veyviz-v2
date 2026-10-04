jest.mock('@/lib/auth/request-auth',()=>({requireRequestAuth:jest.fn()}));
jest.mock('@/app/web-api/request-guards',()=>({guardMutationRequest:jest.fn(async()=>null)}));
jest.mock('@/lib/server/upstream-policy',()=>({resolveCoreApiBase:()=> 'https://api-gateway-core:3443'}));
jest.mock('@/app/web-api/locale',()=>({withLocaleHeaders:(_:Request,headers:Record<string,string>)=>headers}));
import {NextRequest,NextResponse} from 'next/server';
import {requireRequestAuth} from '@/lib/auth/request-auth';
import {guardMutationRequest} from '@/app/web-api/request-guards';
import {POST} from './route';

describe('Reports run BFF chosen timezone',()=>{
 const nativeFetch=global.fetch;
 const request=(body:unknown)=>new NextRequest('https://hub.localtest.me/web-api/reports/run',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 beforeEach(()=>{(requireRequestAuth as jest.Mock).mockResolvedValue({accessToken:'fixture-token'});global.fetch=jest.fn().mockResolvedValue(new Response(JSON.stringify({reportId:'fixture-run'}),{status:201,headers:{'content-type':'application/json'}}));});
 afterEach(()=>{global.fetch=nativeFetch;jest.clearAllMocks();});
 it('forwards chosen valid timezone and the same preview key/site/window without introducing scope authority',async()=>{
  const body={timezone:' America/New_York ',idempotencyKey:'preview-123',site:'siteA',windowMs:3600000,email:true};
  const response=await POST(request(body));expect(response.status).toBe(201);
  expect(global.fetch).toHaveBeenCalledWith('https://api-gateway-core:3443/api/reports/run',expect.objectContaining({method:'POST',headers:expect.objectContaining({Authorization:'Bearer fixture-token'})}));
  expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual({...body,timezone:'America/New_York'});
 });
 it.each(['Invalid/Nowhere','',['UTC'],'a'.repeat(121)])('refuses invalid chosen timezone %p before owner I/O',async timezone=>{
  expect((await POST(request({timezone}))).status).toBe(400);expect(global.fetch).not.toHaveBeenCalled();
 });
 it('keeps absent timezone compatible and still rejects unrelated run selectors',async()=>{
  const response=await POST(request({site:'siteA'}));expect(response.status).toBe(201);
  expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual({site:'siteA'});
  (global.fetch as jest.Mock).mockClear();expect((await POST(request({site:'siteA',reportRunId:'guessed'}))).status).toBe(400);expect(global.fetch).not.toHaveBeenCalled();
 });
 it('retains authentication and mutation refusals before parsing/forwarding',async()=>{
  (requireRequestAuth as jest.Mock).mockResolvedValueOnce(NextResponse.json({error:'Unauthorized'},{status:401}));expect((await POST(request({timezone:'UTC'}))).status).toBe(401);
  (guardMutationRequest as jest.Mock).mockResolvedValueOnce(NextResponse.json({error:'Forbidden'},{status:403}));expect((await POST(request({timezone:'UTC'}))).status).toBe(403);expect(global.fetch).not.toHaveBeenCalled();
 });
});
