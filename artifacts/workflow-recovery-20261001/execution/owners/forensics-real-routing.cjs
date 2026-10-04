// Actual Nest TCP dependency facade, IAM/Topology/Watchlist/Recordings handlers and Mongo reads.
// Isolated synthetic Mongo fixtures are retained. Storage signing is a labelled test adapter.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
require('reflect-metadata');
const mongoose = require('mongoose');
const { NestFactory } = require('@nestjs/core');
const { Module } = require('@nestjs/common');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout } = require('rxjs');
process.env.NODE_ENV = 'test';
process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
process.env.INTERNAL_SERVICE_TOKEN = 'synthetic-platform-token';
process.env.IAM_INTERNAL_SERVICE_TOKEN = 'synthetic-iam-token';
process.env.FORENSICS_DEPENDENCY_JWT_SECRET = 'synthetic-forensics-dependency-secret';
process.env.VV_TENANT_MENU_CONFIG_JSON = JSON.stringify({ default: { forensicsFeatures: { search: true } } });
const load = (service, file) => require(path.join(process.cwd(), 'services', service, 'dist', file));
const { IamController } = load('iam', 'iam.controller');
const { IamService } = load('iam', 'domain/iam.service');
const { TopologyCameraReferencesClient } = load('iam', 'clients/topology-camera-references.client');
const { AuthorizationSnapshotSigner } = load('iam', 'domain/authorization-snapshot-signer');
const { TopologyDomainController } = load('topology', 'domains/topology/topology.controller');
const { TopologyDomainService } = load('topology', 'domains/topology/topology.service');
const { IamAuthorizationClient } = load('topology', 'services/iam-authorization.client');
const { CamerasService } = load('topology', 'services/cameras.service');
const { SitesService } = load('topology', 'services/sites.service');
const { WatchlistDomainController } = load('watchlist', 'domains/watchlist/watchlist.controller');
const { WatchlistDomainService } = load('watchlist', 'domains/watchlist/watchlist.service');
const { WatchlistService } = load('watchlist', 'services/watchlist.service');
const { WatchlistStore } = load('watchlist', 'services/watchlist.store');
const { RecordingsDomainController } = load('recordings', 'domains/recordings/recordings.controller');
const { RecordingsDomainService } = load('recordings', 'domains/recordings/recordings.service');
const { RecordingsService } = load('recordings', 'services/recordings.service');
const { ForensicsDependencyFacadeController } = load('forensics', 'dependencies/dependency-facade.controller');
const { ForensicsDependencyFacadeService } = load('forensics', 'dependencies/dependency-facade.service');
const { ForensicsDependencyClient } = load('forensics', 'dependencies/forensics-dependency.client');
const { ForensicsOwnerFacade } = load('forensics', 'domains/forensics/forensics-owner.facade');
const { HttpRpcExceptionFilter } = load('forensics', 'http-rpc-exception.filter');

