import 'reflect-metadata';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { BadRequestException, RequestMethod } from '@nestjs/common';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { flattenCanonicalPermissionCatalog } from '@veyviz/shared/dist/domain/permission-catalog';
import { CAPABILITY_PACK_CATALOG_BY_ID } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { ResponsePolicyController, ResponsePolicyListQuerySchema, ResponsePolicyReadQuerySchema, ResponsePolicyCamerasSchema, ResponsePolicyCatalogSchema, ResponsePolicyLookupSchema, ResponsePolicySaveSchema, ResponsePolicyPreviewSchema } from './response-policy.controller';
import {FollowUpChoicesRequestSchema} from './response-policy-follow-up.controller';
import {PolicyProducerTimeReadRequestSchema,PolicyProducerTimeSaveRequestSchema} from '@veyviz/contracts/dist/response-policy-producer-time-v1';
import { TicketingNativeTypeChoicesQuerySchema } from '@veyviz/contracts/dist/ticketing-routing-native-type-choices-v3';

describe('ResponsePolicyController', () => {
  it.each([
    ['producerTimeRead','producer-time/read',RequestMethod.POST],['producerTimeSave','producer-time',RequestMethod.PUT],
  ] as const)('restricts %s to configuring admins and registers before the policy-id route', (name,path,method)=>{
    const handler=ResponsePolicyController.prototype[name];
    expect(Reflect.getMetadata(PATH_METADATA,handler)).toBe(path);
    expect(Reflect.getMetadata(METHOD_METADATA,handler)).toBe(method);
    expect(Reflect.getMetadata(ROLES_KEY,handler)).toEqual(['admin']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY,handler)).toEqual(['alerts.response_policies.configure']);
    const names=Object.getOwnPropertyNames(ResponsePolicyController.prototype);
    expect(names.indexOf(name)).toBeLessThan(names.indexOf('update'));
  });
  it('forwards exact producer profile scope and refuses browser-supplied authority',()=>{
    const body={registryId:'camera-a',clientId:'producer-a'};
    const save={...body,expectedRevision:0,enabled:true,assumptions:{version:'veyviz.generic-event-time.v1' as const,
      configId:'clock-profile',configRevision:'revision-1',unit:'unix_epoch_milliseconds' as const,
      precisionMs:1,clockErrorMs:0,maxFutureSkewMs:1000,maxAdmissionAgeMs:60000}};
    const service={readResponsePolicyProducerTime:jest.fn().mockReturnValue('read'),saveResponsePolicyProducerTime:jest.fn().mockReturnValue('saved')};
    const controller=new ResponsePolicyController(service as never),request={user:{sub:'user-a'},ip:'10.0.0.8'};
    expect(controller.producerTimeRead(PolicyProducerTimeReadRequestSchema.parse(body),'tenant-a',request as never)).toBe('read');
    expect(controller.producerTimeSave(PolicyProducerTimeSaveRequestSchema.parse(save),'tenant-a',request as never)).toBe('saved');
    expect(service.readResponsePolicyProducerTime).toHaveBeenCalledWith(body,'tenant-a',request.user,'10.0.0.8');
    expect(service.saveResponsePolicyProducerTime).toHaveBeenCalledWith(save,'tenant-a',request.user,'10.0.0.8');
    for(const key of ['tenantId','actorId','actorType','permissionId','allowedCameraIds','internalToken']){
      expect(PolicyProducerTimeReadRequestSchema.safeParse({...body,[key]:'forged'}).success).toBe(false);
      expect(PolicyProducerTimeSaveRequestSchema.safeParse({...save,[key]:'forged'}).success).toBe(false);
    }
  });
  it.each([
    ['list', '/', RequestMethod.GET, 'alerts.response_policies.read'],
    ['read', ':policyId', RequestMethod.GET, 'alerts.response_policies.read'],
    ['preview', 'preview', RequestMethod.POST, 'alerts.response_policies.read'],
    ['lookup', 'read', RequestMethod.POST, 'alerts.response_policies.read'],
    ['catalog', 'catalog', RequestMethod.POST, 'alerts.response_policies.read'],
    ['cameras', 'cameras', RequestMethod.POST, 'alerts.response_policies.read'],
    ['ticketingNativeTypeChoices', 'ticketing-type-choices', RequestMethod.POST, 'alerts.response_policies.configure'],
    ['ticketingPublishedList', 'ticketing-published-list', RequestMethod.POST, 'alerts.response_policies.configure'],
    ['routeChoices','routes/choices',RequestMethod.POST,'alerts.response_policies.read'],
    ['saveRoute','routes/save',RequestMethod.POST,'alerts.response_policies.configure'],
    ['create', '/', RequestMethod.POST, 'alerts.response_policies.configure'],
    ['update', ':policyId', RequestMethod.PUT, 'alerts.response_policies.configure'],
    ['withdraw', ':policyId/withdraw', RequestMethod.POST, 'alerts.response_policies.configure'],
  ] as const)('pins %s route and permission', (name, path, method, permission) => {
    const handler = ResponsePolicyController.prototype[name];
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method);
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual(['admin', 'viewer']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, handler)).toEqual([permission]);
    expect(flattenCanonicalPermissionCatalog()).toContain(permission);
    expect(CAPABILITY_PACK_CATALOG_BY_ID.alerts.permissions).toContain(permission);
  });

  it('binds native type choices to an exact site and camera without browser authority fields', () => {
    const body = { siteId: 'site-a', registryId: 'camera-a' };
    expect(TicketingNativeTypeChoicesQuerySchema.parse(body)).toEqual(body);
    expect(TicketingNativeTypeChoicesQuerySchema.safeParse({ ...body, tenantId: 'tenant-b' }).success).toBe(false);
    expect(TicketingNativeTypeChoicesQuerySchema.safeParse({ ...body, actorId: 'someone-else' }).success).toBe(false);
    expect(TicketingNativeTypeChoicesQuerySchema.safeParse({ siteId: 'site-a' }).success).toBe(false);
  });

  it('limits deadline choice read to configuring admins',()=>{
    const handler=ResponsePolicyController.prototype.ledgerChoices;expect(Reflect.getMetadata(PATH_METADATA,handler)).toBe('routes/ledger-choices');
    expect(Reflect.getMetadata(ROLES_KEY,handler)).toEqual(['admin']);expect(Reflect.getMetadata(PERMISSIONS_KEY,handler)).toEqual(['alerts.response_policies.configure']);
  });
  it('limits default recipient read to configuring admins',()=>{
    const handler=ResponsePolicyController.prototype.defaultRecipients;
    expect(Reflect.getMetadata(PATH_METADATA,handler)).toBe('routes/default-recipients');expect(Reflect.getMetadata(METHOD_METADATA,handler)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(ROLES_KEY,handler)).toEqual(['admin']);expect(Reflect.getMetadata(PERMISSIONS_KEY,handler)).toEqual(['alerts.response_policies.configure']);
  });

  const validSave = () => ResponsePolicySaveSchema.parse({
    policy: { schemaVersion: 'responsePolicyV1', tenantId: 'tenant-a', policyId: 'policy-a', revision: 1,
      state: 'draft', effectiveFrom: 0, location: { kind: 'drawing', id: 'drawing-a', siteId: 'site-a', revision: 'geometry-v1' },
      selectors: [{ id: 'source-a', kind: 'rule', sourceId: 'rule-a', domainClass: 'operational', registryIds: ['camera-a'], ruleRevisions: ['rule-v1'] }],
      stages: [{ id: 'stage-a', severity: 'medium', requires: [], condition: { kind: 'occurrence', selectorId: 'source-a' }, routeRefs: [] }],
      windowMs: 60000, freshnessMs: 60000, maxGapMs: 1000, maxClockErrorMs: 1000, allowedLatenessMs: 1000,
      maxSources: 1, crossClassReasons: [], clear: 'manual', acknowledgement: 'record_only', cooldownMs: 0,
      inFlightRevision: 'pinned_until_case_close', withdrawal: 'suppress_actions_retain_case', staleEmergency: 'history_only' },
    expectedRevision: 0, commandId: 'command-a',
  });

  const validV2=()=>{
    const original=validSave().policy;if(original.schemaVersion!=='responsePolicyV1')throw new Error('fixture mismatch');
    const {windowMs:unused,...base}=original;void unused;
    return {...base,schemaVersion:'responsePolicyV2' as const,
      selectors:[{id:'source-a',kind:'alert_type' as const,sourceId:'custom-a',sourceRevision:'a'.repeat(64),domainClass:'operational' as const,registryIds:['camera-a']}],
      stages:[{id:'stage-a',severity:'medium' as const,requires:[],condition:{kind:'expression' as const,version:2 as const,root:{kind:'occurrence' as const,selectorId:'source-a'}},routeRefs:[]}],clear:'manual' as const};
  };

  it('accepts strict V2 configuration and follow-up choices but rejects forged preview evidence',()=>{
    const policy=validV2();expect(ResponsePolicySaveSchema.safeParse({policy,expectedRevision:0,commandId:'command-a'}).success).toBe(true);
    expect(FollowUpChoicesRequestSchema.safeParse({policy,validateSelection:true}).success).toBe(true);
    expect(ResponsePolicyPreviewSchema.safeParse({policy,facts:[],now:1}).success).toBe(true);
    expect(ResponsePolicyPreviewSchema.safeParse({policy,facts:[{selectorId:'source-a'}],now:1}).success).toBe(false);
    const simulation={version:'responsePolicySimulationV2',samples:[{id:'sample-a',selectorId:'source-a',registryId:'camera-a',kind:'point',onsetMs:1}],coverage:[],ordering:[]};
    expect(ResponsePolicyPreviewSchema.safeParse({policy,facts:[],now:1,simulation}).success).toBe(true);
    expect(ResponsePolicyPreviewSchema.safeParse({policy,facts:[],now:1,simulation:{...simulation,samples:[{...simulation.samples[0],sourceId:'forged'}]}}).success).toBe(false);
    expect(ResponsePolicyPreviewSchema.safeParse({policy:validSave().policy,facts:[],now:1,simulation}).success).toBe(false);
    expect(ResponsePolicyPreviewSchema.safeParse({policy:validSave().policy,facts:[{hypothetical:true}],now:1}).success).toBe(true);
    expect(ResponsePolicySaveSchema.safeParse({policy:{...policy,windowMs:0},expectedRevision:0,commandId:'command-a'}).success).toBe(false);
    expect(FollowUpChoicesRequestSchema.safeParse({policy,actorId:'forged'}).success).toBe(false);
  });

  it.each(['actorId', 'actorType', 'tenantId', 'permissionId', 'allowedCameraIds', 'internalToken'])(
    'refuses browser-supplied %s on an otherwise valid save', key => {
      const valid = validSave();
      expect(ResponsePolicySaveSchema.safeParse(valid).success).toBe(true);
      const result = ResponsePolicySaveSchema.safeParse({ ...valid, [key]: 'spoofed' });
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'unrecognized_keys', keys: [key], path: [] }),
      ]));
    },
  );

  it('bounds queries and rejects untrusted envelope fields', () => {
    expect(ResponsePolicyListQuerySchema.parse({ limit: '25' })).toEqual({ limit: 25 });
    expect(ResponsePolicyListQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(ResponsePolicyReadQuerySchema.safeParse({ revision: '0' }).success).toBe(false);
    expect(ResponsePolicySaveSchema.safeParse({ actorId: 'spoofed' }).success).toBe(false);
    expect(ResponsePolicyPreviewSchema.safeParse({ facts: [], now: 1, allowedCameraIds: ['spoofed'] }).success).toBe(false);
  });

  it('forwards bounded camera-choice pagination and an optional exact site to the scoped owner', () => {
    const body = ResponsePolicyCamerasSchema.parse({ limit: 10, cursor: 'owner-page', siteId: 'site-a' });
    const service = { responsePolicyCameras: jest.fn().mockReturnValue('camera-result') };
    const controller = new ResponsePolicyController(service as never);
    const request = { user: { sub: 'user-a' }, ip: '10.0.0.8' };
    expect(controller.cameras(body, 'tenant-a', request as never)).toBe('camera-result');
    expect(service.responsePolicyCameras).toHaveBeenCalledWith(body, 'tenant-a', request.user, '10.0.0.8');
    expect(ResponsePolicyCamerasSchema.parse({ limit: 10 })).toEqual({ limit: 10 });
    expect(ResponsePolicyCamerasSchema.safeParse({ ...body, siteId: '' }).success).toBe(false);
    const oversized = ResponsePolicyCamerasSchema.safeParse({ ...body, limit: 11 });
    expect(oversized.success).toBe(false);
    if (!oversized.success) expect(oversized.error.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'too_big', path: ['limit'] }),
    ]));
    const spoofed = ResponsePolicyCamerasSchema.safeParse({ ...body, allowedCameraIds: ['foreign-camera'] });
    expect(spoofed.success).toBe(false);
    if (!spoofed.success) expect(spoofed.error.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'unrecognized_keys', keys: ['allowedCameraIds'], path: [] }),
    ]));
  });

  it('forwards only a validated camera selector to the owner catalog', () => {
    const body = ResponsePolicyCatalogSchema.parse({ registryId: 'camera-a' });
    const service = { responsePolicyCatalog: jest.fn().mockReturnValue('catalog-result') };
    const controller = new ResponsePolicyController(service as never);
    const request = { user: { sub: 'user-a' }, ip: '10.0.0.8' };
    expect(controller.catalog(body, 'tenant-a', request as never)).toBe('catalog-result');
    expect(service.responsePolicyCatalog).toHaveBeenCalledWith('camera-a', 'tenant-a', request.user, '10.0.0.8');
    const spoofed = ResponsePolicyCatalogSchema.safeParse({ ...body, allowedCameraIds: ['camera-b'] });
    expect(spoofed.success).toBe(false);
    if (!spoofed.success) expect(spoofed.error.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'unrecognized_keys', keys: ['allowedCameraIds'], path: [] }),
    ]));
  });

  it.each(['.', '..', 'drawing/policy', 'policy?x=1', 'policy#part'])(
    'reads an exact valid identifier through the JSON facade: %s', policyId => {
      const body = ResponsePolicyLookupSchema.parse({ policyId, revision: 2 });
      const service = { readResponsePolicy: jest.fn().mockReturnValue('owner-result') };
      const controller = new ResponsePolicyController(service as never);
      const request = { user: { sub: 'user-a' }, ip: '10.0.0.8' };
      expect(controller.lookup(body, 'tenant-a', request as never)).toBe('owner-result');
      expect(service.readResponsePolicy).toHaveBeenCalledWith(policyId, 2, 'tenant-a', request.user, '10.0.0.8');
      const spoofed = ResponsePolicyLookupSchema.safeParse({ ...body, tenantId: 'other-tenant' });
      expect(spoofed.success).toBe(false);
      if (!spoofed.success) expect(spoofed.error.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'unrecognized_keys', keys: ['tenantId'], path: [] }),
      ]));
    },
  );

  it('rejects an update when the route and policy identifiers differ', () => {
    const service = { saveResponsePolicy: jest.fn() };
    const controller = new ResponsePolicyController(service as never);
    expect(() => controller.update('other', validSave(), 'tenant-a', {} as never)).toThrow(BadRequestException);
    expect(service.saveResponsePolicy).not.toHaveBeenCalled();
  });
});
