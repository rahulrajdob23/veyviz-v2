/** @jest-environment jsdom */
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {ResponsePolicyCameraWorkspace} from './response-policy-camera-workspace';
import {authenticatedFetch} from '@/lib/authenticated-fetch';
jest.mock('react',()=>jest.requireActual(require.resolve('react',{paths:[require.resolve('react-dom')]})));
jest.mock('react/jsx-runtime',()=>jest.requireActual(require.resolve('react/jsx-runtime',{paths:[require.resolve('react-dom')]})));
jest.mock('next-intl',()=>({useLocale:()=> 'en'}));
jest.mock('next-auth/react',()=>({useSession:()=>({status:'authenticated',data:{tenant:'tenant'}})}));
jest.mock('@/hooks/use-authenticated-scope',()=>({useAuthenticatedScope:()=> 'scope'}));
jest.mock('@/hooks/use-effective-access',()=>({useEffectiveAccess:()=>({loading:false,error:null,access:{roles:['viewer'],permissions:['alerts.response_policies.read']}})}));
jest.mock('@/lib/authenticated-fetch',()=>({authenticatedFetch:jest.fn()}));
jest.mock('./response-policy-workspace',()=>({ResponsePolicyWorkspace:({createChoices}:{createChoices:unknown[]})=><p>Drawing choices: {createChoices.length}</p>}));
it('mounts the confirmed Drawing with the actual owner-shaped empty external-source catalog',async()=>{
 const data={camera:{registryId:'camera',name:'Entrance',siteId:'site'},drawings:[{geometryId:'drawing',geometryRevisionId:'revision',geometryHash:'hash',calibrationVersion:4,name:'Entrance',rules:[]}],externalSources:[]};
 jest.mocked(authenticatedFetch).mockResolvedValue({ok:true,json:async()=>({data,runtimeAvailable:false})} as Response);
 const host=document.createElement('div'),root=createRoot(host);
 try{await act(async()=>{root.render(<ResponsePolicyCameraWorkspace registryId="camera" selectedGeometryId="drawing" selectedCalibrationVersion={4} geometryConfirmed/>);for(let i=0;i<8;i++)await Promise.resolve();});
 expect(host.textContent).toContain('Drawing choices: 0');expect(host.textContent).not.toContain('choices are unavailable');}
 finally{await act(async()=>root.unmount());}
});
