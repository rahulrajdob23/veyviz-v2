import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { RedisPublisherRenewExpiryV1Schema } from '@veyviz/contracts/dist/redis-alert-publisher-mapping-v1';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import {ROLES_KEY} from '../../auth/roles.decorator';
import { RedisPublishersController } from './redis-publishers.controller';
import { RedisPublishersService } from './redis-publishers.service';
import { RedisPublisherAlertAttachSchema, RedisPublisherCreateSchema } from '../../dto/redis-publisher.dto';

describe('RedisPublishersController', () => {
  const service = {
    list: jest.fn(),
    create: jest.fn(),
    attachAlertMapping: jest.fn(),
    get: jest.fn(),
    rotatePassword: jest.fn(),
    revoke: jest.fn(),
    reactivate: jest.fn(),
    renewExpiry: jest.fn(),
    delete: jest.fn(),
    handoff: jest.fn(),
    runtimeStatus: jest.fn(),
    canary: jest.fn(),
    aclFragment: jest.fn(),
    caCertificate: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('accepts only owner-free mapping input and forwards an authenticated tenant actor', () => {
    const attach={serviceClientId:'client-a',expectedGeneration:'gen_0123456789abcdef0123456789abcdef'};
    expect(RedisPublisherAlertAttachSchema.safeParse({...attach,actorId:'forged'}).success).toBe(false);
    expect(RedisPublisherCreateSchema.safeParse({publisherId:'p',displayName:'P',allowedStreams:['analytics:stream'],alertServiceClientId:'client-a',associationId:'forged'}).success).toBe(false);
    const create={publisherId:'p',displayName:'P',allowedStreams:['analytics:stream']};
    for(const key of ['humanBearer','humanBodyHash','permissionId','actorType'])
      expect(RedisPublisherCreateSchema.safeParse({...create,alertServiceClientId:'client-a',[key]:'forged'}).success).toBe(false);
    expect(RedisPublisherCreateSchema.parse({...create,legacyExtra:'ignored'})).toEqual(create);
    const controller=new RedisPublishersController(service as never);
    const req={user:{sub:'admin-a',principalType:'user',tenantId:'tenant-a'},headers:{authorization:'Bearer fixture'}} as never;
    controller.attachAlertMapping(attach,'tenant-a','publisher-a',req);
    expect(service.attachAlertMapping).toHaveBeenCalledWith('tenant-a','publisher-a',attach,'admin-a','fixture');
    expect(()=>controller.attachAlertMapping(attach,'other-tenant','publisher-a',req)).toThrow();
    expect(()=>controller.attachAlertMapping(attach,'tenant-a','publisher-a',{user:{sub:'machine',principalType:'service',tenantId:'tenant-a'}} as never)).toThrow();
  });

  it('uses service-identity admin permission for v1 Redis publisher management', () => {
    const permissions = Reflect.getMetadata(
      PERMISSIONS_KEY,
      RedisPublishersController.prototype.create,
    );

    expect(permissions).toEqual(['topology.service_identity.configure']);
    expect(Reflect.getMetadata(ROLES_KEY,RedisPublishersController.prototype.create)).toEqual(['admin']);
  });

  it('renewal uses the existing admin permission and forwards only the authenticated human identity', () => {
    const action = RedisPublishersController.prototype.renewExpiry;
    expect(Reflect.getMetadata(PERMISSIONS_KEY, action)).toEqual(['topology.service_identity.configure']);
    expect(Reflect.getMetadata(ROLES_KEY, action)).toEqual(['admin']);
    const body = {
      expectedGeneration: 'gen_1', expectedExpiresAt: '2026-11-20T12:00:00.000Z',
      expiresAt: '2026-11-21T13:20:00.000Z',
    };
    expect(RedisPublisherRenewExpiryV1Schema.safeParse({ ...body, actorId: 'forged' }).success).toBe(false);
    const controller = new RedisPublishersController(service as never);
    const req = { user: { sub: 'person', principalType: 'user', tenantId: 'tenant-a' }, headers: { authorization: 'Bearer fixture' } };
    expect(() => controller.renewExpiry(body, 'tenant-b', 'broker', req as never)).toThrow();
    expect(() => controller.renewExpiry(body, 'tenant-a', 'broker', {
      ...req, user: { ...req.user, principalType: 'client' },
    } as never)).toThrow();
    expect(service.renewExpiry).not.toHaveBeenCalled();
    controller.renewExpiry(body, 'tenant-a', 'broker', req as never);
    expect(service.renewExpiry).toHaveBeenCalledWith('tenant-a', 'broker', body, 'person', 'fixture');
  });

  it('refuses an association create without an authenticated actor before forwarding',async()=>{
    const module=await Test.createTestingModule({controllers:[RedisPublishersController],providers:[{provide:RedisPublishersService,useValue:service}]}).compile();
    const app=module.createNestApplication();await app.init();
    try{await request(app.getHttpServer()).post('/api/redis-publishers').send({publisherId:'broker-a',displayName:'Broker',allowedStreams:['analytics:measurements:v2'],
      measurementServiceClientId:'different-did-client'}).expect(401);expect(service.create).not.toHaveBeenCalled();}
    finally{await app.close();}
  });

  it('passes tenant, actor, and body to the create bridge', () => {
    const controller = new RedisPublishersController(service as never);

    controller.create(
      {
        publisherId: 'vendor-ai',
        displayName: 'Vendor AI',
        allowedStreams: ['img:stream'],
      },
      'demo',
      { user: { sub: 'admin-user' } } as never,
    );

    expect(service.create).toHaveBeenCalledWith(
      'demo',
      expect.objectContaining({ publisherId: 'vendor-ai' }),
      'admin-user',
    );
  });

  it('passes tenant to the Redis CA certificate bridge', () => {
    const controller = new RedisPublishersController(service as never);

    controller.caCertificate('demo');

    expect(service.caCertificate).toHaveBeenCalledWith('demo');
  });

  it('passes tenant and publisher to Redis publisher runtime status and canary bridges', () => {
    const controller = new RedisPublishersController(service as never);

    controller.runtimeStatus('demo');
    controller.publisherRuntimeStatus('demo', 'vendor-ai');
    controller.canary('demo', 'vendor-ai', {
      redisUrl: 'rediss://redis_vendor_ai_writer:secret@example.test:16379/0',
    });

    expect(service.runtimeStatus).toHaveBeenNthCalledWith(1, 'demo');
    expect(service.runtimeStatus).toHaveBeenNthCalledWith(
      2,
      'demo',
      'vendor-ai',
    );
    expect(service.canary).toHaveBeenCalledWith(
      'demo',
      'vendor-ai',
      expect.objectContaining({
        redisUrl: 'rediss://redis_vendor_ai_writer:secret@example.test:16379/0',
      }),
    );
  });

  it('passes tenant, publisher, and actor to the delete bridge', () => {
    const controller = new RedisPublishersController(service as never);

    controller.delete('demo', 'vendor-ai', {
      user: { sub: 'admin-user' },
    } as never);

    expect(service.delete).toHaveBeenCalledWith(
      'demo',
      'vendor-ai',
      'admin-user',
    );
  });

  it('routes Redis CA certificate requests before publisher id lookups', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [RedisPublishersController],
      providers: [
        {
          provide: RedisPublishersService,
          useValue: service,
        },
      ],
    }).compile();
    const app: INestApplication = moduleRef.createNestApplication();
    await app.init();
    service.caCertificate.mockResolvedValue({
      filename: 'veyviz-redis-ca.crt',
      pem: '-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----\n',
      sha256Hex: 'a'.repeat(64),
    });
    service.get.mockResolvedValue({ publisherId: 'ca-certificate' });

    try {
      await request(app.getHttpServer())
        .get('/api/redis-publishers/ca-certificate')
        .expect(200)
        .expect(({ body }) => {
          expect(body.filename).toBe('veyviz-redis-ca.crt');
        });

      expect(service.caCertificate).toHaveBeenCalled();
      expect(service.get).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});
