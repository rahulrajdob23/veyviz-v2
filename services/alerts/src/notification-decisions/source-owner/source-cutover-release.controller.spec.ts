import {PATTERN_METADATA} from '@nestjs/microservices/constants';
import {ZodError} from 'zod';
import {SOURCE_RELEASE_COMMAND} from './source-cutover-release.contract';
import {SourceCutoverReleaseController} from './source-cutover-release.controller';
import {NotificationRuntime} from '../notification-runtime';
const token='isolated-source-release-fixture';
const permit={version:1,tenantId:'tenant',prepareId:'prepare',permitId:'11111111-1111-4111-8111-111111111111',sourceRevision:'a'.repeat(40),baselineRevision:262,expiresAt:Date.now()+3600000};
describe('private SOURCE release permit',()=>{
 it('registers the exact catalog-visible release command',()=>{expect(Reflect.getMetadata(PATTERN_METADATA,SourceCutoverReleaseController.prototype.execute)).toEqual([{cmd:SOURCE_RELEASE_COMMAND}]);});
 const original={...process.env};
 beforeEach(()=>{delete process.env.INTERNAL_SERVICE_TOKEN_FILE;process.env.INTERNAL_SERVICE_TOKEN=token;process.env.I4_CONFIGURED_PATH_QUALIFIED='true';process.env.I4_SOURCE_CUTOVER_PERMIT=JSON.stringify(permit);});
 afterEach(()=>{process.env= {...original};});
 function example(){const execute=jest.fn(async()=>({status:'pending'})),status=jest.fn(async()=>({status:'legacy_available'}));const controller=new SourceCutoverReleaseController({releaseSourceCutover:execute,sourceCutoverStatus:status} as unknown as NotificationRuntime);
  return {execute,status,controller,request:{version:1,tenantId:'tenant',prepareId:'prepare',permitId:permit.permitId,phase:'prepare',internalToken:token}};}
 it('delegates one exact authenticated server-permitted operation',async()=>{const e=example();await expect(e.controller.execute(e.request)).resolves.toEqual({data:{status:'pending'}});expect(e.execute).toHaveBeenCalledWith('tenant','prepare','prepare');});
 it('allows only authenticated scoped status while configured writes are off',async()=>{
  const e=example();process.env.I4_CONFIGURED_PATH_QUALIFIED='false';
  await expect(e.controller.execute({...e.request,phase:'status'})).resolves.toEqual({data:{status:'legacy_available'}});
  expect(e.status).toHaveBeenCalledWith('tenant','prepare');expect(e.execute).not.toHaveBeenCalled();
  for(const phase of ['prepare','baseline','drain','complete'])await expect(e.controller.execute({...e.request,phase})).rejects.toThrow('source_release_permit_required');
  expect(e.execute).not.toHaveBeenCalled();
 });
 it.each(['token','tenant','prepare','permit','expired'] as const)('rejects %s status without reading or writing',async variant=>{
  const e=example();process.env.I4_CONFIGURED_PATH_QUALIFIED='false';const valid={...e.request,phase:'status'};
  await expect(e.controller.execute(valid)).resolves.toBeDefined();e.status.mockClear();
  const bad=variant==='token'?{...valid,internalToken:'wrong'}:variant==='tenant'?{...valid,tenantId:'other'}:variant==='prepare'?{...valid,prepareId:'other'}:variant==='permit'?{...valid,permitId:'22222222-2222-4222-8222-222222222222'}:valid;
  if(variant==='expired')process.env.I4_SOURCE_CUTOVER_PERMIT=JSON.stringify({...permit,expiresAt:1});
  await expect(e.controller.execute(bad)).rejects.toThrow(variant==='token'?'invalid internal token for SOURCE release owner':'source_release_permit_required');
  expect(e.status).not.toHaveBeenCalled();expect(e.execute).not.toHaveBeenCalled();
 });
 it.each(['token','tenant','prepare','permit','expired','malformed','success-flag'] as const)('rejects %s from a valid example without owner effects',async variant=>{
  const e=example();await expect(e.controller.execute(e.request)).resolves.toBeDefined();e.execute.mockClear();
  const bad=variant==='token'?{...e.request,internalToken:'wrong'}:variant==='tenant'?{...e.request,tenantId:'other'}:variant==='prepare'?{...e.request,prepareId:'other'}:
   variant==='permit'?{...e.request,permitId:'22222222-2222-4222-8222-222222222222'}:variant==='success-flag'?{...e.request,success:true}:e.request;
  if(variant==='expired')process.env.I4_SOURCE_CUTOVER_PERMIT=JSON.stringify({...permit,expiresAt:1});
  if(variant==='malformed')process.env.I4_SOURCE_CUTOVER_PERMIT='{';
  if(variant==='success-flag')await expect(e.controller.execute(bad)).rejects.toBeInstanceOf(ZodError);
  else await expect(e.controller.execute(bad)).rejects.toThrow(variant==='token'?'invalid internal token for SOURCE release owner':'source_release_permit_required');
  expect(e.execute).not.toHaveBeenCalled();
 });
});
