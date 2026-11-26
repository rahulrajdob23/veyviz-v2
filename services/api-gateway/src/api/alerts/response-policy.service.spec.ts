jest.mock('../../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
import { of } from 'rxjs';
import { UnauthorizedException } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { AlertsService } from './alerts.service';
import type { RequestUser } from '../../auth/types';

describe('AlertsService response-policy owner boundary', () => {
  const user: RequestUser = { sub: 'user-a', tenantId: 'tenant-a', principalType: 'user', principalIds: ['user-a'], roles: ['viewer'], permissions: [], raw: {} };
  const ownerResult = { data: [], runtimeAvailable: false };
  function setup() {
    const send = jest.fn().mockReturnValue(of(ownerResult));
    (createInternalTcpClient as jest.Mock).mockReturnValue({ send });
    const resolveAllowedCameraIds = jest.fn().mockResolvedValue(['camera-a']);
    const service = new AlertsService({ resolveAllowedCameraIds } as never, { currentLocale: () => 'en' } as never, {} as never);
    return { service, send, resolveAllowedCameraIds };
  }
  beforeEach(() => { jest.clearAllMocks(); process.env.INTERNAL_SERVICE_TOKEN = 'fixture-only'; });

  it.each(['read','save'] as const)('restricts producer time %s to configuring admins with Gateway-derived identity',async action=>{
    const {service,send,resolveAllowedCameraIds}=setup();
    const invoke=(principal:RequestUser)=>action==='read'
      ?service.readResponsePolicyProducerTime(body,'tenant-a',principal,'10.0.0.8')
      :service.saveResponsePolicyProducerTime(body,'tenant-a',principal,'10.0.0.8');
    const body={registryId:'camera-a',clientId:'producer-a',actorId:'forged',tenantId:'foreign'};
    await expect(invoke(user)).rejects.toBeDefined();expect(send).not.toHaveBeenCalled();
    const admin={...user,roles:['admin']};
    await expect(invoke({...admin,tenantId:'foreign'})).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(invoke({...admin,principalType:'client'})).rejects.toBeInstanceOf(UnauthorizedException);
    expect(send).not.toHaveBeenCalled();
    await expect(invoke(admin)).resolves.toEqual(ownerResult);
    expect(resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a','user',['user-a'],'alerts.response_policies.configure','10.0.0.8');
    expect(send).toHaveBeenCalledWith({cmd:`alerts.response-policy.producer-time.${action}.v1`},expect.objectContaining({body,
      tenantId:'tenant-a',actorId:'user-a',actorType:'user',permissionId:'alerts.response_policies.configure',allowedCameraIds:['camera-a'],internalToken:'fixture-only'}));
  });

  it.each([
    ['list', 'alerts.response-policy.list.v1', 'alerts.response_policies.read'],
    ['catalog', 'alerts.response-policy.catalog.v1', 'alerts.response_policies.read'],
    ['cameras', 'alerts.response-policy.cameras.v1', 'alerts.response_policies.read'],
    ['read', 'alerts.response-policy.read.v1', 'alerts.response_policies.read'],
    ['save', 'alerts.response-policy.save.v1', 'alerts.response_policies.configure'],
    ['withdraw', 'alerts.response-policy.withdraw.v1', 'alerts.response_policies.configure'],
    ['preview', 'alerts.response-policy.preview.v1', 'alerts.response_policies.read'],
    ['routeChoices','alerts.response-policy.route-choices.v1','alerts.response_policies.read'],
    ['routeSave','alerts.response-policy.route-save.v1','alerts.response_policies.configure'],
  ] as const)('binds %s to the exact owner command and scoped principal', async (action, command, permission) => {
    const { service, send, resolveAllowedCameraIds } = setup();
    const result = action === 'list' ? await service.listResponsePolicies({ limit: 5 }, 'tenant-a', user, '10.0.0.8')
      : action === 'cameras' ? await service.responsePolicyCameras({ limit: 10, cursor: 'owner-page', siteId: 'site-a' }, 'tenant-a', user, '10.0.0.8')
      : action === 'catalog' ? await service.responsePolicyCatalog('camera-a', 'tenant-a', user, '10.0.0.8')
      : action === 'read' ? await service.readResponsePolicy('policy-a', 2, 'tenant-a', user, '10.0.0.8')
      : action === 'save' ? await service.saveResponsePolicy({ policy: {}, expectedRevision: 0, commandId: 'cmd-a' }, 'tenant-a', user, '10.0.0.8')
      : action === 'withdraw' ? await service.withdrawResponsePolicy('policy-a', 2, 'tenant-a', user, '10.0.0.8')
      : action==='routeChoices'?await service.responsePolicyRouteChoices({policy:{},stageId:'stage'},'tenant-a',user,'10.0.0.8')
      : action==='routeSave'?await service.saveResponsePolicyRoute({policy:{},stageId:'stage'},'tenant-a',user,'10.0.0.8')
      : await service.previewResponsePolicy({ policy: {}, facts: [], now: 100 }, 'tenant-a', user, '10.0.0.8');
    expect(result).toEqual(ownerResult);
    expect(resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a', 'user', ['user-a'], permission, '10.0.0.8');
    expect(send).toHaveBeenCalledWith({ cmd: command }, expect.objectContaining({ tenantId: 'tenant-a', actorId: 'user-a', actorType: 'user', permissionId: permission, allowedCameraIds: ['camera-a'], internalToken: 'fixture-only' }));
    if (action === 'cameras') expect(send).toHaveBeenCalledWith({ cmd: command }, expect.objectContaining({ limit: 10, cursor: 'owner-page', siteId: 'site-a', allowedCameraIds: ['camera-a'] }));
  });

  it('forwards ledger choices only for configuring admins and actual camera scope',async()=>{
    const {service,send,resolveAllowedCameraIds}=setup(),admin={...user,roles:['admin']};
    await expect(service.responsePolicyLedgerChoices({policy:{},stageId:'stage'},'tenant-a',user)).rejects.toBeDefined();expect(send).not.toHaveBeenCalled();
    await service.responsePolicyLedgerChoices({policy:{},stageId:'stage'},'tenant-a',admin,'10.0.0.8');
    expect(resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a','user',['user-a'],'alerts.response_policies.configure','10.0.0.8');
    expect(send).toHaveBeenCalledWith({cmd:'alerts.response-policy.ledger-choices.v1'},expect.objectContaining({actorId:'user-a',allowedCameraIds:['camera-a']}));
  });

  it('forwards default-recipient reads only for configuring admins with actual camera scope',async()=>{
    const {service,send,resolveAllowedCameraIds}=setup(),admin={...user,roles:['admin']};
    await expect(service.responsePolicyDefaultRecipients({policy:{},stageId:'stage'},'tenant-a',user)).rejects.toBeDefined();expect(send).not.toHaveBeenCalled();
    await service.responsePolicyDefaultRecipients({policy:{},stageId:'stage'},'tenant-a',admin,'10.0.0.8');
    expect(resolveAllowedCameraIds).toHaveBeenCalledWith('tenant-a','user',['user-a'],'alerts.response_policies.configure','10.0.0.8');
    expect(send).toHaveBeenCalledWith({cmd:'alerts.response-policy.default-recipients.v1'},expect.objectContaining({actorId:'user-a',allowedCameraIds:['camera-a']}));
  });

  it.each([undefined, { ...user, tenantId: 'other' }, { ...user, principalType: 'client' }])('rejects non-tenant or non-user principals before RPC', async principal => {
    const { service, send, resolveAllowedCameraIds } = setup();
    await expect(service.previewResponsePolicy({ policy: {}, facts: [], now: 0 }, 'tenant-a', principal as RequestUser)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(resolveAllowedCameraIds).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['list', 'cameras', 'save', 'preview'] as const)('overwrites spoofed %s envelope fields with the resolved human scope', async action => {
    const { service, send } = setup();
    const spoofed = { tenantId: 'other-tenant', actorId: 'other-user', actorType: 'client',
      permissionId: 'unrelated.permission', allowedCameraIds: ['other-camera'], internalToken: 'caller-token' };
    if (action === 'list') await service.listResponsePolicies({ ...spoofed, limit: 5 }, 'tenant-a', user);
    else if (action === 'cameras') await service.responsePolicyCameras({ ...spoofed, limit: 10 }, 'tenant-a', user);
    else if (action === 'save') await service.saveResponsePolicy({ ...spoofed, policy: {}, expectedRevision: 0, commandId: 'command-a' }, 'tenant-a', user);
    else await service.previewResponsePolicy({ ...spoofed, policy: {}, facts: [], now: 0 }, 'tenant-a', user);
    expect(send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      tenantId: 'tenant-a', actorId: 'user-a', actorType: 'user', allowedCameraIds: ['camera-a'],
      permissionId: action === 'save' ? 'alerts.response_policies.configure' : 'alerts.response_policies.read',
      internalToken: 'fixture-only',
    }));
  });

  it('passes an empty camera scope without widening it', async () => {
    const { service, send, resolveAllowedCameraIds } = setup();
    resolveAllowedCameraIds.mockResolvedValue([]);
    await service.listResponsePolicies({}, 'tenant-a', user);
    expect(send).toHaveBeenCalledWith({ cmd: 'alerts.response-policy.list.v1' }, expect.objectContaining({ allowedCameraIds: [] }));
  });
});