async function main() {
  const dbName = `workflow_forensics_routing_${randomUUID().replaceAll('-', '')}`;
  const conn = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 3000 }).asPromise();
  const model = name => conn.model(name, new mongoose.Schema({ id: String }, { strict: false, versionKey: false, id: false }), name);
  const models = Object.fromEntries(['cameras', 'sites', 'iam_permissions', 'iam_roles', 'iam_role_permissions', 'iam_principal_bindings', 'iam_destroyed_principals', 'watchlist_people', 'watchlist_matches', 'recordings'].map(name => [name, model(name)]));
  const apps = [], clients = [], checks = [];
  const bases = 53000 + Math.floor(Math.random() * 8000);
  const host = '127.0.0.1';
  const route = (name, index) => { process.env[`${name}_SERVICE_HOST`] = host; process.env[`${name}_SERVICE_PORT`] = String(bases + index); };
  route('TOPOLOGY', 0); route('IAM', 1); route('WATCHLIST', 2); route('RECORDINGS', 3);
  process.env.FORENSICS_DEPENDENCY_FACADE_HOST = host;
  process.env.FORENSICS_DEPENDENCY_FACADE_PORT = String(bases + 4);
  const serve = async (controller, providers, index) => {
    class FixtureModule {}
    Module({ controllers: [controller], providers })(FixtureModule);
    const app = await NestFactory.createMicroservice(FixtureModule, { transport: Transport.TCP, options: { host, port: bases + index }, logger: false });
    app.useGlobalFilters(new HttpRpcExceptionFilter());
    apps.push(app);
    await app.listen();
  };
  try {
    await models.sites.insertMany([{ id: 'site-a', tenantId: 'tenant-a' }, { id: 'site-b', tenantId: 'tenant-b' }]);
    await models.cameras.insertMany([{ id: 'resource-a', cameraId: 'local-a', tenantId: 'tenant-a', siteId: 'site-a', zoneId: 'zone-a', name: 'Synthetic' }, { id: 'resource-hidden', cameraId: 'local-hidden', tenantId: 'tenant-a', siteId: 'site-hidden', name: 'Hidden' }, { id: 'resource-foreign', tenantId: 'tenant-b', siteId: 'site-b', cameraId: 'local-foreign' }]);
    await models.iam_principal_bindings.insertMany([{ id: 'binding-a', tenantId: 'tenant-a', principalType: 'user', principalId: 'user-a', roleId: 'role-a', scope: 'camera', scopeId: 'resource-a' }, { id: 'binding-b', tenantId: 'tenant-b', principalType: 'user', principalId: 'user-a', roleId: 'role-a', scope: 'global' }]);
    await models.iam_role_permissions.insertMany(['forensics.searches.execute', 'forensics.searches.read', 'recording.files.read', 'camera.registry.read'].map(permissionId => ({ tenantId: 'tenant-a', roleId: 'role-a', permissionId })));
    await models.watchlist_people.create({ tenantId: 'tenant-a', personId: 'person-a', person: { id: 'person-a', name: 'Synthetic person', createdAt: new Date().toISOString(), attachments: [{ id: 'face-a', url: 'https://fixture.example.test/face.jpg' }] } });
    await models.recordings.insertMany([{ id: 'recording-a', tenantId: 'tenant-a', cameraId: 'resource-a', zoneId: 'zone-a', siteId: 'site-a', tStart: 100, tEnd: 200, storageBucket: 'synthetic-local-only', vaultKey: 'tenants/tenant-a/recordings/clip.mp4' }, { id: 'recording-hidden', tenantId: 'tenant-a', cameraId: 'resource-hidden', tStart: 100, tEnd: 200 }, { id: 'recording-foreign', tenantId: 'tenant-b', cameraId: 'resource-foreign', tStart: 100, tEnd: 200 }]);
    const iamAuth = new IamAuthorizationClient(); clients.push(iamAuth);
    const topologyDomain = new TopologyDomainService(undefined, new CamerasService(models.cameras), new SitesService(models.sites), undefined, undefined, undefined, undefined, iamAuth);
    await serve(TopologyDomainController, [{ provide: TopologyDomainService, useValue: topologyDomain }], 0);
    const references = new TopologyCameraReferencesClient(); clients.push(references);
    const iam = new IamService(models.iam_permissions, models.iam_roles, models.iam_role_permissions, models.iam_principal_bindings, models.iam_destroyed_principals, {});
    await serve(IamController, [{ provide: IamService, useValue: iam }, ...Reflect.getMetadata('design:paramtypes', IamController).slice(1).map((type, index) => ({ provide: type, useValue: index === 1 ? references : index === 4 ? new AuthorizationSnapshotSigner() : {} }))], 1);
    const topologyClient = ClientProxyFactory.create({ transport: Transport.TCP, options: { host, port: bases } }); clients.push(topologyClient);
    const watchlistDomain = new WatchlistDomainService(new WatchlistService(new WatchlistStore(models.watchlist_people, models.watchlist_matches), { isEnabled: () => false }), {}, {}, topologyClient);
    await serve(WatchlistDomainController, [{ provide: WatchlistDomainService, useValue: watchlistDomain }], 2);
    const storageAdapter = { isEnabled: () => true, resolveObjectKey: async (_bucket, key) => key, signObject: async () => ({ url: 'https://fixture.example.test/clip.mp4', exp: Date.now() + 100000 }) };
    const recordingsDomain = new RecordingsDomainService(new RecordingsService(models.recordings, {}, storageAdapter), topologyClient);
    await serve(RecordingsDomainController, [{ provide: RecordingsDomainService, useValue: recordingsDomain }], 3);
    const facade = new ForensicsDependencyFacadeService(); clients.push(facade);
    await serve(ForensicsDependencyFacadeController, [{ provide: ForensicsDependencyFacadeService, useValue: facade }], 4);
    const dependency = new ForensicsDependencyClient(); clients.push(dependency);
    const owner = new ForensicsOwnerFacade(dependency);
    const input = { principal: { sub: 'user-a', principalType: 'user', principalIds: ['user-a'] }, request: { personIds: ['person-a'], source: { type: 'recording', recordingId: 'recording-a', cameraId: 'resource-a', zoneId: 'zone-a', siteId: 'site-a' } } };
    const routeFor = facade.clientFor.bind(facade);
    facade.clientFor = command => command === 'iam.allowed_cameras.resolve' ? facade.topology : routeFor(command);
    let oldFailure;
    try { await owner.hydrateStart('tenant-a', input); } catch (error) { oldFailure = String(error?.message ?? error); }
    assert.match(oldFailure, /internal server error/i);
    let topologyFailure;
    try { await firstValueFrom(topologyClient.send({ cmd: 'iam.allowed_cameras.resolve' }, { tenantId: 'tenant-a' }).pipe(timeout(3000))); }
    catch (error) { topologyFailure = String(error?.message ?? error); }
    assert.match(topologyFailure, /no matching message handler/i);
    checks.push('Reproduced old Topology dispatch: actual missing handler over two Nest TCP hops');
    facade.clientFor = routeFor;
    const prepared = await owner.hydrateStart('tenant-a', input);
    assert.equal(prepared.source.cameraId, 'resource-a'); assert.equal(prepared.source.siteId, 'site-a');
    assert.equal(prepared.people[0].personId, 'person-a'); assert.equal(prepared.people[0].faceReferences[0].attachmentId, 'face-a');
    checks.push('Actual Forensics owner hydrateStart reaches IAM authorization, Watchlist face, Recordings metadata/signing adapter and scoped Topology registry');
    const allowed = await dependency.send('iam.allowed_cameras.resolve', { tenantId: 'tenant-a', internalToken: 'forged', body: { principalType: 'user', principalIds: ['user-a'], permissionId: 'forensics.searches.execute' } });
    assert.deepEqual(allowed.data, ['resource-a', 'local-a']);
    checks.push('IAM actual domain uses Mongo camera binding and real Topology references; unrelated and foreign cameras excluded');
    for (const recordingId of ['recording-hidden', 'recording-foreign']) await assert.rejects(owner.hydrateStart('tenant-a', { ...input, request: { ...input.request, source: { type: 'recording', recordingId } } }));
    await assert.rejects(owner.hydrateStart('tenant-b', input));
    checks.push('Unpermitted recording and cross-tenant source refusals through actual owners');
    const iamClient = ClientProxyFactory.create({ transport: Transport.TCP, options: { host, port: bases + 1 } }); clients.push(iamClient);
    const rpc = (command, token) => firstValueFrom(iamClient.send({ cmd: command }, { tenantId: 'tenant-a', internalToken: token, body: { principalType: 'user', principalIds: ['user-a'], permissionId: 'forensics.searches.execute' } }).pipe(timeout(3000)));
    await assert.rejects(rpc('iam.allowed_cameras.resolve', process.env.INTERNAL_SERVICE_TOKEN), error => error.statusCode === 403);
    process.env.IAM_INTERNAL_SERVICE_TOKEN = 'expected-iam-token-changed';
    await assert.rejects(rpc('iam.allowed_cameras.resolve', 'synthetic-iam-token'), error => error.statusCode === 403);
    delete process.env.IAM_INTERNAL_SERVICE_TOKEN;
    await assert.rejects(dependency.send('iam.allowed_cameras.resolve', { tenantId: 'tenant-a', body: {} }));
    checks.push('Wrong platform/IAM token rejected by actual IAM handler; absent IAM credential refuses facade forwarding');
    const receipt = { status: 'passed', dbName, fixtureAuthority: 'dedicated UUID local Mongo test records retained', checks, reproduction: { topologyFailure, ownerFailure: oldFailure }, limitations: ['Loopback TCP without TLS for this multi-owner test; TLS helper refusal checks separate', 'Storage signing adapter substituted; no actual media availability or decoded Face Search completion claim', 'Forensics persistence/AI dispatch is outside this routing-prerequisite test'], capturedAt: new Date().toISOString() };
    fs.writeFileSync(path.join(__dirname, 'forensics-real-routing.json'), JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify(receipt, null, 2));
  } finally {
    for (const client of clients.reverse()) { await (client.onModuleDestroy?.() ?? client.close?.()); }
    for (const app of apps.reverse()) await app.close();
    await conn.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
