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
