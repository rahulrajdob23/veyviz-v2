import { ResponsePolicyFollowUpChoicesService } from './response-policy-follow-up.service';
import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';

describe('staff follow-up choices', () => {
  const policy = { tenantId: 'tenant', selectors: [{ registryIds: ['camera'] }] } as never;
  const user = { sub: 'admin', roles: ['admin'], principalType: 'user' } as never;
  function fixture() {
    const workflow = { workflowId: 'north', name: 'North', revision: 'r1', cameraIds: ['camera'] };
    const selected = { workflow: { id: 'north', name: 'North', cameraIds: ['camera'] }, policy: { revision: 'r1', attendanceDueMs: 60000, transitionRoles: { accept: ['worker'], attend: ['worker'], resolve: ['worker'] } } };
    const ledger = { taskPolicyList: jest.fn().mockResolvedValue({ items: [workflow], nextCursor: null }), taskPolicyRead: jest.fn().mockResolvedValue(selected) };
    const iam = { readStaffLabels: jest.fn().mockResolvedValue({available:false}), listUserPrincipals: jest.fn().mockResolvedValue({ data: [{ id: 'staff', sub: 'staff', enabled: true, username: 'Staff' }] }), readStaffEnabled: jest.fn().mockResolvedValue({ available: true, items: [{ id: 'staff', enabled: true }] }), resolveTaskRoles: jest.fn().mockResolvedValue({ activeRoleIds: ['worker'], matchedRoleIds: ['worker'] }) };
    const permissions = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera']), resolvePermissions: jest.fn().mockImplementation(async (_tenant, _type, id) => id === 'admin' ? ['iam.bindings.read'] : ['operations.ledger.read', 'operations.events.review']) };
    return { ledger, iam, permissions, service: new ResponsePolicyFollowUpChoicesService(ledger as never, iam as never, permissions as never) };
  }
  it('returns only staff with current task roles and camera permissions, and denies unavailable scope or roles', async () => {
    const f = fixture();
    await expect(f.service.list({ policy }, 'tenant', user)).resolves.toMatchObject({ items: [{ workflowId: 'north', principals: [{ id: 'staff', label: 'Staff' }] }] });
    f.iam.listUserPrincipals.mockResolvedValueOnce({ data: [{ id: 'staff', sub: 'staff', enabled: true }] });
    await expect(f.service.list({ policy }, 'tenant', user)).resolves.toMatchObject({ items: [{ principals: [] }] });
    f.iam.listUserPrincipals.mockResolvedValueOnce({ data: [{ id: 'staff', sub: 'staff', enabled: false, username: 'Staff' }] });
    await expect(f.service.list({ policy }, 'tenant', user)).resolves.toMatchObject({ items: [{ principals: [] }] });
    f.ledger.taskPolicyRead.mockResolvedValueOnce({ workflow: { id: 'north', name: 'North', cameraIds: ['camera'] }, policy: { revision: 'changed', transitionRoles: { accept: ['worker'], attend: ['worker'], resolve: ['worker'] } } });
    await expect(f.service.list({ policy }, 'tenant', user)).rejects.toThrow('Staff choices unavailable');
    f.iam.resolveTaskRoles.mockResolvedValue({ activeRoleIds: ['worker'], matchedRoleIds: [] });
    await expect(f.service.list({ policy }, 'tenant', user)).resolves.toMatchObject({ items: [{ principals: [] }] });
    f.permissions.resolveAllowedCameraIds.mockResolvedValue([]);
    await expect(f.service.list({ policy }, 'tenant', user)).rejects.toThrow('Staff choices unavailable');
  });
  it('revalidates the selected workflow and enabled staff before accepting a change', async () => {
    const f = fixture();
    const configured = { tenantId: 'tenant', selectors: [{ registryIds: ['camera'] }], followUp: { workflow: 'operations_ledger', workflowId: 'north', taskPolicyRevision: 'r1', ownerId: 'staff', verificationRequired: true } } as never;
    await expect(f.service.validate(configured, 'tenant', user)).resolves.toBe(true);
    f.iam.readStaffEnabled.mockResolvedValueOnce({ available: true, items: [{ id: 'staff', enabled: false }] });
    await expect(f.service.validate(configured, 'tenant', user)).resolves.toBe(false);
    f.permissions.resolveAllowedCameraIds.mockResolvedValueOnce(['wrong-camera']);
    await expect(f.service.validate(configured, 'tenant', user)).resolves.toBe(false);
    f.ledger.taskPolicyRead.mockResolvedValueOnce({ workflow: { id: 'north', name: 'North', cameraIds: ['camera'] }, policy: { revision: 'r2', transitionRoles: { accept: ['worker'], attend: ['worker'], resolve: ['worker'] } } });
    await expect(f.service.validate(configured, 'tenant', user)).resolves.toBe(false);
  });
  it('returns an opt-in current pair decision without changing the legacy response shape', async () => {
    const f=fixture(); const selected={workflow:{id:'north',name:'North',cameraIds:['camera']},policy:{revision:'r1',attendanceDueMs:60000,acceptanceDueMs:1000,transitionRoles:{accept:['worker'],attend:['worker'],resolve:['worker']}}};
    f.ledger.taskPolicyRead.mockResolvedValue(selected);f.iam.readStaffEnabled.mockResolvedValue({available:true,items:[{id:'staff',enabled:true},{id:'backup',enabled:true}]});
    const configured={tenantId:'tenant',selectors:[{registryIds:['camera']}],followUp:{workflow:'operations_ledger',workflowId:'north',taskPolicyRevision:'r1',ownerId:'staff',backupId:'backup',verificationRequired:true}} as never;
    expect(await f.service.list({policy:configured},'tenant',user)).not.toHaveProperty('selectionValid');
    await expect(f.service.list({policy:configured,validateSelection:true},'tenant',user)).resolves.toMatchObject({selectionValid:true});
    f.iam.readStaffEnabled.mockResolvedValueOnce({available:true,items:[{id:'staff',enabled:true},{id:'backup',enabled:false}]});
    await expect(f.service.list({policy:configured,validateSelection:true},'tenant',user)).resolves.toMatchObject({selectionValid:false});
    f.iam.resolveTaskRoles.mockResolvedValueOnce({matchedRoleIds:[]});
    await expect(f.service.validate(configured,'tenant',user)).resolves.toBe(false);
    await expect(f.service.validate(configured,'foreign',user)).resolves.toBe(false);
    f.ledger.taskPolicyRead.mockResolvedValueOnce({...selected,policy:{...selected.policy,revision:'r2'}});
    await expect(f.service.validate(configured,'tenant',user)).resolves.toBe(false);
  });

  it('returns exact selected labels only while both scoped validations remain current',async()=>{
    const f=fixture();const selected={workflow:{id:'north',name:'North',cameraIds:['camera']},policy:{revision:'r1',attendanceDueMs:60000,acceptanceDueMs:1000,transitionRoles:{accept:['worker'],attend:['worker'],resolve:['worker']}}};f.ledger.taskPolicyRead.mockResolvedValue(selected);
    f.iam.readStaffEnabled.mockResolvedValue({available:true,items:[{id:'staff',enabled:true},{id:'backup',enabled:true}]});f.iam.readStaffLabels.mockResolvedValue({available:true,items:[{id:'staff',label:'Alice'},{id:'backup',label:'Backup'}]});
    const configured={tenantId:'tenant',selectors:[{registryIds:['camera']}],followUp:{workflow:'operations_ledger',workflowId:'north',taskPolicyRevision:'r1',ownerId:'staff',backupId:'backup',verificationRequired:true}} as never;
    await expect(f.service.list({policy:configured,validateSelection:true},'tenant',user)).resolves.toMatchObject({selectionValid:true,items:[{workflowId:'north',name:'North',revision:'r1',attendanceDueMs:60000,acceptanceDueMs:1000}],selectedLabels:[{id:'staff',label:'Alice'},{id:'backup',label:'Backup'}]});expect(f.iam.readStaffLabels).toHaveBeenCalledWith('tenant',['staff','backup']);expect(f.ledger.taskPolicyList).not.toHaveBeenCalled();
    f.iam.readStaffLabels.mockResolvedValueOnce({available:false});const unavailable=await f.service.list({policy:configured,validateSelection:true},'tenant',user);expect(unavailable).toMatchObject({selectionValid:true});expect(unavailable).not.toHaveProperty('selectedLabels');
    f.iam.readStaffLabels.mockImplementationOnce(async()=>{f.iam.readStaffEnabled.mockResolvedValueOnce({available:true,items:[{id:'staff',enabled:true},{id:'backup',enabled:false}]});return {available:true,items:[{id:'staff',label:'Alice'},{id:'backup',label:'Backup'}]};});
    const revoked=await f.service.list({policy:configured,validateSelection:true},'tenant',user);expect(revoked).toMatchObject({selectionValid:false});expect(revoked).not.toHaveProperty('selectedLabels');
    f.iam.readStaffLabels.mockImplementationOnce(async()=>{f.permissions.resolveAllowedCameraIds.mockResolvedValue(['wrong-camera']);return {available:true,items:[{id:'staff',label:'Alice'},{id:'backup',label:'Backup'}]};});
    const wrongCamera=await f.service.list({policy:configured,validateSelection:true},'tenant',user);expect(wrongCamera).toMatchObject({selectionValid:false});expect(wrongCamera).not.toHaveProperty('selectedLabels');f.permissions.resolveAllowedCameraIds.mockResolvedValue(['camera']);
    f.iam.readStaffLabels.mockImplementationOnce(async()=>{f.ledger.taskPolicyRead.mockResolvedValue({...selected,policy:{...selected.policy,revision:'r2'}});return {available:true,items:[{id:'staff',label:'Alice'},{id:'backup',label:'Backup'}]};});
    const changed=await f.service.list({policy:configured,validateSelection:true},'tenant',user);expect(changed).toMatchObject({selectionValid:false});expect(changed).not.toHaveProperty('selectedLabels');
    await expect(f.service.list({policy:configured,validateSelection:true},'foreign',user)).rejects.toThrow('Staff choices unavailable');
  });

  it('validates a V2 workflow through current tenant, camera and exact workflow revision checks',async()=>{
    const f=fixture();const configured=ResponsePolicyV2Schema.parse({schemaVersion:'responsePolicyV2',tenantId:'tenant',policyId:'policy',revision:1,state:'draft',effectiveFrom:0,
      location:{kind:'camera',id:'camera',siteId:'site',revision:'revision'},selectors:[{id:'a',kind:'alert_type',sourceId:'custom-a',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera']}],
      stages:[{id:'stage',severity:'medium',requires:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'a'}},routeRefs:[]}],
      freshnessMs:60000,maxGapMs:1000,maxClockErrorMs:1000,allowedLatenessMs:1000,maxSources:1,crossClassReasons:[],clear:'manual',acknowledgement:'record_only',cooldownMs:0,
      inFlightRevision:'pinned_until_case_close',withdrawal:'suppress_actions_retain_case',staleEmergency:'history_only',
      followUp:{workflow:'operations_ledger',workflowId:'north',taskPolicyRevision:'r1',ownerId:'staff',verificationRequired:true}});
    await expect(f.service.list({policy:configured,validateSelection:true},'tenant',user)).resolves.toMatchObject({selectionValid:true,items:[{workflowId:'north',revision:'r1'}]});
    await expect(f.service.list({policy:configured,validateSelection:true},'foreign',user)).rejects.toThrow('Staff choices unavailable');
    f.permissions.resolveAllowedCameraIds.mockResolvedValueOnce(['other']);await expect(f.service.list({policy:configured,validateSelection:true},'tenant',user)).rejects.toThrow('Staff choices unavailable');
    f.ledger.taskPolicyRead.mockResolvedValueOnce({workflow:{id:'north',name:'North',cameraIds:['camera']},policy:{revision:'r2',attendanceDueMs:60000,transitionRoles:{accept:['worker'],attend:['worker'],resolve:['worker']}}});
    await expect(f.service.list({policy:configured,validateSelection:true},'tenant',user)).resolves.toMatchObject({selectionValid:false});
  });

});
