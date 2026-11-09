import {OperationsLedgerDomainService} from './operations-ledger-domain.service';
import {readAlertsIncidentTaskOpening} from '../services/incident-task-opening.client';
jest.mock('../services/incident-task-opening.client',()=>({readAlertsIncidentTaskOpening:jest.fn()}));

describe('committed incident task context',()=>{
  const opening={version:1 as const,tenantId:'tenant-a',incidentId:'incident-a',siteId:'site-a',registryId:'camera-a',ruleId:'rule-a',episodeId:'episode-a',openingAlertId:'alert-a',sourceEventId:'source-a',openedAt:'2026-01-01T00:00:00.000Z',openingHash:'a'.repeat(64),workspaceGeneration:3};
  const input={tenantId:'tenant-a',incidentId:'incident-a',allowedCameraIds:['camera-a']};
  beforeEach(()=>jest.mocked(readAlertsIncidentTaskOpening).mockReset());
  it('returns the existing task only after two matching owner openings and the committed-task proof',async()=>{
    jest.mocked(readAlertsIncidentTaskOpening).mockResolvedValue(opening);
    const owner=Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    owner.readCommittedIncidentTask=jest.fn().mockResolvedValue('event-a');
    await expect(owner.resolveCommittedIncidentTaskContext(input)).resolves.toEqual({available:true,eventId:'event-a'});
    expect(readAlertsIncidentTaskOpening).toHaveBeenCalledTimes(2);
    expect(owner.readCommittedIncidentTask).toHaveBeenCalledWith({tenantId:'tenant-a',opening,allowedCameraIds:['camera-a']});
  });
  it('fails closed for missing proof, changed opening, foreign scope and unavailable owner',async()=>{
    const owner=Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    owner.readCommittedIncidentTask=jest.fn().mockResolvedValue(null);jest.mocked(readAlertsIncidentTaskOpening).mockResolvedValue(opening);
    await expect(owner.resolveCommittedIncidentTaskContext(input)).resolves.toEqual({available:false});
    expect(readAlertsIncidentTaskOpening).toHaveBeenCalledTimes(1);
    jest.mocked(readAlertsIncidentTaskOpening).mockReset().mockResolvedValueOnce(opening).mockResolvedValueOnce({...opening,workspaceGeneration:4});
    jest.mocked(owner.readCommittedIncidentTask).mockResolvedValue('event-a');
    await expect(owner.resolveCommittedIncidentTaskContext(input)).resolves.toEqual({available:false});
    jest.mocked(readAlertsIncidentTaskOpening).mockReset().mockResolvedValueOnce(opening).mockResolvedValueOnce({...opening,openingHash:'b'.repeat(64)});
    await expect(owner.resolveCommittedIncidentTaskContext(input)).resolves.toEqual({available:false});
    jest.mocked(readAlertsIncidentTaskOpening).mockReset().mockResolvedValue({...opening,incidentId:'foreign'});jest.mocked(owner.readCommittedIncidentTask).mockClear();
    await expect(owner.resolveCommittedIncidentTaskContext(input)).resolves.toEqual({available:false});expect(owner.readCommittedIncidentTask).not.toHaveBeenCalled();
    jest.mocked(readAlertsIncidentTaskOpening).mockReset().mockResolvedValue(opening);jest.mocked(owner.readCommittedIncidentTask).mockClear();
    await expect(owner.resolveCommittedIncidentTaskContext({...input,allowedCameraIds:['foreign']})).resolves.toEqual({available:false});
    expect(owner.readCommittedIncidentTask).not.toHaveBeenCalled();
    jest.mocked(readAlertsIncidentTaskOpening).mockReset().mockRejectedValue(new Error('owner unavailable'));
    await expect(owner.resolveCommittedIncidentTaskContext(input)).resolves.toEqual({available:false});
    await expect(owner.resolveCommittedIncidentTaskContext({...input,allowedCameraIds:[]})).resolves.toEqual({available:false});
  });
});