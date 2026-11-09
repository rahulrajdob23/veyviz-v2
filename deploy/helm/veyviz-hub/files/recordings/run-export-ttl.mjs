import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {removeUnsafeRecordingExportTtl} from './20261108-recording-export-recovery-ttl.mjs';

let client;
try {
  const mode=process.env.RECORDING_EXPORT_TTL_APPLY;
  if (!['true','false'].includes(mode) || process.env.RECORDINGS_MIGRATION_EXECUTION!=='cloud-build' ||
      !/^[a-f0-9-]{36}$/.test(process.env.RECORDINGS_MIGRATION_BUILD_ID??'') || !process.env.RECORDINGS_MONGO_DB) {
    throw new Error('Exact migration binding missing');
  }
  const require=createRequire('/app/package.json');
  const {resolveServiceMongoAuthority}=require('@veyviz/shared/dist/config/service-mongo');
  const binding=resolveServiceMongoAuthority({serviceName:'Recordings',envPrefix:'RECORDINGS',defaultDatabase:process.env.RECORDINGS_MONGO_DB,
    env:{...process.env,NODE_ENV:'production',RECORDINGS_MONGO_URI_FILE:'/run/secrets/veyviz/MONGO_URI'},readFile:file=>readFileSync(file,'utf8')});
  const {MongoClient}=require('mongoose').mongo;
  client=new MongoClient(binding.uri,{serverSelectionTimeoutMS:30000});
  await client.connect();
  const result=await removeUnsafeRecordingExportTtl(client.db(binding.dbName),mode==='true');
  process.stdout.write(JSON.stringify(result)+'\n');
  // Inspection must block the new worker until the reviewed old TTL is absent.
  if(result.status==='would_drop') process.exitCode=2;
} catch (error) {
  // Driver errors can include owner credentials; retain only the bounded numeric code.
  process.stderr.write(JSON.stringify({status:'failed',code:typeof error?.code==='number'?error.code:null})+'\n');
  process.exitCode=1;
} finally {
  try { if (client) await client.close(); }
  catch {
    process.stderr.write(JSON.stringify({status:'failed',code:null})+'\n');
    process.exitCode=1;
  }
}
