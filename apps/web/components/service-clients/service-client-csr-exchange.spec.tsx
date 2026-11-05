/** @jest-environment jsdom */
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {ServiceClientCsrExchange} from './service-client-csr-exchange';
import {requestJson} from '@/lib/ops-console-request';
import {downloadTextFile} from '@/lib/download-file';
import type {BootstrapBundle,ServiceClientSummary} from '@/lib/service-clients';
jest.mock('react',()=>jest.requireActual(require.resolve('react',{paths:[require.resolve('react-dom')]})));
jest.mock('react/jsx-runtime',()=>jest.requireActual(require.resolve('react/jsx-runtime',{paths:[require.resolve('react-dom')]})));
jest.mock('next-intl',()=>({useTranslations:()=>(key:string)=>key}));
jest.mock('next-auth/react',()=>({useSession:()=>({data:{tenant:'tenant-a'}})}));
let mockScope:string|null='tenant-a/admin-a/epoch-a';
jest.mock('@/hooks/use-authenticated-scope',()=>({useAuthenticatedScope:()=>mockScope}));
jest.mock('@/lib/ops-console-request',()=>({requestJson:jest.fn()}));
jest.mock('@/lib/download-file',()=>({downloadTextFile:jest.fn()}));
const bundle:BootstrapBundle={clientId:'client-a',bootstrapToken:'DO-NOT-EXPORT',expiresAt:'2099-01-01T00:00:00Z',caCertificatePem:'PUBLIC-CA',caCertificateFingerprint:'ca',bootstrapEndpoint:'https://staging.veyviz.com/api/service-clients/bootstrap-cert',rotateEndpoint:'https://ingest-staging.veyviz.com/api/service-clients/rotate-cert'};
const client:Pick<ServiceClientSummary,'clientId'|'adminStatus'>={clientId:'client-a',adminStatus:'active'};
const publicCertificate={version:1,tenantId:'tenant-a',clientId:'client-a',csrSha256:'a'.repeat(64),certificatePem:'-----BEGIN CERTIFICATE-----\nUFVCTElD\n-----END CERTIFICATE-----',certificateChainPem:['-----BEGIN CERTIFICATE-----\nQ0E=\n-----END CERTIFICATE-----'],fingerprint:'b'.repeat(64),validFrom:'2026-11-05T00:00:00Z',validTo:'2026-11-06T00:00:00Z'};
let root:Root,host:HTMLDivElement;
beforeEach(async()=>{
  jest.clearAllMocks();mockScope='tenant-a/admin-a/epoch-a';(globalThis as typeof globalThis&{IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
  await act(async()=>{root.render(<ServiceClientCsrExchange bundle={bundle} client={client}/>);});
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
async function pasteAndSubmit(){
  const area=host.querySelector('textarea')!;
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(area,'-----BEGIN CERTIFICATE REQUEST-----\nQUJDRA==\n-----END CERTIFICATE REQUEST-----');area.dispatchEvent(new Event('input',{bubbles:true}));});
  await act(async()=>{host.querySelector('button')!.click();});
}
it('visible public CSR action submits current memory token and exports only public result',async()=>{
  (requestJson as jest.Mock).mockResolvedValue({data:publicCertificate});await pasteAndSubmit();
  expect(requestJson).toHaveBeenCalledWith('/web-api/service-clients/bootstrap-cert',expect.objectContaining({headers:expect.objectContaining({'x-veyviz-auth-scope':mockScope})}));
  await act(async()=>host.querySelector('button')!.click());const exported=JSON.parse((downloadTextFile as jest.Mock).mock.calls[0][1]);
  expect(exported).toEqual({data:publicCertificate});expect(JSON.stringify(exported)).not.toContain(bundle.bootstrapToken);
});
it.each(['tenant-b/admin-a/epoch-a','tenant-a/admin-a/epoch-b',null])('discards late response after scope changes to %s',async scope=>{
  let finish:(value:unknown)=>void=()=>{};(requestJson as jest.Mock).mockReturnValue(new Promise(resolve=>{finish=resolve;}));
  await pasteAndSubmit();mockScope=scope;await act(async()=>root.render(<ServiceClientCsrExchange bundle={bundle} client={client}/>));
  await act(async()=>finish({data:publicCertificate}));expect(host.textContent).not.toContain('issued');expect(downloadTextFile).not.toHaveBeenCalled();
});
it('discards pending response when current client is blocked',async()=>{
  let finish:(value:unknown)=>void=()=>{};(requestJson as jest.Mock).mockReturnValue(new Promise(resolve=>{finish=resolve;}));await pasteAndSubmit();
  await act(async()=>root.render(<ServiceClientCsrExchange bundle={bundle} client={{...client,adminStatus:'bootstrap_blocked'}}/>));await act(async()=>finish({data:publicCertificate}));expect(host.querySelector('button')?.disabled).toBe(true);expect(downloadTextFile).not.toHaveBeenCalled();
});
it('rejects a foreign certificate reply and an envelope carrying credential fields',async()=>{
  (requestJson as jest.Mock).mockResolvedValue({data:{...publicCertificate,tenantId:'foreign'}});await pasteAndSubmit();expect(host.querySelector('[role="alert"]')).not.toBeNull();expect(downloadTextFile).not.toHaveBeenCalled();
  (requestJson as jest.Mock).mockResolvedValue({data:{...publicCertificate,bootstrapToken:'MUST-NOT-EXPORT'}});await act(async()=>host.querySelector('button')!.click());expect(downloadTextFile).not.toHaveBeenCalled();
});
