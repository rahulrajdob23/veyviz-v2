import { Readable, Writable } from 'node:stream';
import { EventEmitter } from 'node:events';
import {Test} from '@nestjs/testing';
import type {INestApplication} from '@nestjs/common';
import type {Request,Response,NextFunction} from 'express';
import request from 'supertest';
import {of} from 'rxjs';
import {MediaService} from './media.service';
import {StorageService} from '../../services/storage.service';
import {PermissionsResolverService} from '../../auth/permissions-resolver.service';
import {InternalOrServiceClientMediaIngestGuard} from '../../auth/internal-or-service-client-media-ingest.guard';
import { MediaController } from './media.controller';

describe('MediaController', () => {
  it('streams LPR snapshots through the tenant-scoped Product media service', async () => {
    const stream = Readable.from('abc');
    const output: Buffer[] = [];
    const mediaService = {
      streamLprVisitSnapshot: jest.fn().mockResolvedValue({
        statusCode: 200,
        contentType: 'image/jpeg',
        contentDisposition: 'inline; filename=snapshot.jpg',
        headers: {},
        contentLength: 3,
        stream,
      }),
    };
    const controller = new MediaController(mediaService as never);
    const res = Object.assign(new Writable({ write(chunk, _encoding, done) { output.push(Buffer.from(chunk)); done(); } }), { status: jest.fn().mockReturnThis(), setHeader: jest.fn() });

    await controller.streamLprVisitSnapshot(
      'visit-1',
      'exit',
      'tenant-a',
      Object.assign(new EventEmitter(), { user: { id: 'operator-1' }, ip: '127.0.0.1', headers: {} }) as never,
      res as never,
    );

    expect(mediaService.streamLprVisitSnapshot).toHaveBeenCalledWith({
      visitId: 'visit-1',
      kind: 'exit',
      tenantId: 'tenant-a',
      user: { id: 'operator-1' },
      sourceIp: '127.0.0.1',
      signal: expect.any(AbortSignal),
    });
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      'inline; filename=snapshot.jpg',
    );
    expect(Buffer.concat(output).toString()).toBe('abc');
  });

  it('rejects unsupported snapshot kinds instead of selecting entry evidence', async () => {
    const mediaService = { streamLprVisitSnapshot: jest.fn() };
    const controller = new MediaController(mediaService as never);
    await expect(
      controller.streamLprVisitSnapshot(
        'visit-1',
        'pass',
        'tenant-a',
        {} as never,
        {} as never,
      ),
    ).rejects.toThrow('kind must be entry or exit');
    expect(mediaService.streamLprVisitSnapshot).not.toHaveBeenCalled();
  });
});


