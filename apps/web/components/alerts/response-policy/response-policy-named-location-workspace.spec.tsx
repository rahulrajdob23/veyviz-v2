/** @jest-environment jsdom */
import React,{act} from 'react';
import {TextEncoder} from 'node:util';
import {createRoot,type Root} from 'react-dom/client';
import type {ResponsePolicyV1} from '@veyviz/contracts/dist/response-policy-v1';
import type {PolicyLocationV1} from '@veyviz/contracts/dist/policy-location-v1';
import type {PolicyLocationSave} from './response-policy-locations-client';
import {ResponsePolicyCameraWorkspace} from './response-policy-camera-workspace';
import {authenticatedFetch} from '@/lib/authenticated-fetch';
import {locationEditorCatalog,locationEditorMembers,locationEditorPolicy,locationEditorSnapshot} from './__fixtures__/policy-location-editor.fixture';

jest.mock('react',()=>jest.requireActual(require.resolve('react',{paths:[require.resolve('react-dom')]})));
jest.mock('react/jsx-runtime',()=>jest.requireActual(require.resolve('react/jsx-runtime',{paths:[require.resolve('react-dom')]})));
jest.mock('next-intl',()=>({useLocale:()=> 'en'}));
jest.mock('next-auth/react',()=>({useSession:()=>({status:'authenticated',data:{tenant:'tenant'}})}));
if (!globalThis.TextEncoder) Object.defineProperty(globalThis,'TextEncoder',{value:TextEncoder,configurable:true});

const mockAccess={read:true,configure:true,scope:'tenant:operator:A',role:'admin'};
jest.mock('@/hooks/use-authenticated-scope',()=>({useAuthenticatedScope:()=>mockAccess.scope}));
jest.mock('@/hooks/use-effective-access',()=>({useEffectiveAccess:()=>({access:{roles:[mockAccess.role],permissions:[
  ...(mockAccess.read?['alerts.response_policies.read']:[]),...(mockAccess.configure?['alerts.response_policies.configure']:[])],scopedPermissions:[]},loading:false,error:null})}));
jest.mock('@/lib/authenticated-fetch',()=>({authenticatedFetch:jest.fn()}));
// Recipient route qualification is a separate boundary. This fixture supplies only
// an explicitly empty authorized route set; it cannot enable any provider effect.
jest.mock('./response-policy-route-choices',()=>({ResponsePolicyRouteChoices:(props:{policy:ResponsePolicyV1;stageId:string;onAvailability:(refs:string[],ready:boolean)=>void})=>{
  const ReactActual=jest.requireActual<typeof import('react')>(require.resolve('react',{paths:[require.resolve('react-dom')]}));
  ReactActual.useEffect(()=>props.onAvailability([],true),[JSON.stringify(props.policy),props.stageId]);return null;
}}));

let host:HTMLDivElement,root:Root,location:PolicyLocationV1,policies:ResponsePolicyV1[],uuid:number;
const oldUuid=Object.getOwnPropertyDescriptor(globalThis.crypto,'randomUUID');
const clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value));
const reply=(data:unknown,status=200)=>({ok:status>=200&&status<300,status,json:async()=>clone(data)}) as Response;
const calls=()=>jest.mocked(authenticatedFetch).mock.calls.map(([_scope,path,init])=>({path:String(path),body:init?.body?JSON.parse(String(init.body)):undefined}));
const buttons=(name:string)=>Array.from(host.querySelectorAll('button')).filter(item=>item.textContent===name);
const button=(name:string)=>{const value=buttons(name)[0];if(!value)throw new Error(`Missing button ${name}: ${host.textContent}`);return value;};
function control(name:string,within:ParentNode=host){const exact=Array.from(within.querySelectorAll('input,select')).find(item=>item.getAttribute('aria-label')===name);
  const value=exact??Array.from(within.querySelectorAll('label')).find(item=>Array.from(item.childNodes).filter(node=>node.nodeType===Node.TEXT_NODE).map(node=>node.textContent??'').join('').trim()===name)?.querySelector('input,select');
  if(!value)throw new Error(`Missing control ${name}; visible: ${host.textContent}; requests: ${calls().map(item=>item.path).join(', ')}`);return value as HTMLInputElement|HTMLSelectElement;}
