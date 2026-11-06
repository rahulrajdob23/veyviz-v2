// Cloud Mongo fixture: both owners run their real transactions; only transport is intercepted.
import {createConnection,type Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {from} from 'rxjs';
import {AlertsWorkCurrentProjection} from '../../../../alerts/src/notification-decisions/alerts-work-current-projection';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from '../../../../alerts/src/response-policy/response-policy.store';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../../../../alerts/src/models/alert-triage.model';
import type {MeasurementConfigProjectionService} from '../measurement-config-projection.service';

export async function configuredHandoffOwnerFixture(uri:string,projector:MeasurementConfigProjectionService){
  const dbName=`i4_fixture_alerts_${randomUUID().replaceAll('-','')}`;
  const connection:Connection=await createConnection(uri,{dbName}).asPromise();
  await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).createIndexes();
  await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).createIndexes();
  const alerts=new AlertsWorkCurrentProjection(connection);
  Reflect.set(projector,'alertsClient',{send:(_command:unknown,payload:{intent:unknown;phase:'hold'|'final'})=>
    from(alerts.installConfig({intent:payload.intent,phase:payload.phase})),close:()=>undefined});
  Reflect.set(alerts,'analyticsClient',{send:(_command:unknown,payload:Record<string,unknown>)=>{
    const {internalToken:_token,...query}=payload;return from(projector.readHandoff(query));},close:()=>undefined});
  return {
    async reset(){for(const model of Object.values(connection.models))await model.deleteMany({});
      process.env.INTERNAL_SERVICE_TOKEN='fixture-config-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;},
    async close(){alerts.onModuleDestroy();if(connection.name!==dbName||!/^i4_fixture_alerts_[a-f0-9]{32}$/.test(dbName))
      throw new Error('Owned fixture database identity changed');let dropFailed=false;try{await connection.getClient().db(dbName).dropDatabase();}catch(error){dropFailed=true;throw error;}finally{try{await connection.close();}catch(error){if(!dropFailed)throw error;}}},
  };
}
