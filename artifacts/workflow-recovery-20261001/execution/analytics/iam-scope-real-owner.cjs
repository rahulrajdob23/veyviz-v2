'use strict';
// Native read-only IAM resolution. Initial role/binding records are synthetic business inputs.
require('reflect-metadata');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const mongoose = require('mongoose');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout } = require('rxjs');
const plumbing = require('../ai-sync/runtime.cjs');
const root = path.resolve(__dirname, '../../../..');
const loaded = new Set();
function product(owner, file) {
  const compiled = `services/${owner}/dist/${file}`;
  const source = `services/${owner}/src/${file.replace(/\.js$/, '.ts')}`;
  for (const name of [source, compiled]) assert(fs.existsSync(path.join(root, name)), `missing:${name}`);
  assert(fs.statSync(path.join(root, compiled)).mtimeMs >= fs.statSync(path.join(root, source)).mtimeMs,
    `build_required:${source}`);
  loaded.add(source); loaded.add(compiled);
  return require(path.join(root, compiled));
}
function fingerprints() {
  return Object.fromEntries([...loaded, path.relative(root, __filename).replace(/\\/g, '/')].sort()
    .map(name => [name, createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex')]));
}
function nativeModel(connection, owner, file, entity, schema) {
  const exports = product(owner, file);
  return connection.models[entity] ?? connection.model(entity, exports[schema]);
}
function unusedLifecycle(name) {
  // Never return an invented identity/audit/lifecycle success from this scope fixture.
  return new Proxy({}, { get(_target, key) {
    if (key === 'then' || typeof key === 'symbol') return undefined;
    if (['onModuleInit', 'onModuleDestroy', 'onApplicationBootstrap', 'beforeApplicationShutdown',
      'onApplicationShutdown'].includes(key)) return undefined;
    return () => { throw new Error(`out_of_scope_lifecycle:${name}:${String(key)}`); };
  } });
}

// Exported solely for a later actual A08 fixture: no import-time environment/DB/network mutation.
async function startNativeIamScopeOwner({ connection, topologyPort, tenantId, siteA,
  permissionId = 'analytics.global_kpis.read', seed = true }) {
  assert(connection?.readyState === 1 && tenantId && siteA, 'connected_owned_fixture_required');
  assert(Number.isSafeInteger(topologyPort) && topologyPort > 0, 'loopback_topology_port_required');
  assert(process.env.INTERNAL_SERVICE_TOKEN && process.env.IAM_INTERNAL_SERVICE_TOKEN,
    'explicit_internal_tokens_required');
  assert(process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED !== 'true', 'unsigned_fixture_only');
  process.env.TOPOLOGY_SERVICE_HOST = '127.0.0.1';
  process.env.TOPOLOGY_SERVICE_PORT = String(topologyPort);
  const definitions = [
    ['permission', 'iam-permission', 'IamPermissionEntity', 'IamPermissionSchema'],
    ['role', 'iam-role', 'IamRoleEntity', 'IamRoleSchema'],
    ['rolePermission', 'iam-role-permission', 'IamRolePermissionEntity', 'IamRolePermissionSchema'],
    ['binding', 'iam-principal-binding', 'IamPrincipalBindingEntity', 'IamPrincipalBindingSchema'],
    ['destroyedPrincipal', 'iam-destroyed-principal', 'IamDestroyedPrincipalEntity', 'IamDestroyedPrincipalSchema'],
  ];
  const models = Object.fromEntries(definitions.map(([key, file, entity, schema]) =>
    [key, nativeModel(connection, 'iam', `models/${file}.model.js`, entity, schema)]));
  const principals = { siteUser: randomUUID(), cameraUser: randomUUID(), client: randomUUID(), denied: randomUUID() };
  const roleId = randomUUID();
  if (seed) {
    await models.permission.updateOne({ key: permissionId }, { $setOnInsert: { key: permissionId,
      service: 'analytics', resource: 'global_kpis', action: 'read' } }, { upsert: true });
    await models.role.create({ tenantId, id: roleId, name: `owned-scope-${roleId}`, builtIn: false });
    await models.rolePermission.create({ tenantId, roleId, permissionId });
    // Site binding deliberately authorizes actual cameras without requiring Drawing/areas.
    await models.binding.create([
      { id: randomUUID(), tenantId, principalType: 'user', principalId: principals.siteUser,
        scope: 'site', scopeId: siteA, roleId },
      { id: randomUUID(), tenantId, principalType: 'client', principalId: principals.client,
        scope: 'site', scopeId: siteA, roleId },
    ]);
  }
  const { IamService } = product('iam', 'domain/iam.service.js');
  const { IamController } = product('iam', 'iam.controller.js');
  const { TopologyCameraReferencesClient } = product('iam', 'clients/topology-camera-references.client.js');
  const { AuthorizationSnapshotSigner } = product('iam', 'domain/authorization-snapshot-signer.js');
  const { HttpRpcExceptionFilter } = product('iam', 'http-rpc-exception.filter.js');
  const iam = new IamService(models.permission, models.role, models.rolePermission, models.binding,
    models.destroyedPrincipal, unusedLifecycle('PolicyAuditClient'));
  const referenceClient = new TopologyCameraReferencesClient();
  const types = Reflect.getMetadata('design:paramtypes', IamController);
  assert.equal(types.length, 10, 'review_controller_constructor_if_changed');
  const providers = types.map((provide, index) => ({ provide, useValue:
    index === 0 ? iam : index === 2 ? referenceClient : index === 5 ? new AuthorizationSnapshotSigner()
      : unusedLifecycle(provide.name) }));
  const port = await plumbing.freePort();
  let app; let client;
  try {
    app = await plumbing.tcpOwner([IamController], providers, port, new HttpRpcExceptionFilter());
    client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } });
    const rpc = (cmd, body, scopeTenant = tenantId, token = process.env.IAM_INTERNAL_SERVICE_TOKEN) =>
      firstValueFrom(client.send({ cmd }, { tenantId: scopeTenant, internalToken: token, body }).pipe(timeout(5000)));
    return { port, models, principals, roleId, permissionId, iam, referenceClient, rpc,
      resolveAllowed: ({ principalType = 'user', principalIds, tenantId: scopeTenant = tenantId,
        permissionId: wanted = permissionId }) => rpc('iam.allowed_cameras.resolve',
        { principalType, principalIds, permissionId: wanted }, scopeTenant),
      resolvePermissions: ({ principalId, principalType = 'user', tenantId: scopeTenant = tenantId }) =>
        rpc('iam.permissions.resolve_allowed_in_any_scope', { principalId, principalType,
          requiredPermissions: [permissionId] }, scopeTenant),
      close: async () => { await client.close(); await app.close(); },
    };
  } catch (error) { await client?.close(); await app?.close(); await referenceClient.onModuleDestroy(); throw error; }
}

