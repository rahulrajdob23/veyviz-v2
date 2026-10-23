// Read only the already committed local test bindings. No grants or media writes.
require('reflect-metadata');
const fs = require('fs'), path = require('path'), assert = require('assert/strict'), mongoose = require('mongoose');
const root = process.cwd(), load = (owner, file) => require(path.join(root, 'services', owner, 'dist', file + '.js'));
const retained = JSON.parse(fs.readFileSync(path.join(__dirname, 'V07-case-collision-2026-10-03T10-09-36.325Z-faddbdcc-0536-4842-bd2e-81f824e15dfb.json')));
let connection;
const proof = { status: 'running', dbName: retained.dbName, tenantId: retained.tenantA, principalId: retained.lowerPrincipal, noMutations: true };
async function main() {
  assert.match(retained.dbName, /^v07_[a-f0-9]{32}$/);
  process.env.INTERNAL_SERVICE_TOKEN = require('crypto').randomUUID(); process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED = 'false';
  connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName: retained.dbName, autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 }).asPromise();
  const definitions = { camera: ['topology','models/camera.model','CameraSchema'], site: ['topology','models/site.model','SiteSchema'], permission: ['iam','models/iam-permission.model','IamPermissionSchema'], role: ['iam','models/iam-role.model','IamRoleSchema'], rolePermission: ['iam','models/iam-role-permission.model','IamRolePermissionSchema'], binding: ['iam','models/iam-principal-binding.model','IamPrincipalBindingSchema'], destroyed: ['iam','models/iam-destroyed-principal.model','IamDestroyedPrincipalSchema'] };
  const models = Object.fromEntries(Object.entries(definitions).map(([name,[owner,file,key]]) => [name,connection.model('V07root'+name,load(owner,file)[key])]));
  const binding = await models.binding.findOne({ tenantId: retained.tenantA, principalId: retained.lowerPrincipal }).lean();
  assert.equal(binding.scopeId, 'resource-a'); assert.equal(binding.scope, 'camera'); assert.equal(binding.roleId, 'reader');
  const { TopologyDomainService } = load('topology','domains/topology/topology.service');
  const { CamerasService } = load('topology','services/cameras.service'), { SitesService } = load('topology','services/sites.service');
  const topology = new TopologyDomainService(undefined,new CamerasService(models.camera),new SitesService(models.site));
  const refs = await topology.topologyIamCameraReferencesList({ tenantId: retained.tenantA, internalToken: process.env.INTERNAL_SERVICE_TOKEN });
  const { TopologyCameraReferencesClient } = load('iam','clients/topology-camera-references.client');
  const cameras = TopologyCameraReferencesClient.prototype.toPermissionCameras.call({}, refs.data, 'user');
  const { IamService } = load('iam','domain/iam.service');
  const iam = new IamService(models.permission,models.role,models.rolePermission,models.binding,models.destroyed,undefined);
  for (const principal of ['human-A',retained.lowerPrincipal]) {
    const allowed = await iam.resolveAllowedCameraIdsForPermission({ tenantId: retained.tenantA, principalType: 'user', principalIds: [principal], permissionId: 'recording.files.read', cameras });
    assert.ok(allowed instanceof Set, 'Native owner returns Set before Gateway alias expansion'); proof[principal === 'human-A' ? 'upperAllowed' : 'lowerAllowed'] = Array.from(allowed);
  }
  assert.deepEqual(proof.upperAllowed.slice().sort(), ['resource-A'].sort());
  assert.deepEqual(proof.lowerAllowed.slice().sort(), ['resource-a'].sort());
  proof.bindingId = binding.id; proof.status = 'passed-native-retained-authority';
}
main().catch(error => { proof.status = 'failed'; proof.failure = { name: error.name, message: error.message }; process.exitCode = 1; }).finally(async () => { await connection?.close(); fs.writeFileSync(path.join(__dirname, 'V07-root-retained-authority-after-return-contract.json'),JSON.stringify(proof,null,2)); console.log(JSON.stringify(proof)); });
