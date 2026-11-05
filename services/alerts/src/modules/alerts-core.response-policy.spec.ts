import 'reflect-metadata';
import { ForbiddenException, type FactoryProvider, type Provider } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { AlertsCoreModule } from './alerts-core.module';
import { ResponsePolicyOwnerController } from '../response-policy/response-policy.owner.controller';
import { ResponsePolicyOwner } from '../response-policy/response-policy.owner';
import { RESPONSE_POLICY_MODEL } from '../response-policy/response-policy.store';
import { ResponsePolicyTopologyScope } from '../response-policy/response-policy.topology-scope';
import {PolicyNotificationRoutes} from '../notification-decisions/policy-notification-routes';
import {ResponsePolicyRouteOwnerController} from '../response-policy/response-policy-route.owner.controller';
import {ResponsePolicyRouteOwner} from '../response-policy/response-policy-route.owner';

describe('Alerts response policy module registration', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const originalTokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
  afterAll(() => {
    if (originalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    if (originalTokenFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = originalTokenFile;
  });

  it('resolves the registered controller and owner against the Alerts connection and enforces the internal envelope', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'module-test-token';
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const controllers = Reflect.getMetadata('controllers', AlertsCoreModule) as unknown[];
    const providers = Reflect.getMetadata('providers', AlertsCoreModule) as Provider[];
    expect(controllers).toContain(ResponsePolicyOwnerController);
    expect(controllers).toContain(ResponsePolicyRouteOwnerController);
    const topologyProvider=providers.find(provider=>typeof provider==='object'&&provider!==null&&'provide' in provider&&provider.provide===ResponsePolicyTopologyScope) as FactoryProvider;
    expect(topologyProvider.inject).toEqual([PolicyNotificationRoutes]);
    expect(providers.some(provider=>typeof provider==='object'&&provider!==null&&'provide' in provider&&provider.provide===ResponsePolicyRouteOwner)).toBe(true);
    const ownerProvider = providers.find(provider => typeof provider === 'object' && provider !== null &&
      'provide' in provider && provider.provide === ResponsePolicyOwner) as FactoryProvider;
    expect(ownerProvider.inject).toEqual([getConnectionToken(), ResponsePolicyTopologyScope]);

    const query = { sort: jest.fn(), limit: jest.fn(), select: jest.fn(), lean: jest.fn(), exec: jest.fn().mockResolvedValue([]) };
    query.sort.mockReturnValue(query); query.limit.mockReturnValue(query); query.select.mockReturnValue(query); query.lean.mockReturnValue(query);
    const model = { find: jest.fn().mockReturnValue(query) };
    const connection = { model: jest.fn().mockReturnValue(model) };
    const moduleRef = await Test.createTestingModule({
      controllers: [ResponsePolicyOwnerController],
      providers: [ownerProvider, topologyProvider,{provide:PolicyNotificationRoutes,useValue:{allows:jest.fn(async()=>false)}}, { provide: getConnectionToken(), useValue: connection }],
    }).compile();
    try {
      const controller = moduleRef.get(ResponsePolicyOwnerController);
      const request = { internalToken: 'module-test-token', tenantId: 'tenant-a', actorId: 'operator', actorType: 'user',
        permissionId: 'alerts.response_policies.read', allowedCameraIds: ['camera-a'] };
      await expect(controller.list(request)).resolves.toEqual({ data: { policies: [], nextCursor: '' }, runtimeAvailable: false });
      expect(connection.model).toHaveBeenCalledWith(RESPONSE_POLICY_MODEL);
      expect(model.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', kind: 'head', key: 'head' });
      await expect(controller.list({ ...request, internalToken: 'wrong' })).rejects.toBeInstanceOf(ForbiddenException);
      expect(model.find).toHaveBeenCalledTimes(1);
    } finally {
      await moduleRef.close();
    }
  });
});
