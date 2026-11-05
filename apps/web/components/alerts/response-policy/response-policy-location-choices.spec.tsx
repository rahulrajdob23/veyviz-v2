/** @jest-environment jsdom */
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import type {PolicyLocationV1} from '@veyviz/contracts/dist/policy-location-v1';
import {ResponsePolicyLocationChoices} from './response-policy-location-choices';
import {listPolicyCameras,readPolicyCatalog,PolicyRequestError,type ResponsePolicyCatalog} from './response-policy-client';
import {readPolicyLocation,currentPolicyLocation,savePolicyLocation,type PolicyLocationSave} from './response-policy-locations-client';
jest.mock('react',()=>jest.requireActual(require.resolve('react',{paths:[require.resolve('react-dom')]})));
jest.mock('react/jsx-runtime',()=>jest.requireActual(require.resolve('react/jsx-runtime',{paths:[require.resolve('react-dom')]})));
jest.mock('./response-policy-client',()=>({listPolicyCameras:jest.fn(),readPolicyCatalog:jest.fn(),PolicyRequestError:class extends Error{constructor(public status:number){super('Request failed');}}}));
jest.mock('./response-policy-locations-client',()=>({readPolicyLocation:jest.fn(),currentPolicyLocation:jest.fn(),savePolicyLocation:jest.fn()}));

const catalog=(registryId:string):ResponsePolicyCatalog=>({camera:{registryId,name:`Camera ${registryId}`,siteId:'site'},drawings:[{geometryId:`drawing-${registryId}`,
  geometryRevisionId:`geometry-${registryId}-rev`,geometryHash:`owner-hash-${registryId}`,calibrationVersion:4,name:`Drawing ${registryId}`,rules:[]}]});
const anchor=catalog('a'),other=catalog('b');
const members=(catalogs:ResponsePolicyCatalog[])=>catalogs.map(value=>({registryId:value.camera.registryId,geometryId:value.drawings[0].geometryId,
  geometryRevisionId:value.drawings[0].geometryRevisionId,geometryHash:value.drawings[0].geometryHash,calibrationVersion:value.drawings[0].calibrationVersion}));
const location=(catalogs=[anchor,other]):PolicyLocationV1=>({version:1,tenantId:'tenant',locationId:'owner-location',siteId:'site',name:'East Exit',enabled:true,members:members(catalogs),
  revision:7,revisionId:'owner-revision-7',payloadHash:'a'.repeat(64),createdBy:'operator',createdAt:'2026-11-05T00:00:00Z'});
const saved=(body:PolicyLocationSave):PolicyLocationV1=>({version:1,tenantId:'tenant',...body.definition,revision:body.expectedRevision+1,revisionId:`owner-revision-${body.expectedRevision+1}`,
  payloadHash:'a'.repeat(64),createdBy:'operator',createdAt:'2026-11-05T00:00:00Z'});
