import {of} from 'rxjs';
import {POLICY_LOCATION_COMMANDS} from '@veyviz/contracts/dist/policy-location-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {ResponsePolicyTopologyScope} from './response-policy.topology-scope';
import {namedLocationFixture} from './response-policy-named-location.test-fixtures';
jest.mock('../common/internal-tcp-client',()=>({createInternalTcpClient:jest.fn()}));
describe('verified human named-location policy scope',()=>{
  const oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  beforeEach(()=>{process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;});
  afterAll(()=>{if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;});
  function setup(){
    const fixture=namedLocationFixture();let location:unknown=fixture.location,quality:unknown='current_at_owner_snapshot',reads=0;
    const send=jest.fn(({cmd}:{cmd:string},payload:{registryId?:string})=>{
      if(cmd===POLICY_LOCATION_COMMANDS.current){reads++;return of({data:{location,quality}});}
      return of({data:fixture.projections.get(payload.registryId!)});
    });
    jest.mocked(createInternalTcpClient).mockReturnValue({send,close:jest.fn()} as never);
    return {...fixture,send,scope:new ResponsePolicyTopologyScope(),setLocation:(value:unknown)=>{location=value;},setQuality:(value:unknown)=>{quality=value;},reads:()=>reads};
  }
  it('requires an explicit actor and sends all verified camera scope while proving every member and selected rule',async()=>{
    const f=setup(),allowed=new Set(['camera-a','camera-b','permitted-unused-camera']);
    expect(await f.scope.allows(f.selected,allowed,true)).toBe(false);expect(f.send).not.toHaveBeenCalled();
    expect(await f.scope.allows(f.selected,allowed,true,'operator')).toBe(true);
    expect(f.send).toHaveBeenCalledWith({cmd:POLICY_LOCATION_COMMANDS.current},{tenantId:'tenant',locationId:'east-exit',revisionId:f.location.revisionId,
      actorId:'operator',actorType:'user',permissionId:'alerts.response_policies.read',allowedCameraIds:['camera-a','camera-b','permitted-unused-camera'],internalToken:'fixture-token'});
    expect(f.reads()).toBe(2);
    expect(await f.scope.namedLocationSnapshot(f.selected,'operator',allowed)).toEqual(f.location);
  });
  it('rejects a hidden member even when every selected rule camera is permitted',async()=>{
    const f=setup();f.selected.selectors=[f.selected.selectors[0]];f.selected.stages[0].condition={kind:'occurrence',selectorId:f.selected.selectors[0].id};
    expect(await f.scope.allows(f.selected,new Set(['camera-a']),false,'operator')).toBe(false);
    expect(f.send).toHaveBeenCalledTimes(1);
    expect(await f.scope.allows(f.selected,new Set(['camera-a','camera-b']),false,'operator')).toBe(true);
  });
  it.each(['tenant','site','location','revision','quality','disabled','omitted_member'] as const)('rejects changed owner %s identity or quality',async change=>{
    const f=setup(),location={...f.location,members:[...f.location.members]};
    if(change==='tenant')location.tenantId='foreign';if(change==='site')location.siteId='foreign';if(change==='location')location.locationId='East Exit';
    if(change==='revision')location.revisionId='stale';if(change==='disabled')location.enabled=false;if(change==='omitted_member')location.members.pop();
    if(change==='quality')f.setQuality('unknown');else f.setLocation(location);
    expect(await f.scope.allows(f.selected,new Set(['camera-a','camera-b']),true,'operator')).toBe(false);
  });
  it.each(['geometry_hash','geometry_revision','calibration','rule_revision','rule_camera','rule_calibration','purpose','duplicate_geometry','duplicate_rule','rule_mapping'] as const)(
    'continues current native projection checks for %s',async change=>{
      const f=setup(),projection=f.projection('camera-b');
      if(change==='geometry_hash')projection.geometries[0].geometryHash='different';if(change==='geometry_revision')projection.geometries[0].geometryRevisionId='stale';
      if(change==='calibration')projection.calibrationVersion++;if(change==='rule_revision')projection.rules[0].ruleRevisionId='stale';if(change==='rule_camera')projection.rules[0].cameraId='wrong';
      if(change==='rule_calibration')projection.rules[0].calibrationVersion++;
      if(change==='purpose')projection.rules[0].condition.predicates[0].purpose='security';if(change==='duplicate_geometry')projection.geometries.push(projection.geometries[0]);
      if(change==='duplicate_rule')projection.rules.push(projection.rules[0]);if(change==='rule_mapping')projection.geometryRevisionIdByRuleId['queue-rule']='wrong';
      f.projections.set('camera-b',projection);expect(await f.scope.allows(f.selected,new Set(['camera-a','camera-b']),true,'operator')).toBe(false);
    });
  it('rechecks owner membership after native reads and rejects an intervening revision',async()=>{
    const f=setup(),original=f.send.getMockImplementation()!;let reads=0;
    f.send.mockImplementation((pattern,payload)=>{
      if(pattern.cmd===POLICY_LOCATION_COMMANDS.current&&++reads===2)f.setLocation({...f.location,revisionId:'changed'});
      return original(pattern,payload);
    });
    expect(await f.scope.allows(f.selected,new Set(['camera-a','camera-b']),true,'operator')).toBe(false);expect(reads).toBe(2);
  });
});
