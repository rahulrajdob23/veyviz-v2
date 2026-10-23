'use strict';
const { fs, path, root, product, freePort, tcpOwner, clientCsr, randomUUID } = require('../ai-sync/runtime.cjs');
async function prepare(tenantId, cleanup, retainedDatabase) {
  const { Pool } = require('pg');
  const database = retainedDatabase ?? `workflow_ai_sync_${randomUUID().replaceAll('-', '')}`;
  if(!retainedDatabase){ const pgRoot = new Pool({ host: '127.0.0.1', port: 51470, user: 'workflow_forensics', database: 'workflow_forensics_root', connectionTimeoutMillis: 8000 });
  try { await pgRoot.query(`CREATE DATABASE "${database}"`); } finally { await pgRoot.end(); }}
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
  if(!retainedDatabase) await db.query(fs.readFileSync(path.join(root, 'services/device-identity/migrations/001_device_identity_authority.sql'), 'utf8'));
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
  async function bootstrap(clientId, purposes) {
    const registered = retainedDatabase?await call('registryGet',{clientId}):await call('registryCreate', { actorId: 'owned-sync-fixture-operator', body: { clientId, displayName: clientId, requestedPurposes: purposes, adminStatus: 'active' } });
    const issued = await call('issueBootstrapToken', { actorId: 'owned-sync-fixture-operator', body: { clientId, ttlMinutes: 5 } });
    const keys = clientCsr(clientId);
    const bootstrapped = await call('bootstrapCertificate', { body: { tenantId, clientId, bootstrapToken: issued.data.bootstrapToken, csr: keys.csr } });
    const certificate = bootstrapped.data;
    const rows = await call('listCertificates', { clientId });
    if (!rows.data.some((r) => r.fingerprint === certificate.fingerprint)) throw new Error('certificate_not_persisted');
    return { clientId, key: keys.key, cert: certificate.certificatePem, chain: certificate.certificateChainPem, fingerprint: certificate.fingerprint, association: registered.data.topologySyncAssociation, certificatePersisted: true };
  }
  return { database, bootstrap, revoke: (clientId) => call('revokeActiveCertificate', { clientId, actorId: 'owned-sync-fixture-operator' }) };
}
module.exports = { prepare };
