import { of } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { writeMeasurementWorkHeader } from '../../common/measurement-work-header';
import { AiRuleMeasurementsService } from './ai-rule-measurements.service';
import type { RequestUser } from '../../auth/types';
jest.mock('../../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
jest.mock('../../common/production-observability', () => ({ recordQueueBreachIngestion: jest.fn() }));
const user:RequestUser={sub:'worker-1',tenantId:'tenant-a',principalType:'client',authnMethod:'service-client-mtls',roles:[],permissions:[],raw:{}};
const claim={version:1 as const,assignmentId:'queue',workGeneration:1,installationRef:'install',sessionEpoch:1,sourceInstanceId:'source'};
const fence={tenantId:'tenant-a',registryId:'camera-1',assignmentId:'queue',measurementBindingIds:['queue'],publisherId:'worker-1',installationRef:'install',sessionEpoch:1,sourceInstanceId:'source',workGeneration:1,state:'active' as const,expiresAt:'2030-01-01T00:00:00.000Z'};
const request={version:1 as const,eventId:'frame-1',registryId:'camera-1',measurementBindingIds:['queue']};
const challenge={...request,nonce:'a'.repeat(64),tenantId:'tenant-a',publisherId:'worker-1',fence,projectionSeq:1,projectionHash:'b'.repeat(64),calibrationVersion:1,expiresAt:'2030-01-01T00:00:00.000Z'};
const frame={schemaVersion:2,eventId:'frame-1',sourceInstanceId:'source',sequence:1,occurredAt:'2026-01-01T00:00:00.000Z',emittedAt:'2026-01-01T00:00:00.000Z',registryId:'camera-1',calibrationVersion:1,deliveryMode:'live',observations:[{measurementKind:'occupancy',geometryId:'zone',measurementBindingId:'queue',objectClass:'person',occupancy:1}]};
const outcome={data:{scope:{tenantId:'tenant-a',registryId:'camera-1',assignmentId:'queue',workGeneration:1,publisherId:'worker-1'},receipt:{eventId:'frame-1',result:'accepted'},bindings:[{measurementBindingId:'queue',status:'current_applied'}]}};
const originalToken=process.env.INTERNAL_SERVICE_TOKEN,originalFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
beforeEach(()=>{process.env.INTERNAL_SERVICE_TOKEN='internal-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;});
afterEach(()=>{if(originalToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=originalToken;if(originalFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=originalFile;jest.clearAllMocks();});
function fixture(response:unknown){const topologySend=jest.fn(),analyticsSend=jest.fn().mockReturnValue(of(response));(createInternalTcpClient as jest.Mock).mockReturnValueOnce({send:topologySend}).mockReturnValueOnce({send:analyticsSend});const work={authorize:jest.fn().mockResolvedValue({fence,authorityEventId:'ack',projectionSeq:1,calibrationVersion:1})};return {service:new AiRuleMeasurementsService(work as never),work,analyticsSend};}
it('issues the exact owner challenge only after current mTLS assignment authorization',async()=>{
 const f=fixture({data:challenge}),header=writeMeasurementWorkHeader(claim);
 await expect(f.service.issueCaptureChallenge('tenant-a',request,user,header)).resolves.toEqual({data:challenge});
 expect(f.work.authorize).toHaveBeenCalledWith('tenant-a','camera-1',['queue'],user,claim,'source');
 expect(f.analyticsSend).toHaveBeenCalledWith({cmd:'analytics.measurement-capture.challenge.v1'},expect.objectContaining({tenantId:'tenant-a',body:request,publisherId:'worker-1',assignmentAuthority:fence,internalToken:'internal-token'}));
});
it('rejects a mismatched owner challenge and unauthorized principals before promotion',async()=>{
 const f=fixture({data:{...challenge,registryId:'foreign'}}),header=writeMeasurementWorkHeader(claim);
 await expect(f.service.issueCaptureChallenge('tenant-a',request,user,header)).rejects.toThrow('scope mismatch');
 for(const actor of [undefined,{...user,principalType:'user' as const},{...user,principalType:'internal' as never},{...user,authnMethod:'bearer' as const},{...user,tenantId:'tenant-b'}])
  await expect(f.service.issueCaptureChallenge('tenant-a',request,actor,header)).rejects.toThrow('authenticated service client');
 expect(f.analyticsSend).toHaveBeenCalledTimes(1);
});
it('forwards the exact fresh nonce and canonical frame under current authority and validates the stored outcome',async()=>{
 const f=fixture(outcome),header=writeMeasurementWorkHeader(claim),body={version:1 as const,nonce:'a'.repeat(64),frame};
 await expect(f.service.ingestFreshAssignedFrame('tenant-a',body,user,header)).resolves.toEqual(outcome);
 expect(f.work.authorize).toHaveBeenCalledWith('tenant-a','camera-1',['queue'],user,claim,'source');
 expect(f.analyticsSend).toHaveBeenCalledWith({cmd:'analytics.measurement-capture.submit-assigned.v1'},expect.objectContaining({tenantId:'tenant-a',body,publisherId:'worker-1',assignmentAuthority:fence,internalToken:'internal-token'}));
});
it('does not accept a fresh owner result with foreign scope or event',async()=>{
 const f=fixture({data:{...outcome.data,scope:{...outcome.data.scope,registryId:'foreign'}}}),header=writeMeasurementWorkHeader(claim);
 await expect(f.service.ingestFreshAssignedFrame('tenant-a',{version:1,nonce:'a'.repeat(64),frame},user,header)).rejects.toThrow('scope mismatch');
});

it('does not issue or submit when the current owner rejects bindings or source',async()=>{
 const f=fixture({data:challenge}),header=writeMeasurementWorkHeader(claim);
 f.work.authorize.mockRejectedValue(new Error('current assignment unavailable'));
 await expect(f.service.issueCaptureChallenge('tenant-a',{...request,measurementBindingIds:['foreign']},user,header)).rejects.toThrow('current assignment unavailable');
 await expect(f.service.ingestFreshAssignedFrame('tenant-a',{version:1,nonce:'a'.repeat(64),frame:{...frame,sourceInstanceId:'foreign'}},user,header)).rejects.toThrow('current assignment unavailable');
 expect(f.analyticsSend).not.toHaveBeenCalled();
});

it.each([{eventId:'other'}, {publisherId:'other'}, {fence:{...fence,workGeneration:2}}])('rejects changed challenge authority %j',async change=>{
 const f=fixture({data:{...challenge,...change}});await expect(f.service.issueCaptureChallenge('tenant-a',request,user,writeMeasurementWorkHeader(claim))).rejects.toThrow('scope mismatch');
});
