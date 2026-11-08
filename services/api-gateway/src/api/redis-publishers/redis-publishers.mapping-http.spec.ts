jest.mock('../../common/internal-tcp-client',()=>({createInternalTcpClient:jest.fn(()=>({close:jest.fn(),send:jest.fn()}))}));
import {Test} from '@nestjs/testing';
import request from 'supertest';
import {RedisPublishersController} from './redis-publishers.controller';
import {RedisPublishersService} from './redis-publishers.service';
import {createInternalTcpClient} from '../../common/internal-tcp-client';

describe('mapping authorization HTTP boundary',()=>{
  it('returns 200 no-store only for a verified human with current IAM permission',async()=>{
    const permissions={resolvePermissions:jest.fn().mockResolvedValue(['topology.service_identity.configure'])};
    const service=new RedisPublishersService(permissions as never);
    const module=await Test.createTestingModule({controllers:[RedisPublishersController],providers:[{provide:RedisPublishersService,useValue:service}]}).compile();
    const app=module.createNestApplication();
    // The application OIDC guard is outside this focused mount; this middleware supplies its verified-user result.
    app.use((req:any,_res:any,next:()=>void)=>{if(req.headers['x-fixture-human']==='yes')req.user={sub:'person',tenantId:'tenant',principalType:'user',roles:['admin']};next();});
    await app.init();
    const body={version:1,nonce:'1a2b3c4d-0000-4000-8000-000000000000',operation:'attach',tenantId:'tenant',publisherId:'publisher',
      producerGeneration:'gen_1',serviceClientId:'client',bodyHash:'a'.repeat(64)};
    try{
      const ok=await request(app.getHttpServer()).post('/api/redis-publishers/mapping-authorization').set('x-fixture-human','yes').send(body).expect(200);
      expect(ok.headers['cache-control']).toBe('no-store');expect(ok.body).toMatchObject({intent:body,actorId:'person',runtimeAvailable:false});
      await request(app.getHttpServer()).post('/api/redis-publishers/mapping-authorization').send(body).expect(401);
      permissions.resolvePermissions.mockResolvedValueOnce([]);
      await request(app.getHttpServer()).post('/api/redis-publishers/mapping-authorization').set('x-fixture-human','yes').send(body).expect(403);
      expect(permissions.resolvePermissions).toHaveBeenCalledTimes(2);
      expect(jest.mocked(createInternalTcpClient).mock.results[0].value.send).not.toHaveBeenCalled();
    }finally{await app.close();}
  });
});
