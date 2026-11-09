import {AlertsIncidentJournalService} from './alerts-incident-journal.service';

it('reads committed acceptance and attendance overdue history in the requested tenant, incident and camera',async()=>{
  const rows=[{sourceEventId:'acceptance',occurredAt:1,action:'overdue',actorId:'operations-ledger-service',type:'operations.ledger.task.acceptance-overdue.v1'},
    {sourceEventId:'attendance',occurredAt:2,action:'overdue',actorId:'staff',type:'operations.ledger.action.overdue.v1'}];
  const exec=jest.fn().mockResolvedValue(rows),find=jest.fn(()=>({sort:()=>({limit:()=>({maxTimeMS:()=>({lean:()=>({exec})})})})}));
  const owner=new AlertsIncidentJournalService({find} as never,{} as never);
  const result=await owner.readIncidentLedgerFacts('tenant','incident','camera');
  expect(find).toHaveBeenCalledWith(expect.objectContaining({tenantId:'tenant',incidentId:'incident',cameraId:'camera',
    type:{$in:expect.arrayContaining(['operations.ledger.task.acceptance-overdue.v1','operations.ledger.action.overdue.v1'])}}));
  expect(result.map(row=>row.id)).toEqual(['attendance','acceptance']);
  expect(result.map(row=>'deadlineKind' in row?row.deadlineKind:undefined)).toEqual(['attendance','acceptance']);
});
