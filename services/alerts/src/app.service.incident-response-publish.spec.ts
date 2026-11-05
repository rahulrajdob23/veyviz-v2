import { AppService } from './app.service';

describe('durable incident response invalidation publisher',()=>{
  const event={tenantId:'tenant',incidentId:'incident',revision:3,ts:1000,registryIds:['a','b']};
  it('publishes the complete private camera envelope without manufacturing an Alert',async()=>{
    const publish=jest.fn().mockResolvedValue(1);
    const service=Object.assign(Object.create(AppService.prototype),{redis:{publish},alertEventChannel:'alerts:realtime'}) as AppService;
    await service.publishIncidentResponseChanged(event);
    expect(publish).toHaveBeenCalledWith('alerts:realtime',JSON.stringify({kind:'incident_response_changed',tenantId:'tenant',payload:{incidentId:'incident',revision:3,ts:1000,registryIds:['a','b']}}));
  });
  it('fails closed without redis, on failed publish and on incomplete camera membership',async()=>{
    const publish=jest.fn().mockRejectedValue(new Error('private redis diagnostic'));
    const service=Object.assign(Object.create(AppService.prototype),{redis:{publish},alertEventChannel:'alerts:realtime'}) as AppService;
    await expect(service.publishIncidentResponseChanged(event)).rejects.toThrow('Incident response realtime unavailable');
    Object.assign(service,{redis:undefined});
    await expect(service.publishIncidentResponseChanged(event)).rejects.toThrow('Incident response realtime unavailable');
    publish.mockClear();Object.assign(service,{redis:{publish}});
    await expect(service.publishIncidentResponseChanged({...event,registryIds:[]})).rejects.toThrow('Incident response realtime unavailable');
    expect(publish).not.toHaveBeenCalled();
  });
});
