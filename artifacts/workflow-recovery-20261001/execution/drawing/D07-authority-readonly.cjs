'use strict';
require('reflect-metadata');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const mongoose=require('mongoose'),{Pool}=require('pg'),forge=require('node-forge');
const r=require('../ai-sync/runtime.cjs'),{credentials}=require('../ai-sync/applying-mock/issued-credentials.cjs');
const dir=path.join(__dirname,'../ai-sync/applying-mock');
const originalName='native-consumer-2026-10-03T16-58-46.535Z-a69ed1d9-e765-4d4c-a9ed-09187636f9ed.json';
const main=JSON.parse(fs.readFileSync(path.join(dir,originalName))),out={phase:'read_only_authority',status:'pending',checks:[],runtimeMutation:false,acceptance:false};
const sha=b=>createHash('sha256').update(b).digest('hex');
async function inspect(){let pool,c;try{
 const stateDir=path.join(r.root,main.stateDirectory),file=path.join(stateDir,'issued-identity.dpapi');
 assert(fs.existsSync(file),'retained_DPAPI_missing');const before=sha(fs.readFileSync(file));
 const stored=credentials(stateDir),cert=forge.pki.certificateFromPem(stored.workerCertificate),key=forge.pki.privateKeyFromPem(stored.workerKey);
 assert.equal(cert.publicKey.n.toString(16),key.n.toString(16),'retained_key_certificate_mismatch');
 const {resolveServiceClientMtlsIdentity}=r.product('api-gateway','auth/service-client-mtls-identity.js');
 const identity=resolveServiceClientMtlsIdentity({'x-client-cert-verified':'SUCCESS','x-client-cert-der-base64':Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(),'binary').toString('base64')});
 assert.equal(identity.tenantId,main.tenantId);assert.equal(identity.clientId,main.issued.clientId);assert.equal(identity.fingerprint,main.issued.fingerprint);assert(cert.validity.notAfter.getTime()>Date.now(),'retained_certificate_expired');
 out.identity={tenantId:identity.tenantId,clientId:identity.clientId,fingerprint:identity.fingerprint,stateDirectory:main.stateDirectory,dpapiSHA256:before,notAfter:cert.validity.notAfter.toISOString()};out.checks.push({name:'retained_DPAPI_decrypt_matching_unexpired_native_identity',passed:true});
 pool=new Pool({host:'127.0.0.1',port:51470,user:'workflow_forensics',database:main.identityDatabase,connectionTimeoutMillis:5000,max:1});
 const tables=(await pool.query("select tablename from pg_tables where schemaname='public' order by tablename")).rows.map(x=>x.tablename);assert(tables.length,'retained_identity_database_empty');
 out.identityDatabase={name:main.identityDatabase,tables,whole:{}};
 for(const table of tables){assert(/^[a-z_]+$/.test(table));const rows=(await pool.query('select to_jsonb(t) as row from "'+table+'" t order by to_jsonb(t)::text')).rows.map(x=>x.row);out.identityDatabase.whole[table]={count:rows.length,sha256:sha(JSON.stringify(rows))};}
 out.checks.push({name:'retained_identity_database_exists_readonly',passed:true});
 c=await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',{dbName:main.database,serverSelectionTimeoutMS:5000,autoIndex:false,autoCreate:false,maxPoolSize:1}).asPromise();
 const collections=(await c.db.listCollections({}, {nameOnly:true}).toArray()).map(x=>x.name).sort();assert(collections.length,'retained_worker_fixture_database_empty');out.fixtureDatabase={name:main.database,collections};out.checks.push({name:'retained_worker_fixture_database_exists_readonly',passed:true});
 assert.equal(sha(fs.readFileSync(file)),before);out.checks.push({name:'retained_DPAPI_exact_no_write',passed:true});out.status='pass';
 }catch(e){out.status='fail';out.error=r.safeError(e);process.exitCode=1;}finally{await c?.close();await pool?.end();out.nativeExit=process.exitCode??0;fs.writeFileSync(path.join(__dirname,'D07-authority-readonly-admitted.json'),JSON.stringify(out,null,2),{flag:'wx'});console.log(JSON.stringify({status:out.status,phase:out.phase,nativeExit:out.nativeExit,checks:out.checks.length,error:out.error}));}}
inspect();