describe('machine alert ingest through HTTP and its canonical-camera admission',()=>{
 const names=['INTERNAL_SERVICE_TOKEN','ALERTS_SERVICE_HOST','RECORDINGS_SERVICE_HOST','LPR_SERVICE_HOST'] as const,original=Object.fromEntries(names.map(name=>[name,process.env[name]]));let app:INestApplication;
 let principal:{sub:string;tenantId:string;principalType:'client';authnMethod:'service-client-mtls';permissions:string[]}|undefined;
 const resolver={resolvePermissions:jest.fn(),resolveAllowedCameraIds:jest.fn()},alertsSend=jest.fn();
 beforeEach(async()=>{process.env.INTERNAL_SERVICE_TOKEN='fixture-token';process.env.ALERTS_SERVICE_HOST='alerts';process.env.RECORDINGS_SERVICE_HOST='recordings';process.env.LPR_SERVICE_HOST='lpr';principal={sub:'client-a',tenantId:'tenant-a',principalType:'client',authnMethod:'service-client-mtls',permissions:['alerts.ingest.write']};resolver.resolvePermissions.mockReset().mockResolvedValue(['alerts.ingest.write']);resolver.resolveAllowedCameraIds.mockReset();alertsSend.mockReset();
  const module=await Test.createTestingModule({controllers:[MediaController],providers:[MediaService,InternalOrServiceClientMediaIngestGuard,{provide:StorageService,useValue:{}},{provide:PermissionsResolverService,useValue:resolver}]}).compile();app=module.createNestApplication();(module.get(MediaService) as any).alertsClient={send:alertsSend};app.use((req:Request&{user?:typeof principal},_res:Response,next:NextFunction)=>{req.user=principal;next();});await app.init();});
 afterEach(async()=>{if(app)await app.close();for(const name of names){if(original[name]===undefined)delete process.env[name];else process.env[name]=original[name];}});
 it('accepts observation ARM only from the scoped mTLS client and rejects identity claims',async()=>{
  const arm={kind:'arm',requestId:'request',registryId:'camera',sourceId:'custom'},signed={version:1,audience:'alerts.generic-observation.v1',tenantId:'tenant-a',clientId:'client-a',registryId:'camera',requestId:'request',issuedAt:100,expiresAt:200,body:arm,certificateFingerprint:'a'.repeat(64),certificatePem:'fixture-public',signature:'YWJj'};alertsSend.mockReturnValueOnce(of({status:'active'}));
  await request(app.getHttpServer()).post('/api/media/alerts/observations').send(signed).expect(201);
  expect(resolver.resolvePermissions).toHaveBeenCalledWith('tenant-a','client','client-a',expect.objectContaining({cameraId:'camera'}));
  expect(alertsSend).toHaveBeenCalledWith({cmd:'alerts.generic-observation.ingest.v1'},expect.objectContaining({tenantId:'tenant-a',principalId:'client-a',signed}));
  alertsSend.mockClear();resolver.resolvePermissions.mockResolvedValueOnce([]);await request(app.getHttpServer()).post('/api/media/alerts/observations').send(signed).expect(403);expect(alertsSend).not.toHaveBeenCalled();
  await request(app.getHttpServer()).post('/api/media/alerts/observations').send({...signed,clientId:'foreign'}).expect(403);
  principal=undefined;await request(app.getHttpServer()).post('/api/media/alerts/observations').set('x-internal-token','fixture-token').send(signed).expect(403);
 });
 it('authorizes the resolved camera before forwarding and preserves trusted internal legacy input',async()=>{
  const body={alertId:'alert-1',type:'intrusion',timestamp:1,camera:{id:'short'},floor:{id:'floor'},zone:{id:'zone'},snapshot:{bucket:'bucket',objectKey:'tenants/tenant-a/alerts/alert-1/snapshot.jpg'}},preflight={version:1,tenantId:'tenant-a',inputHash:'a'.repeat(64),canonicalRegistryId:'floor-camera',resolutionIdentityHash:'b'.repeat(64)};
  alertsSend.mockReturnValueOnce(of(preflight)).mockReturnValueOnce(of({id:'alert-1'}));await request(app.getHttpServer()).post('/api/media/alerts').send(body).expect(201);expect(resolver.resolvePermissions).toHaveBeenCalledWith('tenant-a','client','client-a',expect.objectContaining({cameraId:'floor-camera'}));expect(resolver.resolveAllowedCameraIds).not.toHaveBeenCalled();expect(alertsSend).toHaveBeenNthCalledWith(2,{cmd:'alerts.ingest'},expect.objectContaining({tenantId:'tenant-a',body,cameraAdmission:{...preflight,principalType:'client',principalId:'client-a'}}));
  alertsSend.mockClear().mockReturnValueOnce(of(preflight));resolver.resolvePermissions.mockResolvedValueOnce([]);await request(app.getHttpServer()).post('/api/media/alerts').send(body).expect(403);expect(alertsSend).toHaveBeenCalledTimes(1);
  alertsSend.mockClear();await request(app.getHttpServer()).post('/api/media/alerts').send({...body,registryId:'allowed',camera:{id:'foreign'}}).expect(400);expect(alertsSend).not.toHaveBeenCalled();
  alertsSend.mockReturnValueOnce(of({id:'alert-1'}));await request(app.getHttpServer()).post('/api/media/alerts').set('x-internal-token','fixture-token').send(body).expect(201);expect(alertsSend).toHaveBeenCalledTimes(1);expect(alertsSend).toHaveBeenCalledWith({cmd:'alerts.ingest'},expect.not.objectContaining({cameraAdmission:expect.anything()}));
 });
});