let host:HTMLDivElement,root:Root,onSelection:jest.Mock,currentLocation:PolicyLocationV1,uuid:number;
const oldUuid=Object.getOwnPropertyDescriptor(globalThis.crypto,'randomUUID');
const props=()=>({scope:'scope',tenantId:'tenant',siteId:'site',anchorCatalog:anchor,authority:'A',canEdit:true,references:[],onSelection});
const button=(text:string)=>{const value=Array.from(host.querySelectorAll('button')).find(item=>item.textContent===text);if(!value)throw new Error(`Missing button ${text}`);return value;};
const control=(text:string)=>{const value=Array.from(host.querySelectorAll('label')).find(item=>item.firstChild?.textContent?.trim()===text)?.querySelector('input,select');if(!value)throw new Error(`Missing control ${text}`);return value as HTMLInputElement|HTMLSelectElement;};
async function input(text:string,value:string){await act(async()=>{const target=control(text) as HTMLInputElement;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(target,value);target.dispatchEvent(new Event('input',{bubbles:true}));});}
async function choose(text:string,value:string){await act(async()=>{const target=control(text) as HTMLSelectElement;target.value=value;target.dispatchEvent(new Event('change',{bubbles:true}));});}
async function click(text:string){await act(async()=>{button(text).click();await Promise.resolve();});}
async function load(){await input('Location ID','owner-location');await click('Load named location');}
beforeEach(()=>{
  (globalThis as typeof globalThis&{IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  host=document.createElement('div');root=createRoot(host);onSelection=jest.fn();currentLocation=location();uuid=0;
  Object.defineProperty(globalThis.crypto,'randomUUID',{configurable:true,value:()=>`11111111-1111-4111-8111-${String(++uuid).padStart(12,'0')}`});
  jest.mocked(readPolicyLocation).mockReset().mockImplementation(async()=>({data:JSON.parse(JSON.stringify(currentLocation))}));
  jest.mocked(currentPolicyLocation).mockReset().mockImplementation(async()=>({data:{location:JSON.parse(JSON.stringify(currentLocation)),quality:'current_at_owner_snapshot'}}));
  jest.mocked(readPolicyCatalog).mockReset().mockImplementation(async(_scope,id)=>({data:catalog(id),runtimeAvailable:false}));
  jest.mocked(listPolicyCameras).mockReset().mockResolvedValue({data:{items:[anchor.camera,other.camera,{registryId:'foreign',name:'Other site',siteId:'other-site'}],nextCursor:null},runtimeAvailable:false});
  jest.mocked(savePolicyLocation).mockReset().mockImplementation(async(_scope,body)=>{currentLocation=saved(body);return {data:JSON.parse(JSON.stringify(currentLocation))};});
});
afterEach(async()=>{await act(async()=>root.unmount());});
afterAll(()=>{if(oldUuid)Object.defineProperty(globalThis.crypto,'randomUUID',oldUuid);else Reflect.deleteProperty(globalThis.crypto,'randomUUID');});

it('returns only an owner-current complete location after fresh catalogs for every member and a final revision check',async()=>{
  await act(async()=>root.render(<ResponsePolicyLocationChoices {...props()}/>));await load();
  expect(onSelection).toHaveBeenLastCalledWith({location:currentLocation,catalogs:[anchor,other]});
  expect(readPolicyCatalog).toHaveBeenCalledWith('scope','a',expect.any(AbortSignal));expect(readPolicyCatalog).toHaveBeenCalledWith('scope','b',expect.any(AbortSignal));
  expect(currentPolicyLocation).toHaveBeenCalledTimes(2);expect(host.textContent).toContain('Named location verified.');
});
it('creates an opaque UUID location using explicit authorized camera and exact drawing choices, then reads back the whole saved definition',async()=>{
  await act(async()=>root.render(<ResponsePolicyLocationChoices {...props()}/>));await click('Create named location');await input('Location name','New exit');
  await click('Load camera choices');expect(host.textContent).not.toContain('Other site');await choose('Add camera','b');await click('Load camera drawings');await choose('Drawings for Camera b','drawing-b');
  await click('Save named location');
  const body=jest.mocked(savePolicyLocation).mock.calls[0][1];
  expect(body).toEqual({definition:{locationId:'11111111-1111-4111-8111-000000000001',siteId:'site',name:'New exit',enabled:true,members:members([anchor,other])},
    expectedRevision:0,commandId:'11111111-1111-4111-8111-000000000002'});
  expect(body).not.toHaveProperty('tenantId');expect(body).not.toHaveProperty('actorId');expect(body).not.toHaveProperty('allowedCameraIds');
  expect(onSelection).toHaveBeenLastCalledWith({location:currentLocation,catalogs:[anchor,other]});expect(readPolicyLocation).toHaveBeenCalledWith('scope',{locationId:body.definition.locationId},expect.any(AbortSignal));
  expect(host.textContent).toContain('Named location saved and verified.');
});
it('edits a verified existing definition at its exact revision without changing its location identity',async()=>{
  await act(async()=>root.render(<ResponsePolicyLocationChoices {...props()}/>));await load();await click('Edit location members');await input('Location name','East Exit updated');await click('Save named location');
  const body=jest.mocked(savePolicyLocation).mock.calls[0][1];expect(body.expectedRevision).toBe(7);expect(body.definition.locationId).toBe('owner-location');expect(body.definition.members).toEqual(members([anchor,other]));
  expect(currentLocation.revision).toBe(8);expect(onSelection).toHaveBeenLastCalledWith({location:currentLocation,catalogs:[anchor,other]});
});
it('retains the exact command UUID, expected revision and body across an uncertain retry',async()=>{
  jest.mocked(savePolicyLocation).mockRejectedValueOnce(new Error('Reply lost'));
  await act(async()=>root.render(<ResponsePolicyLocationChoices {...props()}/>));await click('Create named location');await input('Location name','Retry exit');await click('Save named location');
  const first=jest.mocked(savePolicyLocation).mock.calls[0][1];expect(control('Location name').closest('fieldset')?.disabled).toBe(true);expect(onSelection).toHaveBeenLastCalledWith(null);
  await click('Retry same location save');expect(jest.mocked(savePolicyLocation).mock.calls[1][1]).toEqual(first);expect(uuid).toBe(2);expect(host.textContent).toContain('Named location saved and verified.');
});
it('rechecks an uncertain committed save without sending a second save or rebinding its revision',async()=>{
  jest.mocked(savePolicyLocation).mockImplementationOnce(async(_scope,body)=>{currentLocation=saved(body);throw new Error('Committed reply lost');});
  await act(async()=>root.render(<ResponsePolicyLocationChoices {...props()}/>));await click('Create named location');await input('Location name','Committed exit');await click('Save named location');
  await click('Recheck location save');expect(savePolicyLocation).toHaveBeenCalledTimes(1);expect(onSelection).toHaveBeenLastCalledWith({location:currentLocation,catalogs:[anchor]});
});
it.each(['tenant','site','member_hash','calibration','missing','ambiguous','anchor','revision'] as const)('blocks %s drift without a verified callback',async change=>{
  if(change==='tenant')currentLocation.tenantId='foreign';if(change==='site')currentLocation.siteId='foreign';if(change==='anchor')currentLocation.members=members([other]);
  if(change==='member_hash'||change==='calibration'||change==='missing'||change==='ambiguous')jest.mocked(readPolicyCatalog).mockImplementation(async(_scope,id)=>{
    const value=catalog(id);if(id==='b'){
      if(change==='member_hash')value.drawings[0].geometryHash='changed';if(change==='calibration')value.drawings[0].calibrationVersion=5;
      if(change==='missing')value.drawings=[];if(change==='ambiguous')value.drawings.push({...value.drawings[0],geometryRevisionId:'other-revision'});
    }return {data:value,runtimeAvailable:false};
  });
  if(change==='revision')jest.mocked(currentPolicyLocation).mockResolvedValueOnce({data:{location:{...currentLocation,revision:8,revisionId:'revision-8'},quality:'current_at_owner_snapshot'}});
  await act(async()=>root.render(<ResponsePolicyLocationChoices {...props()}/>));await load();
  expect(onSelection.mock.calls.every(([value])=>value===null)).toBe(true);expect(host.textContent).toContain('Named location is unavailable.');
});
it('blocks a location that substitutes another anchor drawing even when a fresh full catalog contains it',async()=>{
  const alternate={...anchor.drawings[0],geometryId:'another',geometryRevisionId:'another-rev'},full={...anchor,drawings:[anchor.drawings[0],alternate]};
  currentLocation.members=[{...members([anchor])[0],geometryId:alternate.geometryId,geometryRevisionId:alternate.geometryRevisionId}];
  jest.mocked(readPolicyCatalog).mockResolvedValue({data:full,runtimeAvailable:false});
  await act(async()=>root.render(<ResponsePolicyLocationChoices {...props()}/>));await load();expect(onSelection.mock.calls.every(([value])=>value===null)).toBe(true);
});
it.each(['authority','tenant','anchor','permission'] as const)('discards late A-to-B-to-A %s responses by authority epoch',async change=>{
  let finish!:(value:{data:PolicyLocationV1})=>void;jest.mocked(readPolicyLocation).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  const first=props();await act(async()=>root.render(<ResponsePolicyLocationChoices {...first}/>));await load();
  const middle={...first,...(change==='authority'?{authority:'B'}:change==='tenant'?{tenantId:'other'}:change==='anchor'?{anchorCatalog:other}:{canEdit:false})};
  await act(async()=>root.render(<ResponsePolicyLocationChoices {...middle}/>));await act(async()=>root.render(<ResponsePolicyLocationChoices {...first}/>));
  await act(async()=>finish({data:currentLocation}));expect(onSelection.mock.calls.every(([value])=>value===null)).toBe(true);expect(currentPolicyLocation).not.toHaveBeenCalled();
});
it('offers read verification but no creation or save controls to a readonly user',async()=>{
  await act(async()=>root.render(<ResponsePolicyLocationChoices {...props()} canEdit={false}/>));await load();
  expect(host.textContent).not.toContain('Create named location');expect(host.textContent).not.toContain('Save named location');expect(savePolicyLocation).not.toHaveBeenCalled();
  expect(onSelection).toHaveBeenLastCalledWith({location:currentLocation,catalogs:[anchor,other]});
});
it('performs no camera enumeration or owner reads on an empty readonly mount',async()=>{
  await act(async()=>root.render(<ResponsePolicyLocationChoices {...props()} canEdit={false}/>));
  expect(listPolicyCameras).not.toHaveBeenCalled();expect(readPolicyCatalog).not.toHaveBeenCalled();expect(readPolicyLocation).not.toHaveBeenCalled();expect(currentPolicyLocation).not.toHaveBeenCalled();
});
it('reloads all members and rejects a revision that changes during catalog verification',async()=>{
  jest.mocked(currentPolicyLocation).mockResolvedValueOnce({data:{location:currentLocation,quality:'current_at_owner_snapshot'}})
    .mockResolvedValueOnce({data:{location:{...currentLocation,revision:8,revisionId:'changed-during-read'},quality:'current_at_owner_snapshot'}});
  await act(async()=>root.render(<ResponsePolicyLocationChoices {...props()}/>));await load();
  expect(readPolicyCatalog).toHaveBeenCalledTimes(2);expect(onSelection.mock.calls.every(([value])=>value===null)).toBe(true);
  jest.mocked(currentPolicyLocation).mockImplementation(async()=>({data:{location:currentLocation,quality:'current_at_owner_snapshot'}}));
  await click('Load named location');expect(onSelection).toHaveBeenLastCalledWith({location:currentLocation,catalogs:[anchor,other]});
});
it('strips edit controls and readiness on a configure denial until the authority changes',async()=>{
  jest.mocked(savePolicyLocation).mockRejectedValueOnce(new PolicyRequestError(403));
  await act(async()=>root.render(<ResponsePolicyLocationChoices {...props()}/>));await click('Create named location');await input('Location name','Denied exit');await click('Save named location');
  expect(onSelection).toHaveBeenLastCalledWith(null);expect(host.textContent).not.toContain('Create named location');expect(host.textContent).not.toContain('Save named location');
  await act(async()=>root.render(<ResponsePolicyLocationChoices {...props()} authority="new-permission-epoch"/>));expect(host.textContent).toContain('Create named location');
});
it('does not silently upgrade a saved policy reference to a later owner revision',async()=>{
  const reference={kind:'named_location' as const,id:'owner-location',siteId:'site',revision:'old-revision'};
  await act(async()=>root.render(<ResponsePolicyLocationChoices {...props()} references={[reference]}/>));await choose('Existing named location',JSON.stringify([reference.id,reference.revision]));
  expect(onSelection.mock.calls.every(([value])=>value===null)).toBe(true);expect(currentPolicyLocation).not.toHaveBeenCalled();
});
