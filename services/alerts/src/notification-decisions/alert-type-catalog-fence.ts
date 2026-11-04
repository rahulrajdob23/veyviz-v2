import type {ClientSession,Connection} from 'mongoose';
import {ServiceUnavailableException} from '@nestjs/common';
import {touchActiveAlertsTenant} from './alerts-tenant-fence';
/** Catalog writers and notification admission contend on the retained tenant workspace row. */
export async function withAlertTypeCatalogMutation<T>(connection:Connection,tenantId:string,work:(session:ClientSession)=>Promise<T>):Promise<T>{
  const session=await connection.startSession();try{
    const result=await session.withTransaction(async()=>{await touchActiveAlertsTenant(connection,session,tenantId);
      const value=await work(session);return {value,completed:session.inTransaction()};
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
    if(!result?.completed)throw new ServiceUnavailableException('alert_type_catalog_commit_unconfirmed');return result.value;
  }finally{await session.endSession();}
}
