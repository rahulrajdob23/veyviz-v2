import {of} from 'rxjs';
import {readFileSync} from 'node:fs';
import {readAlertsIncidentTaskOpening} from './incident-task-opening.client';
const mockSend=jest.fn(),mockClose=jest.fn();
jest.mock('../common/internal-tcp-client',()=>({createInternalTcpClient:()=>({send:mockSend,close:mockClose})}));
jest.mock('node:fs',()=>({readFileSync:jest.fn()}));
describe('Ledger incident opening owner client',()=>{
  const previous=process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE;
  const previousTls=process.env.ALERTS_SERVICE_TLS_ENABLED;
  const opening={version:1,tenantId:'tenant-a',incidentId:'incident-a',siteId:'site-a',registryId:'camera-a',ruleId:'rule-a',episodeId:'episode-a',openingAlertId:'alert-a',sourceEventId:'source-a',openedAt:'2026-01-01T00:00:00.000Z',openingHash:'a'.repeat(64),workspaceGeneration:3};
  beforeEach(()=>{process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE='fixture-path';process.env.ALERTS_SERVICE_TLS_ENABLED='true';jest.mocked(readFileSync).mockReturnValue('fixture-token' as never);mockSend.mockReset();mockClose.mockReset();mockSend.mockReturnValue(of(opening));});
  afterAll(()=>{if(previous===undefined)delete process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE;else process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE=previous;if(previousTls===undefined)delete process.env.ALERTS_SERVICE_TLS_ENABLED;else process.env.ALERTS_SERVICE_TLS_ENABLED=previousTls;});
  it('uses the dedicated credential and accepts only the authorized opening',async()=>{
    await expect(readAlertsIncidentTaskOpening('tenant-a',{incidentId:'incident-a',allowedCameraIds:['camera-a']})).resolves.toEqual(opening);
    expect(mockSend).toHaveBeenCalledWith({cmd:'alerts.ledger.incident-task.opening.resolve.v1'},expect.objectContaining({tenantId:'tenant-a',body:{incidentId:'incident-a',allowedCameraIds:['camera-a']}}));
    expect(mockClose).toHaveBeenCalledTimes(1);
    mockSend.mockReturnValue(of({...opening,registryId:'foreign'}));
    await expect(readAlertsIncidentTaskOpening('tenant-a',{incidentId:'incident-a',allowedCameraIds:['camera-a']})).rejects.toThrow();
    expect(mockClose).toHaveBeenCalledTimes(2);
  });
  it('does not call the owner when the dedicated credential is missing',async()=>{
    jest.mocked(readFileSync).mockReturnValue('' as never);
    await expect(readAlertsIncidentTaskOpening('tenant-a',{incidentId:'incident-a',allowedCameraIds:['camera-a']})).rejects.toThrow();expect(mockSend).not.toHaveBeenCalled();
  });
  it('does not send the credential without Alerts TLS',async()=>{
    process.env.ALERTS_SERVICE_TLS_ENABLED='false';
    await expect(readAlertsIncidentTaskOpening('tenant-a',{incidentId:'incident-a',allowedCameraIds:['camera-a']})).rejects.toThrow();expect(mockSend).not.toHaveBeenCalled();
  });
});
