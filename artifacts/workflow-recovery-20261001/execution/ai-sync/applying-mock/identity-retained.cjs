'use strict';
const { fs, path, root, product, freePort, tcpOwner, clientCsr, randomUUID } = require('../runtime.cjs');
async function prepare(tenantId, cleanup) {
  const database='workflow_ai_sync_dd52a379afdc49b6a8bc74f46cbbf6ab';
  // This process creates its own isolated credentials/CA. Never reuse configured operator keys.
  for (const key of Object.keys(process.env)) {
    if (/^(SERVICE_CLIENT_CA_|DEVICE_IDENTITY_DB_)/.test(key)) delete process.env[key];
  }
  Object.assign(process.env, { DEVICE_IDENTITY_DB_HOST: '127.0.0.1', DEVICE_IDENTITY_DB_PORT: '51470', DEVICE_IDENTITY_DB_USER: 'workflow_forensics', DEVICE_IDENTITY_DB_NAME: database, DEVICE_IDENTITY_DB_SSLMODE: 'disable' });
  const { DeviceIdentityPostgresService } = product('device-identity', 'persistence/device-identity-postgres.service.js');
  const { DeviceIdentityStore } = product('device-identity', 'persistence/device-identity.store.js');
  const { CertificateAuthorityService } = product('device-identity', 'domain/certificate-authority.service.js');
  const { IntegrationSubscriptionStore } = product('device-identity', 'persistence/integration-subscription.store.js');
  const { IntegrationSubscriptionsService } = product('device-identity', 'domain/integration-subscriptions.service.js');
  const { DeviceIdentityAuthorityService } = product('device-identity', 'domain/device-identity-authority.service.js');
  const { ServiceClientLifecycleOwnerService } = product('device-identity', 'domain/service-client-lifecycle-owner.service.js');
  const { DeviceIdentityTenantPurgeService } = product('device-identity', 'domain/device-identity-tenant-purge.service.js');
  const { DeviceIdentityController } = product('device-identity', 'domain/device-identity.controller.js');
  const db = new DeviceIdentityPostgresService(); cleanup.push(() => db.onModuleDestroy());
  const store = new DeviceIdentityStore(db);
  const ca = new CertificateAuthorityService(store);
  const integrations = new IntegrationSubscriptionsService(new IntegrationSubscriptionStore(db));
  // Device/IAM/assignment dependencies are not invoked by tenant-wide topology capability bootstrap.
  const authority = new DeviceIdentityAuthorityService(store, ca, undefined, integrations, undefined);
  const lifecycle = new ServiceClientLifecycleOwnerService(authority, integrations);
  const port = await freePort();
  process.env.DEVICE_IDENTITY_SERVICE_HOST = '127.0.0.1'; process.env.DEVICE_IDENTITY_SERVICE_PORT = String(port);
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = process.env.INTERNAL_SERVICE_TOKEN;
  delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
  const app = await tcpOwner([DeviceIdentityController], [{ provide: DeviceIdentityAuthorityService, useValue: authority }, { provide: ServiceClientLifecycleOwnerService, useValue: lifecycle }, { provide: DeviceIdentityTenantPurgeService, useValue: {} }], port);
  cleanup.push(() => app.close());
  const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
  const { firstValueFrom, timeout } = require('rxjs');
  const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } }); cleanup.push(() => client.close());
  const { SERVICE_CLIENT_IDENTITY_COMMANDS: commands } = require('@veyviz/contracts');
  const call = (key, payload) => firstValueFrom(client.send({ cmd: commands[key] }, { tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, ...payload }).pipe(timeout(12000)));
  async function recover(clientId){const original=JSON.parse(fs.readFileSync(path.join(__dirname,'native-consumer-2026-10-03T16-58-46.535Z-a69ed1d9-e765-4d4c-a9ed-09187636f9ed.json')));const stored=require('./issued-credentials.cjs').credentials(path.join(root,original.stateDirectory));const registered=await call('registryGet',{clientId});const rows=await call('listCertificates',{clientId});const certificate=rows.data.find(row=>row.fingerprint===original.issued.fingerprint);if(!certificate)throw Error('retained_certificate_missing');const caRow=await store.getAuthority(tenantId,'service_client');if(!caRow)throw Error('retained_native_CA_missing');const forge=require('node-forge'),caCert=forge.pki.certificateFromPem(caRow.cert_pem),caKey=forge.pki.privateKeyFromPem(caRow.key_pem),leafKeys=forge.pki.rsa.generateKeyPair(2048),leaf=forge.pki.createCertificate();leaf.publicKey=leafKeys.publicKey;leaf.serialNumber='03';leaf.validity.notBefore=new Date(Date.now()-60000);leaf.validity.notAfter=new Date(Math.min(Date.now()+86400000,caCert.validity.notAfter.getTime()));leaf.setSubject([{name:'commonName',value:'127.0.0.1'}]);leaf.setIssuer(caCert.subject.attributes);leaf.setExtensions([{name:'basicConstraints',cA:false},{name:'keyUsage',digitalSignature:true,keyEncipherment:true},{name:'extKeyUsage',serverAuth:true},{name:'subjectAltName',altNames:[{type:7,ip:'127.0.0.1'}]}]);leaf.sign(caKey,forge.md.sha256.create());return {clientId,key:stored.workerKey,cert:stored.workerCertificate,chain:caRow.cert_pem,fingerprint:original.issued.fingerprint,association:registered.data.topologySyncAssociation,certificatePersisted:true,serverPki:{ca:caRow.cert_pem,key:forge.pki.privateKeyToPem(leafKeys.privateKey),cert:forge.pki.certificateToPem(leaf)}};}

  return { database, recover, revoke: (clientId) => call('revokeActiveCertificate', { clientId, actorId: 'owned-sync-fixture-operator' }) };
}
module.exports = { prepare };
