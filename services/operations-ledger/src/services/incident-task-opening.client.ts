import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {IncidentTaskOpeningSchema,ResolveLedgerOpeningBodySchema,type IncidentTaskOpening} from '@veyviz/contracts/dist/incident-task-context-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {GENERIC_LEDGER_OPENING_COMMAND,ResolveGenericLedgerOpeningBodySchema,ResolveGenericLedgerOpeningResultSchema} from '@veyviz/contracts/dist/generic-staff-opening-v1';

/** Ledger-only credential and bounded owner read; never accepts a caller-supplied opening. */
export async function readAlertsIncidentTaskOpening(tenantId:string,input:{incidentId:string;allowedCameraIds:string[]}):Promise<IncidentTaskOpening>{
  if(process.env.ALERTS_SERVICE_TLS_ENABLED?.trim().toLowerCase()!=='true')throw new Error('incident_task_opening_unavailable');
  const body=ResolveLedgerOpeningBodySchema.parse(input),path=process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
  let internalToken='';try{if(path)internalToken=readFileSync(path,'utf8').trim();}catch{/* fail closed */}
  if(!internalToken)throw new Error('incident_task_opening_unavailable');
  const client=createInternalTcpClient({hostEnvKeys:['ALERTS_SERVICE_HOST'],portEnvKeys:['ALERTS_SERVICE_PORT'],tlsEnabledEnvKeys:['ALERTS_SERVICE_TLS_ENABLED'],defaultHost:'alerts-service',defaultPort:7001});
  try{
    const raw=await firstValueFrom(client.send<unknown>({cmd:'alerts.ledger.incident-task.opening.resolve.v1'}, {tenantId,internalToken,body}).pipe(timeout(5000)));
    const opening=IncidentTaskOpeningSchema.parse(raw);
    if(opening.tenantId!==tenantId||opening.incidentId!==body.incidentId||!body.allowedCameraIds.includes(opening.registryId))throw new Error('incident_task_opening_unavailable');
    return opening;
  }finally{await client.close();}
}

export async function readAlertsGenericIncidentTaskOpening(tenantId:string,input:{incidentId:string;sourceActionableId:string;allowedCameraIds:string[]}){
  if(process.env.ALERTS_SERVICE_TLS_ENABLED?.trim().toLowerCase()!=='true')throw new Error('incident_task_opening_unavailable');
  const body=ResolveGenericLedgerOpeningBodySchema.parse(input),path=process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
  let internalToken='';try{if(path)internalToken=readFileSync(path,'utf8').trim();}catch{/* fail closed */}
  if(!internalToken)throw new Error('incident_task_opening_unavailable');
  const client=createInternalTcpClient({hostEnvKeys:['ALERTS_SERVICE_HOST'],portEnvKeys:['ALERTS_SERVICE_PORT'],tlsEnabledEnvKeys:['ALERTS_SERVICE_TLS_ENABLED'],defaultHost:'alerts-service',defaultPort:7001});
  try{
    const raw=await firstValueFrom(client.send<unknown>({cmd:GENERIC_LEDGER_OPENING_COMMAND},{tenantId,internalToken,body}).pipe(timeout(5000)));
    const result=ResolveGenericLedgerOpeningResultSchema.parse(raw);
    if(result.tenantId!==tenantId||result.opening.incidentId!==body.incidentId||result.opening.sourceActionableId!==body.sourceActionableId||!body.allowedCameraIds.includes(result.opening.registryId))throw new Error('incident_task_opening_unavailable');
    return result;
  }finally{await client.close();}
}
