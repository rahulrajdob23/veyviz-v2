import {Test} from '@nestjs/testing';
import type {INestApplication} from '@nestjs/common';
import type {Request,Response,NextFunction} from 'express';
import * as request from 'supertest';
import {PermissionsResolverService} from '../../auth/permissions-resolver.service';
import {AiRuleMeasurementsService} from './ai-rule-measurements.service';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { InternalOrServiceClientMediaIngestGuard } from '../../auth/internal-or-service-client-media-ingest.guard';
import { AiRuleMeasurementsController } from './ai-rule-measurements.controller';
it.each([['issueCaptureChallenge','measurement-frames/v2/capture-challenge'],['ingestFreshAssignedFrame','measurement-frames/v2/assigned/fresh']] as const)('registers the guarded %s machine door', (name,path)=>{
 const method=AiRuleMeasurementsController.prototype[name];expect(Reflect.getMetadata(PATH_METADATA,method)).toBe(path);expect(Reflect.getMetadata(GUARDS_METADATA,method)).toContain(InternalOrServiceClientMediaIngestGuard);
});
it('forwards the verified principal and work header to the fresh owner service',()=>{
 const service={issueCaptureChallenge:jest.fn(),ingestFreshAssignedFrame:jest.fn()},controller=new AiRuleMeasurementsController(service as never);
 const user={sub:'worker',tenantId:'tenant-a',principalType:'client',authnMethod:'service-client-mtls'},body={version:1},header='claim';
 controller.issueCaptureChallenge('tenant-a',body,{user} as never,header);controller.ingestFreshAssignedFrame('tenant-a',body,{user} as never,header);
 expect(service.issueCaptureChallenge).toHaveBeenCalledWith('tenant-a',body,user,header);expect(service.ingestFreshAssignedFrame).toHaveBeenCalledWith('tenant-a',body,user,header);
});


describe('capture machine routes through HTTP and the real guard',()=>{
 const originalToken=process.env.INTERNAL_SERVICE_TOKEN;
 let app:INestApplication;let principal:{sub:string;tenantId:string;principalType:'client';authnMethod:'service-client-mtls';permissions:string[]}|undefined;
 const resolver={resolvePermissions:jest.fn(),resolveAllowedCameraIds:jest.fn()};
 const service={issueCaptureChallenge:jest.fn(),ingestFreshAssignedFrame:jest.fn()};
 beforeEach(async()=>{
  process.env.INTERNAL_SERVICE_TOKEN='fixture-token';principal={sub:'worker',tenantId:'tenant-a',principalType:'client',authnMethod:'service-client-mtls',permissions:[]};
  resolver.resolvePermissions.mockReset().mockResolvedValue(['topology.ai_rule_measurements.ingest']);resolver.resolveAllowedCameraIds.mockReset().mockResolvedValue(['camera-a']);
  service.issueCaptureChallenge.mockReset().mockResolvedValue({data:{accepted:true}});service.ingestFreshAssignedFrame.mockReset().mockResolvedValue({data:{accepted:true}});
  const module=await Test.createTestingModule({controllers:[AiRuleMeasurementsController],providers:[InternalOrServiceClientMediaIngestGuard,{provide:PermissionsResolverService,useValue:resolver},{provide:AiRuleMeasurementsService,useValue:service}]}).compile();
  app=module.createNestApplication();app.use((req:Request&{user?:typeof principal},_res:Response,next:NextFunction)=>{req.user=principal;next();});await app.init();
 });
 afterEach(async()=>{if(app)await app.close();if(originalToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=originalToken;});
 it.each([
  ['/api/topology/measurement-frames/v2/capture-challenge','issueCaptureChallenge',{version:1,eventId:'frame-a',registryId:'camera-a',measurementBindingIds:['binding-a']}],
  ['/api/topology/measurement-frames/v2/assigned/fresh','ingestFreshAssignedFrame',{version:1,nonce:'a'.repeat(64),frame:{registryId:'camera-a'}}],
 ] as const)('routes an authorized machine and refuses wrong scope before service on %s',async(path,method,body)=>{
  const call=service[method];await request(app.getHttpServer()).post(path).send(body).expect(201);expect(call).toHaveBeenCalledTimes(1);expect(call).toHaveBeenCalledWith('tenant-a',body,principal,undefined);call.mockClear();
  resolver.resolvePermissions.mockResolvedValueOnce([]);await request(app.getHttpServer()).post(path).send(body).expect(403);expect(call).not.toHaveBeenCalled();
  resolver.resolveAllowedCameraIds.mockResolvedValueOnce(['foreign']);await request(app.getHttpServer()).post(path).send(body).expect(403);expect(call).not.toHaveBeenCalled();
  principal=undefined;await request(app.getHttpServer()).post(path).set('x-internal-token','fixture-token').send(body).expect(403);expect(call).not.toHaveBeenCalled();
 });
});
