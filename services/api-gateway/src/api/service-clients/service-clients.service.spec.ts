import { ServiceClientRegistryUpdateSchema } from '../../dto/service-client.dto';
jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { BadRequestException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ServiceClientsService } from './service-clients.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('ServiceClientsService owner boundary', () => {
  const originalEnv = process.env;
  const identityClient = {
    send: jest.fn(),
    close: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockedCreateInternalTcpClient.mockReset();
    mockedCreateInternalTcpClient.mockReturnValue(identityClient as never);
    process.env = {
      ...originalEnv,
      INTERNAL_SERVICE_TOKEN: 'test-internal-token',
      DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN: 'test-internal-token',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('requires verified human and camera scope and current eligible owner proof before a pending grant',async()=>{
    const resolver={resolveAllowedCameraIds:jest.fn().mockResolvedValue(['registry'])};
    const tenancyClient={send:jest.fn().mockReturnValue(of({version:1,tenantId:'tenant-a',planId:null,planRevision:null,entitlementRevision:null,status:'unavailable',reason:'plan_revision_mismatch'})),close:jest.fn().mockResolvedValue(undefined)};
    mockedCreateInternalTcpClient.mockReturnValueOnce(identityClient as never).mockReturnValue(tenancyClient as never);
    const service=new ServiceClientsService(resolver as never);
    const user={sub:'admin',tenantId:'tenant-a',roles:['admin'],permissions:[],raw:{},principalType:'user' as const,authnMethod:'bearer' as const};
    const change={registryId:'registry',assignmentId:'queue',measurementBindingIds:['queue'],commandId:'grant',action:'grant',expectedGeneration:0,reason:'approved',
      holder:{installationRef:'install',sessionEpoch:1,sourceInstanceId:'source',expiresAt:new Date(Date.now()+60_000).toISOString()}};
    expect(ServiceClientRegistryUpdateSchema.safeParse({measurementWorkAssignment:change,actorId:'forged'}).success).toBe(false);
    expect(ServiceClientRegistryUpdateSchema.safeParse({measurementWorkAssignment:change,displayName:'unsafe combined update'}).success).toBe(false);
    expect(ServiceClientRegistryUpdateSchema.safeParse({measurementWorkAssignment:change}).success).toBe(true);
    for(const principal of [undefined,{...user,principalType:'client' as const},{...user,principalType:'device' as const},{...user,authnMethod:undefined},{...user,authnMethod:'dashboard-ticket' as const},{...user,sub:'unknown'}])
      await expect(service.updateServiceClient('tenant-a','worker',{measurementWorkAssignment:change},'admin',principal)).rejects.toMatchObject({name:'ForbiddenException'});
    await expect(service.updateServiceClient('tenant-a','worker',{measurementWorkAssignment:{...change,tenantId:'forged'}},'admin',user)).rejects.toThrow();
    await expect(service.updateServiceClient('tenant-a','worker',{measurementWorkAssignment:change},'admin',user)).rejects.toMatchObject({response:{code:'MEASUREMENT_ENTITLEMENT_UNAVAILABLE'}});
    resolver.resolveAllowedCameraIds.mockResolvedValue([]);
    await expect(service.updateServiceClient('tenant-a','worker',{measurementWorkAssignment:change},'admin',user)).rejects.toMatchObject({name:'ForbiddenException'});
    expect(resolver.resolveAllowedCameraIds).toHaveBeenCalledTimes(2);
    expect(identityClient.send).not.toHaveBeenCalled();
    resolver.resolveAllowedCameraIds.mockResolvedValue(['registry']);
    for(const response of [null, {}, {version:1,tenantId:'tenant-a',planId:'synthetic-unit-plan',planRevision:1,entitlementRevision:1,status:'ineligible',reason:'plan_excludes_ai'},
      {version:1,tenantId:'other',planId:'synthetic-unit-plan',planRevision:1,entitlementRevision:1,status:'eligible',reason:'plan_includes_ai'}]) {
      tenancyClient.send.mockReturnValueOnce(of(response));
      await expect(service.updateServiceClient('tenant-a','worker',{measurementWorkAssignment:change},'admin',user)).rejects.toMatchObject({response:{code:'MEASUREMENT_ENTITLEMENT_UNAVAILABLE'}});
      expect(identityClient.send).not.toHaveBeenCalled();
    }
    tenancyClient.send.mockReturnValueOnce(of({version:1,tenantId:'tenant-a',planId:'synthetic-unit-plan',planRevision:1,entitlementRevision:1,status:'eligible',reason:'plan_includes_ai'}));
    identityClient.send.mockReturnValueOnce(of({data:{result:'pending_writer_ack'}}));
    await expect(service.updateServiceClient('tenant-a','worker',{measurementWorkAssignment:change},'admin',user)).resolves.toEqual({data:{result:'pending_writer_ack'}});
    expect(identityClient.send).toHaveBeenCalledTimes(1);
    const sent=identityClient.send.mock.calls[0][1];
    expect(sent.measurementWorkAuthority).toEqual({actorId:'admin',principalType:'user',permissionId:'topology.service_identity.configure',reason:'approved',allowedRegistryIds:['registry'],version:2,action:'grant',measurementEntitled:true,planDecision:{version:1,tenantId:'tenant-a',planId:'synthetic-unit-plan',planRevision:1,entitlementRevision:1,status:'eligible',reason:'plan_includes_ai'}});
    expect(sent.actorId).toBe('admin');
    const {holder:_holder,...rest}=change;
    const revoke={...rest,commandId:'revoke',action:'revoke',expectedGeneration:1};
    const readCount=tenancyClient.send.mock.calls.length;
    identityClient.send.mockReturnValueOnce(of({data:{result:'pending_writer_ack'}}));
    await expect(service.updateServiceClient('tenant-a','worker',{measurementWorkAssignment:revoke},'admin',user)).resolves.toEqual({data:{result:'pending_writer_ack'}});
    expect(tenancyClient.send).toHaveBeenCalledTimes(readCount);
    expect(identityClient.send.mock.calls[1][1].measurementWorkAuthority).toEqual({actorId:'admin',principalType:'user',permissionId:'topology.service_identity.configure',reason:'approved',allowedRegistryIds:['registry'],version:2,action:'revoke'});
  });

  it('owns only the device-identity RPC client', () => {
    new ServiceClientsService();

    expect(mockedCreateInternalTcpClient).toHaveBeenCalledTimes(1);
    expect(mockedCreateInternalTcpClient).toHaveBeenCalledWith(
      expect.objectContaining({
        defaultHost: 'device-identity-service',
        defaultPort: 7012,
        hostEnvKeys: ['DEVICE_IDENTITY_SERVICE_HOST', 'DEVICE_IDENTITY_HOST'],
        portEnvKeys: ['DEVICE_IDENTITY_SERVICE_PORT', 'DEVICE_IDENTITY_PORT'],
      }),
    );
  });

  it('does not build the runtime bundle or parse provider policy env', async () => {
    process.env.INGEST_API_BASE = 'https://gateway-must-not-use.invalid';
    process.env.FORENSICS_PROCESSOR_ENABLED = 'false';
    const ownerResponse = {
      data: {
        clientId: 'sync-reader',
        topologySnapshotEndpoint:
          'https://owner.example/ingest-api/api/topology/snapshot',
      },
    };
    identityClient.send.mockReturnValue(of(ownerResponse));
    const service = new ServiceClientsService();

    await expect(
      service.issueBootstrapToken(
        'tenant-a',
        { clientId: 'sync-reader' },
        'admin-a',
      ),
    ).resolves.toBe(ownerResponse);
    await expect(service.getWebhookPolicy('tenant-a')).resolves.toBe(
      ownerResponse,
    );

    expect(identityClient.send).toHaveBeenNthCalledWith(
      1,
      { cmd: 'service-client.bootstrap-token.issue' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'admin-a',
        body: { clientId: 'sync-reader' },
      }),
    );
    expect(identityClient.send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'service-client.webhook-policy.get' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('preserves tenant scope and forwards subscription input unchanged', async () => {
    identityClient.send.mockReturnValue(of({ data: { enabled: true } }));
    const service = new ServiceClientsService();
    const body = {
      enabled: true,
      webhookUrl: 'https://receiver.example/topology',
      signingSecret: 'owner-decides-this-policy',
      subscribedEvents: ['topology.camera.upsert'],
    };

    await service.updateTopologySyncConfig('tenant-a', 'sync-reader', body);

    expect(identityClient.send).toHaveBeenCalledWith(
      { cmd: 'service-client.integration-subscription.upsert' },
      {
        tenantId: 'tenant-a',
        clientId: 'sync-reader',
        domain: 'topology',
        body,
        internalToken: 'test-internal-token',
      },
    );
  });

  it('translates owner validation errors without making policy decisions', async () => {
    identityClient.send.mockReturnValue(
      throwError(() => ({
        statusCode: 400,
        message:
          'watchlist sync accepts only watchlist events; invalid events: topology.camera.upsert',
      })),
    );
    const service = new ServiceClientsService();

    await expect(
      service.updateWatchlistSyncConfig('tenant-a', 'sync-reader', {
        subscribedEvents: ['topology.camera.upsert'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('bridges registry lifecycle commands to the identity owner', async () => {
    identityClient.send.mockImplementation((pattern: { cmd: string }) =>
      of({ data: { command: pattern.cmd } }),
    );
    const service = new ServiceClientsService();

    await service.listServiceClients('tenant-a');
    await service.createServiceClient(
      'tenant-a',
      { clientId: 'processor-a', displayName: 'Processor A' },
      'admin-a',
    );
    await service.revokeServiceClientActiveCertificate(
      'tenant-a',
      'processor-a',
      'admin-a',
    );

    expect(identityClient.send.mock.calls.map(([pattern]) => pattern)).toEqual([
      { cmd: 'service-client.registry.list' },
      { cmd: 'service-client.registry.create' },
      { cmd: 'service-client.certificate.revoke-active' },
    ]);
  });

  it('closes its RPC client during shutdown', async () => {
    const service = new ServiceClientsService();

    await service.onModuleDestroy();

    expect(identityClient.close).toHaveBeenCalledTimes(1);
  });
});
