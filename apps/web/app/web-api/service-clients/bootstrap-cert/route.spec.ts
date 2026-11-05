jest.mock('@/lib/auth/request-auth',()=>({requireRequestAuth:jest.fn()}));
jest.mock('@/app/web-api/request-guards',()=>({guardMutationRequest:jest.fn()}));
jest.mock('../_shared',()=>({proxyServiceClientsRequest:jest.fn()}));
jest.mock('node:crypto',()=>({...jest.requireActual('node:crypto'),X509Certificate:jest.fn()}));
import {X509Certificate} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server';
import {POST} from './route';
import {requireRequestAuth} from '@/lib/auth/request-auth';
import {guardMutationRequest} from '@/app/web-api/request-guards';
import {proxyServiceClientsRequest} from '../_shared';

// HTTP/session/issuer boundaries are synthetic; this fixture never issues a certificate.
const actor={subject:'admin-a',tenant:'tenant-a',roles:['admin'],accessToken:'private-session',token:{sessionHandle:'epoch-a'}};
const input={clientId:'client-a',bootstrapToken:'private-one-time-code',csr:'-----BEGIN CERTIFICATE REQUEST-----\nQUJDRA==\n-----END CERTIFICATE REQUEST-----'};
const client={tenantId:'tenant-a',clientId:'client-a',adminStatus:'active'};
const issued={tenantId:'tenant-a',clientId:'client-a',certificatePem:'-----BEGIN CERTIFICATE-----\nUFVCTElD\n-----END CERTIFICATE-----',certificateChainPem:['-----BEGIN CERTIFICATE-----\nUFVCTElDQ0E=\n-----END CERTIFICATE-----'],bootstrapToken:'MUST-NOT-RETURN'};
const request=(body:unknown=input)=>new NextRequest('https://staging.veyviz.com/web-api/service-clients/bootstrap-cert',{method:'POST',headers:{origin:'https://staging.veyviz.com',host:'staging.veyviz.com','content-type':'application/json',authorization:'Bearer caller-override'},body:JSON.stringify(body)});
const response=(data:unknown,status=200)=>NextResponse.json({data},{status});
beforeEach(()=>{
  jest.resetAllMocks();(requireRequestAuth as jest.Mock).mockResolvedValue(actor);(guardMutationRequest as jest.Mock).mockResolvedValue(null);
  (proxyServiceClientsRequest as jest.Mock).mockResolvedValueOnce(response(client)).mockResolvedValueOnce(response(issued,201))
    .mockResolvedValueOnce(response({...client,certificateSummary:{status:'active',fingerprint:'ab'.repeat(32)}}));
  (X509Certificate as unknown as jest.Mock).mockImplementation(()=>({subjectAltName:'URI:urn:veyviz:service-client:tenant-a:client-a',ca:false,fingerprint256:'ab'.repeat(32),validFrom:'2026-11-05T00:00:00Z',validTo:'2026-11-06T00:00:00Z'}));
});
it('checks canonical configuration permission then exchanges under session tenant and projects public fields only',async()=>{
  const result=await POST(request());expect(result.status).toBe(201);const body=await result.json();
  expect(Object.keys(body.data).sort()).toEqual(['certificateChainPem','certificatePem','clientId','csrSha256','fingerprint','tenantId','validFrom','validTo','version']);
  expect(JSON.stringify(body)).not.toMatch(/private|bootstrapToken|accessToken/);expect(result.headers.get('cache-control')).toBe('no-store');
  const calls=(proxyServiceClientsRequest as jest.Mock).mock.calls;
  expect(calls[0][1]).toBe('service-clients/client-a');expect(calls[0][0].method).toBe('GET');
  expect(calls[0][0].headers.get('authorization')).toBe('Bearer private-session');
  expect(calls[1][1]).toBe('service-clients/bootstrap-cert');expect(await calls[1][0].json()).toEqual({...input,tenantId:'tenant-a'});
});
it('requires the actual session and admin, despite a supplied bearer',async()=>{
  (requireRequestAuth as jest.Mock).mockResolvedValueOnce(response({},401));expect((await POST(request())).status).toBe(401);expect(proxyServiceClientsRequest).not.toHaveBeenCalled();
  (requireRequestAuth as jest.Mock).mockResolvedValueOnce({...actor,roles:['viewer']});expect((await POST(request())).status).toBe(403);
});
it('honors CSRF rejection before owner calls',async()=>{
  (guardMutationRequest as jest.Mock).mockResolvedValueOnce(response({},403));expect((await POST(request())).status).toBe(403);expect(proxyServiceClientsRequest).not.toHaveBeenCalled();
});
it.each([{...input,tenantId:'foreign'},{...input,csr:'-----BEGIN PRIVATE KEY-----\nSECRET'},{...input,deviceId:'device-a'}])('rejects foreign/body identity or private-key material',async body=>{
  expect((await POST(request(body))).status).toBe(400);expect(proxyServiceClientsRequest).not.toHaveBeenCalled();
});
it('does not exchange after configuration permission is withdrawn',async()=>{
  (proxyServiceClientsRequest as jest.Mock).mockReset().mockResolvedValueOnce(response({},403));expect((await POST(request())).status).toBe(403);expect(proxyServiceClientsRequest).toHaveBeenCalledTimes(1);
});
it.each([{...client,tenantId:'foreign'},{...client,adminStatus:'bootstrap_blocked'},{...client,certificateSummary:{status:'active'}}])('holds current foreign, blocked or already certified client',async current=>{
  (proxyServiceClientsRequest as jest.Mock).mockReset().mockResolvedValueOnce(response(current));expect((await POST(request())).status).toBe(409);expect(proxyServiceClientsRequest).toHaveBeenCalledTimes(1);
});
it('holds an epoch change before exchange',async()=>{
  (requireRequestAuth as jest.Mock).mockReset().mockResolvedValueOnce(actor).mockResolvedValueOnce({...actor,token:{sessionHandle:'epoch-b'}});
  expect((await POST(request())).status).toBe(409);expect(proxyServiceClientsRequest).toHaveBeenCalledTimes(1);
});
it('never returns foreign or device identity certificate',async()=>{
  (X509Certificate as unknown as jest.Mock).mockImplementation(()=>({subjectAltName:'URI:urn:veyviz:device:tenant-a:client-a',ca:false}));expect((await POST(request())).status).toBe(502);
});
it('holds expired/replayed bootstrap token owner rejection without echoing its response',async()=>{
  (proxyServiceClientsRequest as jest.Mock).mockReset().mockResolvedValueOnce(response(client)).mockResolvedValueOnce(response({bootstrapToken:input.bootstrapToken},400));
  const result=await POST(request());expect(result.status).toBe(400);expect(await result.text()).not.toContain(input.bootstrapToken);
});
it('holds a late epoch change after issuance, requiring inventory reconciliation',async()=>{
  (requireRequestAuth as jest.Mock).mockReset().mockResolvedValueOnce(actor).mockResolvedValueOnce(actor).mockResolvedValueOnce({...actor,tenant:'foreign'});
  expect((await POST(request())).status).toBe(409);
});
it('holds certificate revocation during the exchange instead of exporting a stale certificate',async()=>{
  (proxyServiceClientsRequest as jest.Mock).mockReset().mockResolvedValueOnce(response(client)).mockResolvedValueOnce(response(issued,201))
    .mockResolvedValueOnce(response({...client,certificateSummary:{status:'revoked',fingerprint:'ab'.repeat(32)}}));
  expect((await POST(request())).status).toBe(409);
});
