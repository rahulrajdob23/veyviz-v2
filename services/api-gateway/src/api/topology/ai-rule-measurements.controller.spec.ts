import { AiRuleMeasurementsController } from './ai-rule-measurements.controller';

describe('assigned frame boundary',()=>{
  it('forwards the trusted request user and work header to the separate assigned route',()=>{
    const service={ingestAssignedFrame:jest.fn().mockReturnValue({data:'pending'})};
    const controller=new AiRuleMeasurementsController(service as never);
    const user={sub:'worker',tenantId:'tenant',principalType:'client',authnMethod:'service-client-mtls',roles:[],permissions:[],raw:{}};
    const body={eventId:'frame'};
    expect(controller.ingestAssignedFrame('tenant',body as never,{user} as never,'claim')).toEqual({data:'pending'});
    expect(service.ingestAssignedFrame).toHaveBeenCalledWith('tenant',body,user,'claim');
  });
});