async function main() {
  const id = randomUUID(); const tenantId = `workflow-iam-${id}`;
  const foreignTenant = `workflow-iam-foreign-${id}`;
  const dbName = `workflow_iam_scope_${id.replace(/-/g, '')}`;
  const prefix = `iam-scope-real-owner-${new Date().toISOString().replace(/:/g, '-')}-${id}`;
  const output = path.join(__dirname, `${prefix}.json`);
  const receipt = { schemaVersion: 1, id, tenantId, foreignTenant, dbName, status: 'initializing', checks: [],
    limits: ['Synthetic initial native role/binding/site/camera records, actual native resolution.',
      'Unsigned internal-token RPC; no human session, Keycloak, mTLS or signed authorization-cache proof.',
      'No policy-audit mutation, live-reader outbox lifecycle, principal destruction or PostgreSQL proof.',
      'Standalone IAM proof; A08 owner/Gateway integration requires later imported helper execution.'] };
  let connection; let coldConnection; let topologyApp; let native; let topologyClient;
  try {
    const uri = process.env.WORKFLOW_MONGO_URI || 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
    assert(/^mongodb:\/\/127\.0\.0\.1:51469\//.test(uri), 'owned_loopback_mongo_only');
    // Tokens stay in process memory; retained receipts contain neither tokens nor inherited credentials.
    process.env.INTERNAL_SERVICE_TOKEN = randomUUID(); process.env.IAM_INTERNAL_SERVICE_TOKEN = randomUUID();
    process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED = 'false';
    delete process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE; delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    connection = await plumbing.deadline(mongoose.createConnection(uri, { dbName,
      serverSelectionTimeoutMS: 5000, maxPoolSize: 5 }).asPromise(), 'mongo_connect');
    const cameraModel = nativeModel(connection, 'topology', 'models/camera.model.js', 'CameraEntity', 'CameraSchema');
    const siteModel = nativeModel(connection, 'topology', 'models/site.model.js', 'SiteEntity', 'SiteSchema');
    const siteA = `site-a-${id}`; const siteB = `site-b-${id}`;
    const cameras = [
      { tenantId, siteId: siteA, id: `registry-a-${id}`, cameraId: `canonical-a-${id}` },
      { tenantId, siteId: siteB, id: `registry-b-${id}`, cameraId: `canonical-b-${id}` },
      { tenantId: foreignTenant, siteId: `foreign-site-${id}`, id: `registry-foreign-${id}`, cameraId: `canonical-foreign-${id}` },
    ];
    await siteModel.create([{ tenantId, id: siteA, name: 'Owned A' }, { tenantId, id: siteB, name: 'Owned B' },
      { tenantId: foreignTenant, id: cameras[2].siteId, name: 'Owned foreign negative' }]);
    await cameraModel.create(cameras.map(row => ({ ...row, name: row.id, agentId: `agent-${id}`,
      rtspUrl: 'rtsp://127.0.0.1/owned-synthetic-input' })));
    const { CamerasService } = product('topology', 'services/cameras.service.js');
    const { SitesService } = product('topology', 'services/sites.service.js');
    const { TopologyDomainService } = product('topology', 'domains/topology/topology.service.js');
    const { TopologyDomainController } = product('topology', 'domains/topology/topology.controller.js');
    const { HttpRpcExceptionFilter } = product('topology', 'http-rpc-exception.filter.js');
    const topology = new TopologyDomainService(undefined, new CamerasService(cameraModel), new SitesService(siteModel));
    const topologyPort = await plumbing.freePort();
    topologyApp = await plumbing.tcpOwner([TopologyDomainController], [{ provide: TopologyDomainService,
      useValue: topology }], topologyPort, new HttpRpcExceptionFilter());
    native = await startNativeIamScopeOwner({ connection, topologyPort, tenantId, siteA });
    topologyClient = ClientProxyFactory.create({ transport: Transport.TCP,
      options: { host: '127.0.0.1', port: topologyPort } });
    await native.models.binding.create({ id: randomUUID(), tenantId, principalType: 'user',
      principalId: native.principals.cameraUser, scope: 'camera', scopeId: cameras[0].cameraId, roleId: native.roleId });
    const canonical = value => [...value].sort();
    async function check(name, action) { await plumbing.deadline(action(), name, 15000);
      receipt.checks.push({ name, pass: true }); }
    receipt.cameraKeys = cameras; receipt.principals = native.principals;
    const expectedHuman = canonical([cameras[0].id, cameras[0].cameraId]);
    await check('human-site-binding-expands-actual-registry-and-canonical-ids', async () => {
      const response = await native.resolveAllowed({ principalIds: [native.principals.siteUser] });
      assert.deepEqual(canonical(response.data), expectedHuman); receipt.humanScope = response.data;
    });
    await check('human-canonical-camera-binding-expands-same-owned-camera', async () => {
      assert.deepEqual(canonical((await native.resolveAllowed({ principalIds: [native.principals.cameraUser] })).data), expectedHuman);
    });
    await check('client-site-binding-is-registry-only', async () => {
      const response = await native.resolveAllowed({ principalType: 'client', principalIds: [native.principals.client] });
      assert.deepEqual(response.data, [cameras[0].id]); receipt.clientScope = response.data;
    });
    await check('unbound-principal-empty-no-sibling-site-grant', async () => {
      assert.deepEqual((await native.resolveAllowed({ principalIds: [native.principals.denied] })).data, []);
    });
    await check('foreign-tenant-does-not-reuse-owned-binding', async () => {
      assert.deepEqual((await native.resolveAllowed({ tenantId: foreignTenant, principalIds: [native.principals.siteUser] })).data, []);
    });
    await check('empty-owned-tenant-has-no-camera-scope', async () => {
      assert.deepEqual((await native.resolveAllowed({ tenantId: `workflow-iam-empty-${id}`, principalIds: [native.principals.siteUser] })).data, []);
    });
    await check('wrong-permission-no-grant', async () => {
      assert.deepEqual((await native.resolveAllowed({ permissionId: 'analytics.unowned.read', principalIds: [native.principals.siteUser] })).data, []);
    });
    await check('empty-principal-request-refused-400', async () => {
      await assert.rejects(native.resolveAllowed({ principalIds: [] }), e => Number(e.status || e.statusCode) === 400);
    });
    await check('native-iam-internal-token-refused-403', async () => {
      await assert.rejects(native.rpc('iam.allowed_cameras.resolve', { principalType: 'user',
        principalIds: [native.principals.siteUser], permissionId: native.permissionId }, tenantId,
      process.env.INTERNAL_SERVICE_TOKEN), e => Number(e.status || e.statusCode) === 403);
    });
    await check('native-topology-reference-token-refused-403', async () => {
      await assert.rejects(firstValueFrom(topologyClient.send({ cmd: 'topology.iam-camera-references.list' },
        { tenantId, internalToken: process.env.IAM_INTERNAL_SERVICE_TOKEN }).pipe(timeout(5000))),
      e => Number(e.status || e.statusCode) === 403);
    });
    await check('actual-general-any-scope-permission-read', async () => {
      const response = await native.resolvePermissions({ principalId: native.principals.siteUser });
      assert(response.data.includes(native.permissionId)); receipt.permissionScope = response.data;
      assert.deepEqual((await native.resolvePermissions({ principalId: native.principals.denied })).data, []);
    });
    const before = await native.models.binding.find({ tenantId }).sort({ id: 1 }).lean().exec();
    await check('cold-owner-reuses-native-persisted-scope-without-writes', async () => {
      await native.close(); native = undefined;
      coldConnection = await plumbing.deadline(mongoose.createConnection(uri, { dbName,
        serverSelectionTimeoutMS: 5000, maxPoolSize: 5 }).asPromise(), 'cold_mongo_connect');
      native = await startNativeIamScopeOwner({ connection: coldConnection, topologyPort, tenantId, siteA, seed: false });
      assert.deepEqual(canonical((await native.resolveAllowed({ principalIds: [receipt.principals.siteUser] })).data), expectedHuman);
      assert.deepEqual(await native.models.binding.find({ tenantId }).sort({ id: 1 }).lean().exec(), before);
    });
    receipt.status = 'passed';
  } catch (error) { receipt.status = 'failed'; receipt.error = plumbing.safeError(error); process.exitCode = 1; }
  finally {
    try {
      await topologyClient?.close();
      await plumbing.deadline(Promise.all([native?.close(), topologyApp?.close()]), 'owner_cleanup', 10000);
      await plumbing.deadline(Promise.all([coldConnection?.close(), connection?.close()]), 'mongo_cleanup', 10000);
    } catch (error) { receipt.cleanupError = plumbing.safeError(error); receipt.status = 'failed'; process.exitCode = 1; }
    receipt.hashes = fingerprints(); receipt.finishedAt = new Date().toISOString();
    fs.writeFileSync(output, `${JSON.stringify(receipt, null, 2)}\n`, { flag: 'wx' });
    console.log(JSON.stringify({ receipt: path.relative(root, output).replace(/\\/g, '/'), status: receipt.status,
      checks: receipt.checks.length, error: receipt.error }));
  }
}
module.exports = { startNativeIamScopeOwner, fingerprints };
if (require.main === module) main().catch(error => { console.error(JSON.stringify(plumbing.safeError(error))); process.exitCode = 1; });
