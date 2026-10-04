'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),forge=require('node-forge'),{Pool}=require('pg');
const dir=path.resolve(__dirname,'../owners'),out={phase:'read_only_transport_reuse',checks:[],status:'pending',runtimeMutation:false,acceptance:false};
(async()=>{let pool;try{
 const certPath=path.join(dir,'tls-local-test.crt'),keyPath=path.join(dir,'tls-local-test.key');
 assert(fs.existsSync(certPath)&&fs.existsSync(keyPath),'existing_loopback_TLS_material_missing');
 const cert=forge.pki.certificateFromPem(fs.readFileSync(certPath,'utf8')),key=forge.pki.privateKeyFromPem(fs.readFileSync(keyPath,'utf8'));
 assert.equal(cert.publicKey.n.toString(16),key.n.toString(16));
 out.transport={certificate:path.relative(__dirname,certPath),key:path.relative(__dirname,keyPath),notBefore:cert.validity.notBefore.toISOString(),notAfter:cert.validity.notAfter.toISOString(),subjectAlternativeNames:cert.getExtension('subjectAltName')?.altNames??[]};
 assert(cert.validity.notBefore.getTime()<=Date.now()&&cert.validity.notAfter.getTime()>Date.now(),'existing_loopback_TLS_certificate_expired');
 assert(cert.getExtension('subjectAltName')?.altNames.some(x=>x.type===7&&x.ip==='127.0.0.1'),'existing_loopback_TLS_SAN_missing');out.checks.push({name:'existing_loopback_TLS_material_matching_valid_IP_SAN',passed:true});
 pool=new Pool({host:'127.0.0.1',port:51470,user:'workflow_forensics',database:'workflow_ai_sync_dd52a379afdc49b6a8bc74f46cbbf6ab',connectionTimeoutMillis:5000,max:1});
 const rows=(await pool.query("select to_jsonb(t) - 'cert_pem' - 'key_pem' as safe from device_identity_service_client_certificates t")).rows;
 out.registryCertificateRows=rows.map(x=>Object.fromEntries(Object.entries(x.safe).filter(([k])=>/status|revok|fingerprint|tenant|client|expir|not_after/.test(k))));
 const ca=(await pool.query('select count(*)::int as count from device_identity_certificate_authorities')).rows[0];assert.equal(ca.count,1);out.retainedCA={count:ca.count,privateMaterialNeverEmitted:true};out.checks.push({name:'retained_certificate_registry_and_CA_readonly',passed:true});out.status='pass';
 }catch(e){out.status='fail';out.error={name:e.name,code:e.code,message:e.message.split('\n')[0]};process.exitCode=1;}finally{await pool?.end();out.nativeExit=process.exitCode??0;fs.writeFileSync(path.join(__dirname,'D07-transport-reuse-readonly.json'),JSON.stringify(out,null,2),{flag:'wx'});console.log(JSON.stringify({status:out.status,nativeExit:out.nativeExit,checks:out.checks.length,error:out.error}));}})();
