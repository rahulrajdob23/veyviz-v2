'use strict';
require('reflect-metadata');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { createConnection } = require('mongoose');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout } = require('rxjs');
const nativeRuntime = require('./runtime.cjs');
const r = { ...nativeRuntime, product(service, file) {
  const value = nativeRuntime.product(service, file), loaded = custody();
  for (const [source, pair] of Object.entries(loaded)) {
    if (receipt.sourceDistBefore?.[source]) assert.deepEqual(pair, receipt.sourceDistBefore[source], `source changed during owner workflow ${source}`);
    else (receipt.sourceDistBefore ??= {})[source] = pair;
  }
  return value;
} };
const { DEVICE_IDENTITY_COMMANDS: devices, SERVICE_CLIENT_IDENTITY_COMMANDS: clients } = require('@veyviz/contracts');
const id = randomUUID();
const tenantId = `wake-${id.slice(0, 8)}`;
const database = `wake_${id.replaceAll('-', '')}`;
const cleanup = [];
const receipt = { runId: id, tenantId, database, capturedAt: new Date().toISOString(), checks: [], stages: [], proofLimits: [
  'Native PostgreSQL DeviceIdentity certificates, service-client update and AI wake runtime authority; native Mongo Topology reference validation over real TCP.',
  'Initial tenant site/agent/camera and active connector mappings are controlled native store inputs. Human enrollment, IAM device reconciliation and installed connector lifecycle are outside this refusal reproduction.',
  'The new native Forensics version1/capacity1 policy is validated from committed active config over real TLS with a separate DeviceIdentity JWT identity. No grant response is fabricated.',
  'No MQTT, local relay, worker Applied, inference, deployment or external messaging acceptance is claimed.',
] };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const stage = name => receipt.stages.push({ name, at: new Date().toISOString() });
function observe(name, passed, data) { receipt.checks.push({ name, passed, data }); }
const priorPairs = JSON.parse(r.fs.readFileSync(r.path.join(__dirname,
  'AI06-AI07-assignment-native-final-2026-10-03T04-10-22.415Z-4f1edb0b-98bc-4df4-95df-b816a0ad454c.json'), 'utf8')).sourceDistAfter;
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
  for (const [source, pair] of Object.entries(pairs)) if (priorPairs[source]) assert.deepEqual(pair, priorPairs[source], 'original native pair changed '+source);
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
    const { CamerasService } = load('topology', 'services/cameras.service.js');
    const { ForensicsDbService } = load('forensics', 'persistence/forensics-db.service.js');
    const { ForensicsAiExecutionConfigService } = load('forensics', 'services/forensics-ai-execution-config.service.js');
    const { ForensicsAssignmentValidationController } = load('forensics', 'services/forensics-assignment-validation.controller.js');
    const { ForensicsAssignmentValidationClient } = load('device-identity', 'domain/forensics-assignment-validation.client.js');
    const { TopologyDomainService } = load('topology', 'domains/topology/topology.service.js');
    const { TopologyDomainController } = load('topology', 'domains/topology/topology.controller.js');
    const { HttpRpcExceptionFilter } = load('topology', 'http-rpc-exception.filter.js');
    const { IamService } = load('iam', 'domain/iam.service.js');
    const { PolicyAuditRuntimeService } = load('policy-audit', 'policy-audit-runtime.service.js');
    const iamDefinitions = [['permission', 'iam-permission', 'IamPermissionEntity', 'IamPermissionSchema'], ['role', 'iam-role', 'IamRoleEntity', 'IamRoleSchema'], ['rolePermission', 'iam-role-permission', 'IamRolePermissionEntity', 'IamRolePermissionSchema'], ['binding', 'iam-principal-binding', 'IamPrincipalBindingEntity', 'IamPrincipalBindingSchema'], ['destroyed', 'iam-destroyed-principal', 'IamDestroyedPrincipalEntity', 'IamDestroyedPrincipalSchema']];
    const iamSchemas = iamDefinitions.map(([key, file, entity, schema]) => [key, load('iam', `models/${file}.model.js`), entity, schema]);
    const definitions = [['sites', 'site', 'SiteEntity', 'SiteSchema'], ['agents', 'agent', 'AgentEntity', 'AgentSchema'], ['cameras', 'camera', 'CameraEntity', 'CameraSchema'], ['zones', 'zone', 'ZoneEntity', 'ZoneSchema']];
    const schemas = definitions.map(([key, file, entity, schema]) => [key, load('topology', `models/${file}.model.js`), entity, schema]);
    assert.deepEqual(custody(), receipt.sourceDistBefore);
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
    await models.cameras.create({ tenantId, id: 'registry-wake', cameraId: 'camera-wake', agentId: 'agent-wake', siteId: 'site-wake', name: 'Synthetic camera', rtspUrl: 'rtsp://fixture.invalid/synthetic', permitted: true, enabledAiRuleIntents: ['queue_zone'] });
    const references = new TopologyReferenceValidationService(models.agents, models.cameras, models.sites, models.zones);
    const deps = Array(18).fill(undefined); deps[1] = new CamerasService(models.cameras); deps[8] = references;
    const topology = new TopologyDomainService(...deps);
    const topologyPort = await r.freePort(); Object.assign(process.env, { TOPOLOGY_SERVICE_HOST: '127.0.0.1', TOPOLOGY_SERVICE_PORT: String(topologyPort) });
    const topologyApp = await r.tcpOwner([TopologyDomainController], [{ provide: TopologyDomainService, useValue: topology }], topologyPort, new HttpRpcExceptionFilter()); cleanup.push(() => topologyApp.close());
    const topologyClient = new TopologyIdentityDependenciesClient(); cleanup.push(() => topologyClient.onModuleDestroy());
    const db = new DeviceIdentityPostgresService(); cleanup.push(() => db.onModuleDestroy());
    const { applyDeviceIdentitySchema } = load('device-identity', 'migration/device-identity-schema.js');
    receipt.identitySchema = await applyDeviceIdentitySchema(db, ['001_device_identity_authority.sql', '002_service_client_ai_assignment_audit.sql']
      .map(file => r.fs.readFileSync(r.path.join(r.root, 'services/device-identity/migrations', file), 'utf8')).join('\n'));
    Object.assign(process.env, { POLICY_AUDIT_DB_HOST: '127.0.0.1', POLICY_AUDIT_DB_PORT: '51470', POLICY_AUDIT_DB_USER: 'workflow_forensics', POLICY_AUDIT_DB_NAME: database, POLICY_AUDIT_DB_SSLMODE: 'disable' });
    const audit = new PolicyAuditRuntimeService(); await audit.onModuleInit(); cleanup.push(() => audit.onModuleDestroy());
    const iamModels = Object.fromEntries(iamSchemas.map(([key, exports, entity, schema]) => [key, mongo.model(exports[entity].name, exports[schema])]));
    await Promise.all(Object.values(iamModels).map(m => m.init()));
    const iam = new IamService(iamModels.permission, iamModels.role, iamModels.rolePermission, iamModels.binding, iamModels.destroyed, audit);
    const deviceIam = { reconcile: (tenantId, deviceId, enabled) => iam.reconcileDeviceRuntimeAccess({ tenantId, deviceId, enabled }) };
    const store = new DeviceIdentityStore(db), ca = new CertificateAuthorityService(store);
    await store.upsertDevice(tenantId, 'connector-wake', { status: 'active', mqttIdentityEnabled: true, mqttUsername: 'connector-wake', agents: ['agent-wake'], cameras: [{ cameraId: 'camera-wake', agentId: 'agent-wake', siteId: 'site-wake' }] });
    const integrations = new IntegrationSubscriptionsService(new IntegrationSubscriptionStore(db));
    Object.assign(process.env, { FORENSICS_DB_HOST: '127.0.0.1', FORENSICS_DB_PORT: '51470',
      FORENSICS_DB_USER: 'workflow_forensics', FORENSICS_DB_PASSWORD: 'isolated-trust-fixture',
      FORENSICS_DB_NAME: database, FORENSICS_DB_SSLMODE: 'disable', FORENSICS_RUN_MIGRATIONS: 'true',
      FORENSICS_AI_INBOX_ENABLED: 'true', DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET: randomUUID() + randomUUID() });
    delete process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET_FILE;
    const forensicsDb = new ForensicsDbService(); await forensicsDb.onModuleInit(); cleanup.push(() => forensicsDb.onModuleDestroy());
    const configuration = new ForensicsAiExecutionConfigService(forensicsDb);
    const validationPki = require('./AI06-AI07-local-pki.cjs').server(), forensicsPort = await r.freePort();
    const validationCaPath = r.path.join(require('node:os').tmpdir(), `owned-ai-validation-ca-${id}.pem`);
    r.fs.writeFileSync(validationCaPath, validationPki.ca); cleanup.push(() => r.fs.unlinkSync(validationCaPath));
    Object.assign(process.env, { FORENSICS_SERVICE_HOST: 'localhost', FORENSICS_SERVICE_PORT: String(forensicsPort),
      FORENSICS_SERVICE_TLS_ENABLED: 'true', INTERNAL_SERVICE_CA_CERT_FILE: validationCaPath });
    const { Module } = require('@nestjs/common'), { NestFactory } = require('@nestjs/core');
    class ValidationModule {}
    Module({ controllers: [ForensicsAssignmentValidationController], providers: [{ provide: ForensicsAiExecutionConfigService, useValue: configuration }] })(ValidationModule);
    const validationApp = await NestFactory.createMicroservice(ValidationModule, { transport: Transport.TCP,
      options: { host: '127.0.0.1', port: forensicsPort, tlsOptions: { key: validationPki.key, cert: validationPki.cert } },
      logger: false, abortOnError: false });
    await r.deadline(validationApp.listen(), 'validation_tls_start'); cleanup.push(() => validationApp.close());
    const validator = new ForensicsAssignmentValidationClient(topologyClient); cleanup.push(() => validator.onModuleDestroy());
    const authority = new DeviceIdentityAuthorityService(store, ca, topologyClient, integrations, deviceIam, validator);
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
    const certs = [], nativeCertificates = {};
    for (const [kind, subject, commands] of [['device', 'connector-wake', devices], ['service_client', 'worker-wake', clients]]) {
      const body = kind === 'device' ? { deviceId: subject, ttlMinutes: 5 } : { clientId: subject, ttlMinutes: 5 };
      const issue = await call(commands.issueBootstrapToken, { body });
      const csr = r.clientCsr(subject);
      const result = await call(commands.bootstrapCertificate, { body: { tenantId, ...body, bootstrapToken: issue.data.bootstrapToken, csr: csr.csr } });
      assert(result.data.fingerprint && result.data.certificatePem);
      certs.push({ kind, subject, fingerprint: result.data.fingerprint });
      nativeCertificates[kind] = { ...result.data, key: csr.key };
    }
    observe('separate native connector and worker certificates persisted', true, certs);
    const mapping = await topologyClient.validateMappings(tenantId, ['agent-wake'], [{ cameraId: 'camera-wake', agentId: 'agent-wake', siteId: 'site-wake' }]);
    assert.equal(mapping.valid, true); observe('actual Topology mapping validation accepted owned tenant/camera/agent/site', true);
    stage('actual_configuration_and_assignment');
    const config = await configuration.revise(tenantId, 'worker-wake', { state: 'active', mode: 'mock',
      recipeRef: 'mock-face-search', providerRef: 'mock-fixture', modelRef: 'synthetic-model' }, 'owned-wake-operator');
    assert.equal(config.revision, 1);
    const { SignJWT } = require('jose');
    const signedBody = { tenantId, serviceClientId: 'worker-wake',
      requestedCapabilityVersions: { 'forensics.face_search.v1': '1' }, kinds: ['read_investigation'] };
    for (const [name, delta, wrongKey] of [['wrong_subject', { sub: 'api-gateway' }],
      ['wrong_purpose', { purpose: 'forensics.execute' }], ['wrong_tenant', { tenantId: 'foreign-tenant' }],
      ['wrong_key', {}, true]]) {
      const claims = { tokenUse: 'internal_service', purpose: 'forensics.ai-assignment.validate', tenantId, ...delta };
      const jwt = await new SignJWT(claims).setProtectedHeader({ alg: 'HS256' })
        .setIssuer('veyviz-device-identity').setSubject(delta.sub ?? 'device-identity')
        .setAudience('veyviz-forensics-assignment-validation').setIssuedAt().setExpirationTime('60s').setJti(randomUUID())
        .sign(new TextEncoder().encode(wrongKey ? randomUUID() + randomUUID() : process.env.DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET));
      let rejection;
      try { await firstValueFrom(validator.client.send({ cmd: 'forensics.ai-assignment.validate' },
        { tenantId, body: signedBody, internalToken: jwt }).pipe(timeout(7000))); }
      catch (error) { rejection = r.safeError(error); }
      observe(`native TLS validation ${name} refuses`, rejection?.status === 403, rejection);
      assert.equal(rejection?.status, 403); assert.deepEqual(await configuration.getCurrent(tenantId, 'worker-wake'), config);
    }
    const selection = { expectedAssociationVersion: 0, action: 'enable', connectorDeviceId: 'connector-wake',
      connectorAgentId: 'agent-wake', cameraRefs: ['camera-wake'], scopeRefs: ['site-wake'],
      requestedCapabilityVersions: { 'forensics.face_search.v1': '1' }, kinds: ['read_investigation'] };
    const before = await store.getServiceClient(tenantId, 'worker-wake');
    for (const [name, change] of [['unknown_profile', { requestedCapabilityVersions: { face_search: 'v1' } }],
      ['unsupported_version', { requestedCapabilityVersions: { 'forensics.face_search.v1': '2' } }],
      ['foreign_scope', { scopeRefs: ['foreign-site'] }]]) {
      let rejection;
      try { await call(clients.registryUpdate, { clientId: 'worker-wake', body: { aiWorkerAssignment: { ...selection, ...change } } }); }
      catch (error) { rejection = r.safeError(error); }
      observe(`${name} refuses before grant mutation`, rejection?.status === 403, rejection);
      assert.equal(rejection?.status, 403); assert.deepEqual(await store.getServiceClient(tenantId, 'worker-wake'), before);
    }
    await call(clients.registryUpdate, { clientId: 'worker-wake', body: { aiWorkerAssignment: selection } });
    const persisted = await store.getServiceClient(tenantId, 'worker-wake');
    assert.equal(persisted.aiWorkerAssignment.state, 'active');
    assert.equal(persisted.aiWorkerAssignment.grant.capabilities['forensics.face_search.v1'], 1);
    assert.equal(persisted.aiWorkerAssignment.requestedCapabilityVersions['forensics.face_search.v1'], '1');
    observe('actual TLS owner config revision validates native version1/capacity1 and current scope', true, persisted.aiWorkerAssignment);
    const snapshot = await firstValueFrom(client.send({ cmd: 'device_identity.ai-associations.runtime_snapshot' }, { tenantId, internalToken: token }).pipe(timeout(10000)));
    assert.equal(snapshot.data.aiWakeAssociations.length, 1);
    observe('native runtime wake snapshot exposes exactly the eligible current association', true, snapshot);
    const cold = new Pool({ host: '127.0.0.1', port: 51470, user: 'workflow_forensics', database, connectionTimeoutMillis: 5000 });
    try {
      const row = await cold.query('select document from device_identity_service_clients where tenant_id=$1 and client_id=$2', [tenantId, 'worker-wake']);
      assert.deepEqual(row.rows[0].document, persisted);
      const certificates = await cold.query('select ((select count(*) from device_identity_device_certificates where tenant_id=$1)+(select count(*) from device_identity_service_client_certificates where tenant_id=$1))::int as count', [tenantId]);
      assert.equal(certificates.rows[0].count, 2);
      const configs = await cold.query('select revision,state from forensics_ai_execution_configurations where tenant_id=$1 and service_client_id=$2', [tenantId, 'worker-wake']);
      assert.equal(configs.rows.length, 1); assert.equal(Number(configs.rows[0].revision), 1);
      observe('independent cold native authority/config grant and two certificates retained', true);
    } finally { await cold.end(); }
    await require('./AI06-AI07-transport-isolated-worker.cjs').run({
      r, id, tenantId, database, mongo, models, topology, deps, topologyPort, identityPort, token,
      store, authority, configuration, nativeCertificates, association: snapshot.data.aiWakeAssociations[0],
      cleanup, receipt, observe, stage, call, clients,
    });
    receipt.status = 'passed';
    receipt.sourceDistAfter = custody(); assert.deepEqual(receipt.sourceDistAfter, receipt.sourceDistBefore);
  } catch (error) { receipt.status = 'fixture_or_runtime_failure'; receipt.error = r.safeError(error); process.exitCode = 1; }
  finally {
    receipt.cleanupErrors = [];
    for (const close of cleanup.reverse()) try { await r.deadline(Promise.resolve().then(close), 'cleanup', 10000); } catch (error) { receipt.cleanupErrors.push(r.safeError(error)); process.exitCode = 1; }
    receipt.closedAt = new Date().toISOString();
    receipt.driverSha256 = hash(r.fs.readFileSync(__filename));
    const output = r.path.join(__dirname, `AI06-AI07-isolated-worker-native-${receipt.capturedAt.replaceAll(':', '-')}-${id}.json`);
    r.fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify({ output, status: receipt.status, checks: receipt.checks.length, error: receipt.error, cleanupErrors: receipt.cleanupErrors }));
  }
}
main();
