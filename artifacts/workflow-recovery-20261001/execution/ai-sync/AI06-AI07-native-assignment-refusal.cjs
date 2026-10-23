'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { createConnection } = require('mongoose');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout } = require('rxjs');
const r = require('./runtime.cjs');
const { DEVICE_IDENTITY_COMMANDS: devices, SERVICE_CLIENT_IDENTITY_COMMANDS: clients } = require('@veyviz/contracts');
const id = randomUUID();
const tenantId = `wake-${id.slice(0, 8)}`;
const database = `wake_${id.replaceAll('-', '')}`;
const cleanup = [];
const receipt = { runId: id, tenantId, database, capturedAt: new Date().toISOString(), checks: [], stages: [], proofLimits: [
  'Native PostgreSQL DeviceIdentity certificates, service-client update and AI wake runtime authority; native Mongo Topology reference validation over real TCP.',
  'Initial tenant site/agent/camera and active connector mappings are controlled native store inputs. Human enrollment, IAM device reconciliation and installed connector lifecycle are outside this refusal reproduction.',
  'No assignment validator or grant response is fabricated. No broker is pulled or started until native assignment eligibility is established.',
  'No MQTT, local relay, worker Applied, inference, deployment or external messaging acceptance is claimed.',
] };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const stage = name => receipt.stages.push({ name, at: new Date().toISOString() });
function observe(name, passed, data) { receipt.checks.push({ name, passed, data }); }
function custody() {
  const pairs = {};
  for (const filename of Object.keys(require.cache)) {
    const relative = r.path.relative(r.root, filename).replaceAll('\\', '/');
    if (!/^(services|libs)\/[^/]+\/dist\/.*\.js$/.test(relative)) continue;
    const source = relative.replace('/dist/', '/src/').replace(/\.js$/, '.ts');
    if (!r.fs.existsSync(r.path.join(r.root, source))) continue;
    const distStat = r.fs.statSync(filename), sourceStat = r.fs.statSync(r.path.join(r.root, source));
    assert(distStat.mtimeMs >= sourceStat.mtimeMs, `stale compiled module ${source}`);
    pairs[source] = { sourceSha256: hash(r.fs.readFileSync(r.path.join(r.root, source))), dist: relative, distSha256: hash(r.fs.readFileSync(filename)) };
  }
  return pairs;
}
async function main() {
  try {
    stage('native_modules_and_private_environment');
    const load = (service, file) => r.product(service, file);
    const { DeviceIdentityPostgresService } = load('device-identity', 'persistence/device-identity-postgres.service.js');
    const { DeviceIdentityStore } = load('device-identity', 'persistence/device-identity.store.js');
    const { CertificateAuthorityService } = load('device-identity', 'domain/certificate-authority.service.js');
    const { IntegrationSubscriptionStore } = load('device-identity', 'persistence/integration-subscription.store.js');
    const { IntegrationSubscriptionsService } = load('device-identity', 'domain/integration-subscriptions.service.js');
    const { DeviceIdentityAuthorityService } = load('device-identity', 'domain/device-identity-authority.service.js');
    const { ServiceClientLifecycleOwnerService } = load('device-identity', 'domain/service-client-lifecycle-owner.service.js');
    const { DeviceIdentityController } = load('device-identity', 'domain/device-identity.controller.js');
    const { DeviceIdentityTenantPurgeService } = load('device-identity', 'domain/device-identity-tenant-purge.service.js');
    const { AiWorkerAuthorityService } = load('device-identity', 'domain/ai-worker-authority.service.js');
    const { AiWorkerController } = load('device-identity', 'domain/ai-worker.controller.js');
    const { TopologyIdentityDependenciesClient } = load('device-identity', 'domain/topology-identity-dependencies.client.js');
    const { TopologyReferenceValidationService } = load('topology', 'services/topology-reference-validation.service.js');
    const { TopologyDomainService } = load('topology', 'domains/topology/topology.service.js');
    const { TopologyDomainController } = load('topology', 'domains/topology/topology.controller.js');
    const { HttpRpcExceptionFilter } = load('topology', 'http-rpc-exception.filter.js');
    const { IamService } = load('iam', 'domain/iam.service.js');
    const { PolicyAuditRuntimeService } = load('policy-audit', 'policy-audit-runtime.service.js');
    const iamDefinitions = [['permission', 'iam-permission', 'IamPermissionEntity', 'IamPermissionSchema'], ['role', 'iam-role', 'IamRoleEntity', 'IamRoleSchema'], ['rolePermission', 'iam-role-permission', 'IamRolePermissionEntity', 'IamRolePermissionSchema'], ['binding', 'iam-principal-binding', 'IamPrincipalBindingEntity', 'IamPrincipalBindingSchema'], ['destroyed', 'iam-destroyed-principal', 'IamDestroyedPrincipalEntity', 'IamDestroyedPrincipalSchema']];
    const iamSchemas = iamDefinitions.map(([key, file, entity, schema]) => [key, load('iam', `models/${file}.model.js`), entity, schema]);
    const definitions = [['sites', 'site', 'SiteEntity', 'SiteSchema'], ['agents', 'agent', 'AgentEntity', 'AgentSchema'], ['cameras', 'camera', 'CameraEntity', 'CameraSchema'], ['zones', 'zone', 'ZoneEntity', 'ZoneSchema']];
    const schemas = definitions.map(([key, file, entity, schema]) => [key, load('topology', `models/${file}.model.js`), entity, schema]);
    receipt.sourceDistBefore = custody();
    for (const key of Object.keys(process.env)) if (/^(DEVICE_CA_|SERVICE_CLIENT_CA_|DEVICE_IDENTITY_DB_|.*INTERNAL_SERVICE_TOKEN)/.test(key)) delete process.env[key];
    const token = randomUUID();
    Object.assign(process.env, { INTERNAL_SERVICE_TOKEN: token, DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN: token, INTERNAL_SERVICE_TLS_ENABLED: 'false', TOPOLOGY_SERVICE_TLS_ENABLED: 'false', DEVICE_IDENTITY_SERVICE_TLS_ENABLED: 'false', DEVICE_IDENTITY_DB_HOST: '127.0.0.1', DEVICE_IDENTITY_DB_PORT: '51470', DEVICE_IDENTITY_DB_USER: 'workflow_forensics', DEVICE_IDENTITY_DB_NAME: database, DEVICE_IDENTITY_DB_SSLMODE: 'disable' });
    const admin = new Pool({ host: '127.0.0.1', port: 51470, user: 'workflow_forensics', database: 'workflow_forensics_root', connectionTimeoutMillis: 5000 });
    try { await admin.query(`CREATE DATABASE "${database}"`); } finally { await admin.end(); }
    const mongo = await r.deadline(createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName: database, serverSelectionTimeoutMS: 5000 }).asPromise(), 'mongo'); cleanup.push(() => mongo.close());
    const models = Object.fromEntries(schemas.map(([key, exports, entity, schema]) => [key, mongo.model(exports[entity].name, exports[schema])]));
    await Promise.all(Object.values(models).map(m => m.init()));
    await models.sites.create({ tenantId, id: 'site-wake', name: 'Synthetic wake site' });
    await models.agents.create({ tenantId, id: 'agent-wake', siteId: 'site-wake', name: 'Synthetic connector', lastSeen: Date.now() });
    await models.cameras.create({ tenantId, id: 'registry-wake', cameraId: 'camera-wake', agentId: 'agent-wake', siteId: 'site-wake', name: 'Synthetic camera', rtspUrl: 'rtsp://fixture.invalid/synthetic', permitted: true });
    const references = new TopologyReferenceValidationService(models.agents, models.cameras, models.sites, models.zones);
    const deps = Array(18).fill(undefined); deps[8] = references;
    const topology = new TopologyDomainService(...deps);
    const topologyPort = await r.freePort(); Object.assign(process.env, { TOPOLOGY_SERVICE_HOST: '127.0.0.1', TOPOLOGY_SERVICE_PORT: String(topologyPort) });
    const topologyApp = await r.tcpOwner([TopologyDomainController], [{ provide: TopologyDomainService, useValue: topology }], topologyPort, new HttpRpcExceptionFilter()); cleanup.push(() => topologyApp.close());
    const topologyClient = new TopologyIdentityDependenciesClient(); cleanup.push(() => topologyClient.onModuleDestroy());
    const db = new DeviceIdentityPostgresService(); cleanup.push(() => db.onModuleDestroy());
    await db.query(r.fs.readFileSync(r.path.join(r.root, 'services/device-identity/migrations/001_device_identity_authority.sql'), 'utf8'));
    Object.assign(process.env, { POLICY_AUDIT_DB_HOST: '127.0.0.1', POLICY_AUDIT_DB_PORT: '51470', POLICY_AUDIT_DB_USER: 'workflow_forensics', POLICY_AUDIT_DB_NAME: database, POLICY_AUDIT_DB_SSLMODE: 'disable' });
    const audit = new PolicyAuditRuntimeService(); await audit.onModuleInit(); cleanup.push(() => audit.onModuleDestroy());
    const iamModels = Object.fromEntries(iamSchemas.map(([key, exports, entity, schema]) => [key, mongo.model(exports[entity].name, exports[schema])]));
    await Promise.all(Object.values(iamModels).map(m => m.init()));
    const iam = new IamService(iamModels.permission, iamModels.role, iamModels.rolePermission, iamModels.binding, iamModels.destroyed, audit);
    const deviceIam = { reconcile: (tenantId, deviceId, enabled) => iam.reconcileDeviceRuntimeAccess({ tenantId, deviceId, enabled }) };
    const store = new DeviceIdentityStore(db), ca = new CertificateAuthorityService(store);
    await store.upsertDevice(tenantId, 'connector-wake', { status: 'active', mqttIdentityEnabled: true, mqttUsername: 'connector-wake', agents: ['agent-wake'], cameras: [{ cameraId: 'camera-wake', agentId: 'agent-wake', siteId: 'site-wake' }] });
    const integrations = new IntegrationSubscriptionsService(new IntegrationSubscriptionStore(db));
    const authority = new DeviceIdentityAuthorityService(store, ca, topologyClient, integrations, deviceIam);
    receipt.ownerBoundaryErrors = [];
    for (const method of ['serviceClientCreate', 'issueDeviceBootstrapToken', 'issueServiceClientBootstrapToken', 'bootstrapDeviceCertificate', 'bootstrapServiceClientCertificate', 'serviceClientUpdate']) {
      const original = authority[method].bind(authority);
      authority[method] = async (...args) => { try { return await original(...args); } catch (error) { receipt.ownerBoundaryErrors.push({ method, ...r.safeError(error) }); throw error; } };
    }
    const aiAuthority = new AiWorkerAuthorityService(store, topologyClient);
    const identityPort = await r.freePort();
    const app = await r.tcpOwner([DeviceIdentityController, AiWorkerController], [{ provide: DeviceIdentityAuthorityService, useValue: authority }, { provide: ServiceClientLifecycleOwnerService, useValue: new ServiceClientLifecycleOwnerService(authority, integrations) }, { provide: DeviceIdentityTenantPurgeService, useValue: {} }, { provide: AiWorkerAuthorityService, useValue: aiAuthority }], identityPort); cleanup.push(() => app.close());
    const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port: identityPort } }); cleanup.push(() => client.close());
    const call = (cmd, payload) => firstValueFrom(client.send({ cmd }, { tenantId, internalToken: token, actorId: 'owned-wake-operator', ...payload }).pipe(timeout(10000)));
    stage('actual_owner_bootstrap_certificates');
    await call(clients.registryCreate, { body: { clientId: 'worker-wake', displayName: 'Synthetic worker', requestedPurposes: ['ai_jobs', 'topology_sync'], adminStatus: 'active' } });
    const certs = [];
    for (const [kind, subject, commands] of [['device', 'connector-wake', devices], ['service_client', 'worker-wake', clients]]) {
      const body = kind === 'device' ? { deviceId: subject, ttlMinutes: 5 } : { clientId: subject, ttlMinutes: 5 };
      const issue = await call(commands.issueBootstrapToken, { body });
      const csr = r.clientCsr(subject);
      const result = await call(commands.bootstrapCertificate, { body: { tenantId, ...body, bootstrapToken: issue.data.bootstrapToken, csr: csr.csr } });
      assert(result.data.fingerprint && result.data.certificatePem);
      certs.push({ kind, subject, fingerprint: result.data.fingerprint });
    }
    observe('separate native connector and worker certificates persisted', true, certs);
    const mapping = await topologyClient.validateMappings(tenantId, ['agent-wake'], [{ cameraId: 'camera-wake', agentId: 'agent-wake', siteId: 'site-wake' }]);
    assert.equal(mapping.valid, true); observe('actual Topology mapping validation accepted owned tenant/camera/agent/site', true);
    const before = await store.getServiceClient(tenantId, 'worker-wake');
    stage('supported_assignment_enable');
    let rejection;
    try { await call(clients.registryUpdate, { clientId: 'worker-wake', body: { aiWorkerAssignment: { expectedAssociationVersion: 0, action: 'enable', connectorDeviceId: 'connector-wake', connectorAgentId: 'agent-wake', cameraRefs: ['camera-wake'], scopeRefs: ['site-wake'], requestedCapabilityVersions: { face_search: 'v1' }, kinds: ['read_investigation'] } } }); }
    catch (error) { rejection = r.safeError(error); }
    receipt.assignmentRejection = rejection;
    assert.equal(rejection?.status, 503); assert.equal(rejection?.message, 'AI capability and scope validation is unavailable');
    assert.deepEqual(await store.getServiceClient(tenantId, 'worker-wake'), before);
    const snapshot = await firstValueFrom(client.send({ cmd: 'device_identity.ai-associations.runtime_snapshot' }, { tenantId, internalToken: token }).pipe(timeout(10000)));
    assert.deepEqual(snapshot.data.aiWakeAssociations, []);
    observe('native enable refuses missing capability/scope validator without grant mutation', true, rejection);
    observe('actual runtime wake snapshot contains no eligible association', true, snapshot);
    const cold = new Pool({ host: '127.0.0.1', port: 51470, user: 'workflow_forensics', database, connectionTimeoutMillis: 5000 });
    try {
      const row = await cold.query('select document from device_identity_service_clients where tenant_id=$1 and client_id=$2', [tenantId, 'worker-wake']);
      assert.deepEqual(row.rows[0].document, before);
      const certificates = await cold.query('select ((select count(*) from device_identity_device_certificates where tenant_id=$1)+(select count(*) from device_identity_service_client_certificates where tenant_id=$1))::int as count', [tenantId]);
      assert.equal(certificates.rows[0].count, 2);
      observe('independent cold native authority rows unchanged and two certificates retained', true);
    } finally { await cold.end(); }
    receipt.status = 'reproduced_gap';
    receipt.sourceDistAfter = custody(); assert.deepEqual(receipt.sourceDistAfter, receipt.sourceDistBefore);
  } catch (error) { receipt.status = 'fixture_or_runtime_failure'; receipt.error = r.safeError(error); process.exitCode = 1; }
  finally {
    receipt.cleanupErrors = [];
    for (const close of cleanup.reverse()) try { await r.deadline(Promise.resolve().then(close), 'cleanup', 10000); } catch (error) { receipt.cleanupErrors.push(r.safeError(error)); process.exitCode = 1; }
    receipt.closedAt = new Date().toISOString();
    receipt.driverSha256 = hash(r.fs.readFileSync(__filename));
    const output = r.path.join(__dirname, `AI06-AI07-assignment-refusal-${receipt.capturedAt.replaceAll(':', '-')}-${id}.json`);
    r.fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify({ output, status: receipt.status, checks: receipt.checks.length, error: receipt.error, cleanupErrors: receipt.cleanupErrors }));
  }
}
main();