async function choose(name:string,value:string,within:ParentNode=host){await act(async()=>{const target=control(name,within) as HTMLSelectElement;target.value=value;target.dispatchEvent(new Event('change',{bubbles:true}));});}
async function input(name:string,value:string){await act(async()=>{const target=control(name) as HTMLInputElement;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(target,value);target.dispatchEvent(new Event('input',{bubbles:true}));});}
async function click(name:string){await act(async()=>{button(name).click();await Promise.resolve();});}
async function render(){await act(async()=>{root.render(<ResponsePolicyCameraWorkspace registryId="a" selectedGeometryId="drawing-a" selectedCalibrationVersion={4} geometryConfirmed/>);await Promise.resolve();});}
async function selectExisting(){await choose('Existing named location',JSON.stringify([location.locationId,location.revisionId]));}
async function reopen(name='East Exit'){const value=Array.from(host.querySelectorAll('button')).find(item=>item.textContent?.startsWith(`${name} ·`));
  if(!value)throw new Error(`Missing named policy: ${host.textContent}`);await act(async()=>{value.click();await Promise.resolve();});}
function installTransport(){
  jest.mocked(authenticatedFetch).mockImplementation(async(_scope,path,init)=>{
    const url=String(path),body=init?.body?JSON.parse(String(init.body)):undefined;
    if(url==='/web-api/alerts/response-policies/catalog')return reply({data:locationEditorCatalog(body.registryId),runtimeAvailable:false});
    if(url==='/web-api/alerts/response-policies/cameras')return reply({data:{items:['a','b'].map(id=>locationEditorCatalog(id).camera),nextCursor:null},runtimeAvailable:false});
    if(url==='/web-api/alerts/response-policies'&&init?.method!=='POST')return reply({data:{policies,nextCursor:''},runtimeAvailable:false});
    if(url==='/web-api/alerts/response-policies/read')return reply({data:policies.find(item=>item.policyId===body.policyId),runtimeAvailable:false});
    if(url==='/web-api/alerts/response-policies'&&init?.method==='POST'){
      const value=clone(body.policy as ResponsePolicyV1),index=policies.findIndex(item=>item.policyId===value.policyId);
      if(index<0)policies.push(value);else policies[index]=value;
      return reply({data:{hash:'owner-policy-hash',revision:value.revision},runtimeAvailable:false});
    }
    if(url==='/web-api/alerts/response-policy-locations/save'){
      const command:PolicyLocationSave=body;
      location={version:1,tenantId:'tenant',...clone(command.definition),revision:command.expectedRevision+1,revisionId:`owner-location-revision-${command.expectedRevision+1}`,
        payloadHash:'b'.repeat(64),createdBy:'operator',createdAt:'2026-11-05T00:00:00Z'};return reply({data:location});
    }
    if(url==='/web-api/alerts/response-policy-locations/read')return reply({data:location});
    if(url==='/web-api/alerts/response-policy-locations/current')return reply({data:{location,quality:'current_at_owner_snapshot'}});
    throw new Error(`Unexpected transport request ${url}`);
  });
}
beforeEach(()=>{
  (globalThis as typeof globalThis&{IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
  host=document.createElement('div');root=createRoot(host);uuid=0;location=locationEditorSnapshot().location;policies=[];
  mockAccess.read=true;mockAccess.configure=true;mockAccess.scope='tenant:operator:A';mockAccess.role='admin';
  Object.defineProperty(globalThis.crypto,'randomUUID',{configurable:true,value:()=>`11111111-1111-4111-8111-${String(++uuid).padStart(12,'0')}`});
  jest.mocked(authenticatedFetch).mockReset();installTransport();
});
afterEach(async()=>{await act(async()=>root.unmount());});
afterAll(()=>{if(oldUuid)Object.defineProperty(globalThis.crypto,'randomUUID',oldUuid);});

it('creates a two-camera named location through approved Drawing choices, saves a two-source policy and reopens exact owner references',async()=>{
  await render();await click('Create named location');await input('Location name','East Exit');await click('Load camera choices');
  await choose('Add camera','b');await click('Load camera drawings');await choose('Drawings for Camera b','drawing-b');await click('Save named location');
  const locationSave=calls().find(item=>item.path.endsWith('/response-policy-locations/save'))!.body;
  expect(locationSave.definition.members).toEqual(locationEditorMembers(['a','b'].map(locationEditorCatalog)));expect(locationSave.expectedRevision).toBe(0);
  expect(Object.keys(locationSave).sort()).toEqual(['commandId','definition','expectedRevision']);expect(host.textContent).toContain('Named location saved and verified.');
  const draftSource=control('Drawing and classified source') as HTMLSelectElement;
  const named=Array.from(draftSource.options).find(item=>item.textContent?.startsWith('East Exit · Camera a'))!;
  await choose('Drawing and classified source',named.value);await choose('Condition','occurrence');await choose('Severity','high');await click('Create draft');
  await input('Maximum sources','2');const editor=host.querySelector('[aria-label="Response policy editor"]')!;
  const source=Array.from((control('Add source',editor) as HTMLSelectElement).options).find(item=>item.textContent?.startsWith('Camera b'))!;
  await choose('Add source',source.value,editor);await click('Add source');
  const cameraControls=Array.from(editor.querySelectorAll('label')).filter(item=>item.firstChild?.textContent?.trim()==='Cameras').map(item=>item.querySelector('select')!);
  expect(cameraControls.map(item=>({disabled:item.disabled,values:Array.from(item.selectedOptions,option=>option.value)}))).toEqual([{disabled:true,values:['a']},{disabled:true,values:['b']}]);
  await click('Save draft');expect(policies).toHaveLength(1);expect(policies[0].location).toEqual({kind:'named_location',id:location.locationId,siteId:'site',revision:location.revisionId});
  expect(policies[0].selectors.map(item=>({registryIds:item.registryIds,ruleRevisions:item.ruleRevisions,predicateIndex:item.predicateIndex}))).toEqual([
    {registryIds:['a'],ruleRevisions:['rule-a-rev'],predicateIndex:0},{registryIds:['b'],ruleRevisions:['rule-b-rev'],predicateIndex:0}]);
  expect(host.textContent).toContain('Configuration saved. Policy execution is unavailable.');
  await act(async()=>root.unmount());root=createRoot(host);await render();expect(host.textContent).not.toContain('Configuration status: Draft');
  await selectExisting();await reopen();expect(host.textContent).toContain('Configuration status: Draft');expect(control('Location').textContent).toBe('Location unavailableEast Exit');
  expect(calls().filter(item=>item.path.endsWith('/response-policy-locations/current')).length).toBeGreaterThanOrEqual(4);
  expect(calls().every(item=>!item.path.includes('dispatch')&&!item.path.includes('preview'))).toBe(true);
});
it('lets read-only staff reopen a verified named policy but prevents location or policy writes',async()=>{
  policies=[locationEditorPolicy()];mockAccess.configure=false;mockAccess.role='viewer';await render();await selectExisting();await reopen();
  expect(buttons('Create named location')).toHaveLength(0);expect(buttons('Edit location members')).toHaveLength(0);expect(buttons('Create draft')).toHaveLength(0);
  expect(button('Save draft').closest('fieldset')?.disabled).toBe(true);await click('Save draft');
  expect(calls().some(item=>item.path.endsWith('/save')||item.path==='/web-api/alerts/response-policies'&&item.body)).toBe(false);
  expect(host.textContent).toContain('East Exit');
});
it('conceals member and policy details immediately after camera permission revocation and discards the late location reply',async()=>{
  policies=[locationEditorPolicy()];await render();let finish!:(value:Response)=>void;
  const original=jest.mocked(authenticatedFetch).getMockImplementation()!;
  jest.mocked(authenticatedFetch).mockImplementation((scope,path,init)=>String(path).endsWith('/response-policy-locations/read')?new Promise(resolve=>{finish=resolve;}):original(scope,path,init));
  await selectExisting();mockAccess.read=false;mockAccess.configure=false;await render();await act(async()=>finish(reply({data:location})));
  expect(host.textContent).not.toContain('East Exit');expect(host.textContent).not.toContain('Camera b');expect(host.querySelector('[aria-label="Response policy editor"]')).toBeNull();
  expect(calls().some(item=>item.path.endsWith('/response-policy-locations/current'))).toBe(false);
});
it('does not turn a stale named revision into a current or floor alias on reopen',async()=>{
  policies=[locationEditorPolicy()];await render();location={...location,revision:8,revisionId:'owner-location-revision-8'};await choose('Existing named location',JSON.stringify(['owner-location','owner-location-revision-7']));
  expect(host.textContent).toContain('Named location is unavailable.');expect(host.querySelector('[aria-label="Response policy editor"]')).toBeNull();
  expect(calls().some(item=>item.path.endsWith('/response-policy-locations/save'))).toBe(false);
});

async function authorDelay(minimum:string,maximum:string){
  await input('Window','600');await input('Evidence freshness','600');await input('Allowed lateness','600');
  const editor=host.querySelector('[aria-label="Response policy editor"]')!;
  await choose('Condition','expression',editor);
  await act(async()=>{const type=host.querySelector<HTMLSelectElement>('[aria-label="Condition 1 type"]')!;
    type.value='event_delay';type.dispatchEvent(new Event('change',{bubbles:true}));});
  await choose('Condition 1 maximum delay unit','seconds');await choose('Condition 1 minimum delay (optional) unit','seconds');
  await input('Condition 1 maximum delay',String(Number(maximum)/1000));await input('Condition 1 minimum delay (optional)',String(Number(minimum)/1000));
}
it.each([{name:'after and within five minutes',minimum:'1',maximum:'300000'},{name:'at least five minutes later',minimum:'300000',maximum:'600000'}])(
  'round-trips $name through mounted Drawing, same named-member policy and authenticated save/read/reopen',async({minimum,maximum})=>{
    policies=[locationEditorPolicy()];const originalId=policies[0].policyId,originalLocation=clone(policies[0].location);
    await render();await selectExisting();await reopen();await authorDelay(minimum,maximum);
    expect(host.textContent).toContain('Both bounds include their endpoints.');expect(host.textContent).toContain('A still-present duration is a separate condition.');
    await click('Save draft');const saved=policies[0];
    expect(saved.policyId).toBe(originalId);expect(saved.revision).toBe(2);expect(saved.location).toEqual(originalLocation);
    expect(saved.selectors.map(value=>({id:value.id,registryIds:value.registryIds,sourceId:value.sourceId,ruleRevisions:value.ruleRevisions}))).toEqual([
      {id:'selector-a',registryIds:['a'],sourceId:'rule-a',ruleRevisions:['rule-a-rev']},{id:'selector-b',registryIds:['b'],sourceId:'rule-b',ruleRevisions:['rule-b-rev']}]);
    expect(saved.stages[0].condition).toEqual({kind:'expression',version:1,root:{kind:'event_delay',firstSelectorId:'selector-a',secondSelectorId:'selector-b',
      minDelayMs:Number(minimum),maxDelayMs:Number(maximum)}});
    const saves=calls().filter(value=>value.path==='/web-api/alerts/response-policies'&&value.body);expect(saves).toHaveLength(1);
    expect(saves[0].body.expectedRevision).toBe(1);expect(saves[0].body.policy).toEqual(saved);expect(policies).toHaveLength(1);
    await act(async()=>root.unmount());root=createRoot(host);await render();await selectExisting();await reopen();
    await choose('Condition 1 minimum delay (optional) unit','seconds');await choose('Condition 1 maximum delay unit','seconds');
    expect(control('Condition 1 minimum delay (optional)').value).toBe(String(Number(minimum)/1000));expect(control('Condition 1 maximum delay').value).toBe(String(Number(maximum)/1000));
    expect(policies[0].policyId).toBe(originalId);expect(policies).toHaveLength(1);
    expect(calls().every(value=>!value.path.includes('dispatch')&&!value.path.includes('preview'))).toBe(true);
  });
it('retains and corrects an invalid delay interval before creating a save attempt, preserving the same policy and member bindings',async()=>{
  policies=[locationEditorPolicy()];await render();await selectExisting();await reopen();await authorDelay('300001','300000');await click('Save draft');
  expect(calls().filter(value=>value.path==='/web-api/alerts/response-policies'&&value.body)).toHaveLength(0);expect(policies[0].revision).toBe(1);
  expect(host.textContent).toContain('Review the policy');expect(control('Condition 1 minimum delay (optional)').value).toBe('300.001');
  await input('Condition 1 maximum delay','600');await input('Condition 1 minimum delay (optional)','300');await click('Save draft');
  const save=calls().find(value=>value.path==='/web-api/alerts/response-policies'&&value.body)!.body;
  expect(save.expectedRevision).toBe(1);expect(save.policy.policyId).toBe('policy');expect(save.policy.revision).toBe(2);
  expect(save.policy.stages[0].condition.root).toEqual({kind:'event_delay',firstSelectorId:'selector-a',secondSelectorId:'selector-b',minDelayMs:300000,maxDelayMs:600000});
  expect(policies).toHaveLength(1);expect(host.textContent).toContain('Configuration saved. Policy execution is unavailable.');
});
it('requires an explicit correction to the same policy after a named owner revision advances and reads it back without changing source membership',async()=>{
  policies=[locationEditorPolicy()];const originalPolicy=clone(policies[0]),oldLocation=clone(location);await render();await selectExisting();await reopen();
  await click('Edit location members');await input('Location name','East Exit updated');await click('Save named location');
  expect(location.revision).toBe(oldLocation.revision+1);expect(location.locationId).toBe(oldLocation.locationId);expect(location.members).toEqual(oldLocation.members);
  expect(policies[0]).toEqual(originalPolicy);expect(host.querySelector('[aria-label="Response policy editor"]')).toBeNull();
  expect(button('Use selected named location').disabled).toBe(false);await click('Use selected named location');await click('Save draft');
  expect(policies).toHaveLength(1);expect(policies[0].policyId).toBe(originalPolicy.policyId);expect(policies[0].revision).toBe(2);expect(policies[0].selectors).toEqual(originalPolicy.selectors);
  expect(policies[0].location).toEqual({...originalPolicy.location,revision:location.revisionId});
  const saves=calls().filter(value=>value.path==='/web-api/alerts/response-policies'&&value.body);expect(saves).toHaveLength(1);expect(saves[0].body.expectedRevision).toBe(1);
  await act(async()=>root.unmount());root=createRoot(host);await render();await selectExisting();await reopen('East Exit updated');
  expect(host.querySelector('[aria-label="Response policy editor"]')).not.toBeNull();expect(control('Location').textContent).toContain('East Exit updated');
  expect(policies[0].location.id).toBe(oldLocation.locationId);
});

it('reopens the same named policy from Drawing and Alerts when one camera has two member drawings',async()=>{
  policies=[locationEditorPolicy()];const original=jest.mocked(authenticatedFetch).getMockImplementation()!;
  const anchor=locationEditorCatalog('a'),extra=clone(anchor.drawings[0]);extra.geometryId='drawing-a-extra';extra.geometryRevisionId='drawing-a-extra-rev';extra.geometryHash='extra-hash';extra.name='Second area';
  extra.rules[0].ruleId='rule-extra';extra.rules[0].ruleRevisionId='rule-extra-rev';anchor.drawings.push(extra);
  location.members.push({registryId:'a',geometryId:extra.geometryId,geometryRevisionId:extra.geometryRevisionId,geometryHash:extra.geometryHash,calibrationVersion:extra.calibrationVersion});
  jest.mocked(authenticatedFetch).mockImplementation((scope,path,init)=>{
    if(String(path)==='/web-api/alerts/response-policies/catalog'&&JSON.parse(String(init?.body)).registryId==='a')return Promise.resolve(reply({data:anchor,runtimeAvailable:false}));
    return original(scope,path,init);
  });
  await render();await selectExisting();await reopen();expect(host.textContent).toContain('Configuration status: Draft');
  const firstRead=calls().filter(item=>item.path.endsWith('/response-policies/read')).at(-1)!.body.policyId;
  await act(async()=>root.unmount());root=createRoot(host);
  await act(async()=>{root.render(<ResponsePolicyCameraWorkspace registryId="a"/>);await Promise.resolve();});
  await selectExisting();await reopen();expect(host.textContent).toContain('Configuration status: Draft');
  const reads=calls().filter(item=>item.path.endsWith('/response-policies/read'));expect(reads.at(-1)!.body.policyId).toBe(firstRead);expect(firstRead).toBe(policies[0].policyId);
  await input('SOP name','Shared response');await click('Save draft');expect(policies[0]).toMatchObject({policyId:firstRead,revision:2,name:'Shared response',state:'draft'});
  await click('Publish configuration');expect(policies[0]).toMatchObject({policyId:firstRead,revision:3,name:'Shared response',state:'published'});
  expect(calls().filter(item=>item.path==='/web-api/alerts/response-policies'&&item.body).map(item=>item.body.policy.policyId)).toEqual([firstRead,firstRead]);
});

it('saves and reopens an owner-selected task deadline on its native camera while publication is held',async()=>{
  policies=[locationEditorPolicy()];const original=jest.mocked(authenticatedFetch).getMockImplementation()!;
  jest.mocked(authenticatedFetch).mockImplementation((scope,path,init)=>{
    if(String(path)==='/web-api/alerts/response-policies/routes/ledger-choices')return Promise.resolve(reply({data:{tenantId:'tenant',policyId:'policy',stageId:'stage',items:[{sourceId:'ledger-deadline:acceptance',registryId:'a',label:'Missed acceptance · Camera a',providerAvailable:false}]}}));
    return original(scope,path,init);
  });
  await render();await selectExisting();await reopen();await choose('Missed task deadline',JSON.stringify(['ledger-deadline:acceptance','a']));
  expect(host.textContent).toContain('Ledger deadline execution is unavailable');await click('Add task deadline source');
  expect(button('Publish configuration').disabled).toBe(true);await click('Save draft');
  expect(policies[0].policyId).toBe('policy');expect(policies[0].selectors).toEqual(expect.arrayContaining([expect.objectContaining({kind:'ledger_overdue',sourceId:'ledger-deadline:acceptance',domainClass:'operational',registryIds:['a']})]));
  await act(async()=>root.unmount());root=createRoot(host);await render();await selectExisting();await reopen();
  expect(host.textContent).toContain('Missed acceptance · Camera a');expect(button('Publish configuration').disabled).toBe(true);
});
