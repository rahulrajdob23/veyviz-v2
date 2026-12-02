import {readFileSync} from 'node:fs';
import {firstValueFrom,timeout} from 'rxjs';
import {IncidentTaskOpeningSchema,ResolveLedgerOpeningBodySchema,type IncidentTaskOpening} from '@veyviz/contracts/dist/incident-task-context-v1';
import {createInternalTcpClient} from '../common/internal-tcp-client';
import {GENERIC_LEDGER_OPENING_COMMAND,ResolveGenericLedgerOpeningBodySchema,ResolveGenericLedgerOpeningResultSchema} from '@veyviz/contracts/dist/generic-staff-opening-v1';
import {
  isTicketingNativeOpeningV3, parseTicketingNativeOpenSourceV3, parseTicketingOpenReservationReadV3, signTicketingOpenReadV3, TICKETING_OPEN_RESERVATION_V3,
  type TicketingOpenLookupV3,
} from '@veyviz/contracts/dist/ticketing-open-reservation-v3';

export function requireAlertsTicketingPort(tenantId: string): number {
  const value = process.env.ALERTS_TICKETING_TLS_PORT?.trim() ?? '';
  const port = Number(value);
  const legacyPort = Number(process.env.ALERTS_SERVICE_PORT?.trim() || 7001);
  if (process.env.TICKETING_GROUP_ROUTING_ENABLED !== 'true' || !tenantId ||
      process.env.TICKETING_STAFF_GROUPS_TENANT_ID !== tenantId || process.env.ALERTS_TICKETING_TLS_ENABLED !== 'true' ||
      !/^[1-9][0-9]{3,4}$/.test(value) || port < 1024 || port > 65535 || port === 7001 || port === legacyPort) {
    throw new Error('ticketing_alerts_tls_unavailable');
  }
  return port;
}

export function createAlertsTicketingClient(port: number) {
  return createInternalTcpClient({
    hostEnvKeys: [], portEnvKeys: [], defaultHost: 'alerts-service', defaultPort: port,
    tlsServername: 'alerts-service', tlsEnabledEnvKeys: ['ALERTS_TICKETING_TLS_ENABLED'],
  });
}

export async function readAlertsTicketOpeningReservation(lookup: TicketingOpenLookupV3) {
  const unavailable = () => new Error('ticket_opening_reservation_unavailable');
  const port = requireAlertsTicketingPort(lookup.tenantId);
  const tokenFile = process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
  if (!tokenFile) throw unavailable();
  let key: string;
  try { key = readFileSync(tokenFile, 'utf8').trim(); } catch { throw unavailable(); }
  if (!key) throw unavailable();
  const { command } = TICKETING_OPEN_RESERVATION_V3.readReservation;
  const proof = signTicketingOpenReadV3(command, lookup, key);
  const client = createAlertsTicketingClient(port);
  try {
    const raw = await firstValueFrom(client.send<unknown>({ cmd: command }, proof).pipe(timeout(5000)));
    const result = parseTicketingOpenReservationReadV3(lookup, raw);
    if (!result) throw unavailable();
    return result;
  } finally {
    await client.close();
  }
}

export async function readAlertsTicketingNativeOpening(lookup: TicketingOpenLookupV3) {
  const unavailable = () => new Error('ticketing_native_opening_unavailable');
  if (!isTicketingNativeOpeningV3(lookup)) throw unavailable();
  const port = requireAlertsTicketingPort(lookup.tenantId);
  const tokenFile = process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
  if (!tokenFile) throw unavailable();
  let key: string;
  try { key = readFileSync(tokenFile, 'utf8').trim(); } catch { throw unavailable(); }
  if (!key) throw unavailable();
  const { command } = TICKETING_OPEN_RESERVATION_V3.readNativeSource;
  const proof = signTicketingOpenReadV3(command, lookup, key);
  const client = createAlertsTicketingClient(port);
  try {
    const raw = await firstValueFrom(client.send<unknown>({ cmd: command }, proof).pipe(timeout(5000)));
    const result = parseTicketingNativeOpenSourceV3(lookup, raw);
    if (result?.status !== 'available') throw unavailable();
    return result.source;
  } finally {
    await client.close();
  }
}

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
  return readAlertsGenericOpening(tenantId,input,()=>createInternalTcpClient({hostEnvKeys:['ALERTS_SERVICE_HOST'],portEnvKeys:['ALERTS_SERVICE_PORT'],tlsEnabledEnvKeys:['ALERTS_SERVICE_TLS_ENABLED'],defaultHost:'alerts-service',defaultPort:7001}));
}

export async function readAlertsTicketingGenericOpening(tenantId: string, input: Parameters<typeof readAlertsGenericIncidentTaskOpening>[1]) {
  const port = requireAlertsTicketingPort(tenantId);
  return readAlertsGenericOpening(tenantId, input, () => createAlertsTicketingClient(port));
}

async function readAlertsGenericOpening(
  tenantId: string,
  input: {incidentId: string; sourceActionableId: string; allowedCameraIds: string[]},
  createClient: () => ReturnType<typeof createInternalTcpClient>,
) {
  const body=ResolveGenericLedgerOpeningBodySchema.parse(input),path=process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE?.trim();
  let internalToken='';try{if(path)internalToken=readFileSync(path,'utf8').trim();}catch{/* fail closed */}
  if(!internalToken)throw new Error('incident_task_opening_unavailable');
  const client=createClient();
  try{
    const raw=await firstValueFrom(client.send<unknown>({cmd:GENERIC_LEDGER_OPENING_COMMAND},{tenantId,internalToken,body}).pipe(timeout(5000)));
    const result=ResolveGenericLedgerOpeningResultSchema.parse(raw);
    if(result.tenantId!==tenantId||result.opening.incidentId!==body.incidentId||result.opening.sourceActionableId!==body.sourceActionableId||!body.allowedCameraIds.includes(result.opening.registryId))throw new Error('incident_task_opening_unavailable');
    return result;
  }finally{await client.close();}
}
