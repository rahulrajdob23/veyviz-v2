'use strict';
// Component check: native source09 IamService/module/main, controlled persistence and owner edges.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const crypto = require('node:crypto'), vm = require('node:vm');
const { createRequire } = require('node:module'), { execFileSync, spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../../../..'), base = '09efa595d80101aa2a90ea3be3b3f02696d3689c';
const nativeRequire = createRequire(path.join(root, 'services/iam/package.json'));
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const moduleFile = 'services/iam/src/operator-realm-bootstrap.module.ts';
const mainFile = 'services/iam/src/tenant-client-reconcile.main.ts';
const source = file => execFileSync('git', ['show', base + ':' + file], { cwd: root });

async function child(variant) {
  nativeRequire('reflect-metadata');
  const ts = nativeRequire('typescript'), common = nativeRequire('@nestjs/common');
  const nest = nativeRequire('@nestjs/core'), mongoose = nativeRequire('@nestjs/mongoose');
  const microservices = nativeRequire('@nestjs/microservices');
  common.Logger.overrideLogger(false);
  const effects = { ensureClients: 0, transactionGuards: 0, bindingReads: 0, topologyRequests: 0,
    timers: 0, closedContexts: 0, missingTopologyRefused: false, contextConstructed: false };
  const cache = new Map(), dependencyPins = {};
  class EmptyModule {}
  common.Module({})(EmptyModule);
  class PolicyAuditClient {}
  class KeycloakAdminService {}
  class TenantInvitationService {}
  class OperatorRealmBootstrapService {}
  class KeycloakProvisionerService {
    async ensureClients(input) {
      effects.ensureClients++;
      assert.deepEqual(input, { tenantId: 'component-tenant', nativeCredentialLoginEnabled: false });
      if (variant === 'owner-refusal') return { success: false, secret: 'PRIVATE_CONTROL_NOT_FOR_LOGS' };
      return { success: true, secret: 'PRIVATE_CONTROL_NOT_FOR_LOGS' };
    }
  }
  class LiveReaderSecurityOutboxService {
    verifyTransactionPathOnce() {
      this.proof ??= Promise.resolve().then(() => { effects.transactionGuards++; });
      return this.proof;
    }
    onModuleInit() { return this.verifyTransactionPathOnce(); }
  }
  const controlled = {
    'clients/policy-audit.client.ts': { PolicyAuditClient },
    'clients/keycloak-admin.service.ts': { KeycloakAdminService },
    'domain/tenant-invitation.service.ts': { TenantInvitationService },
    'domain/operator-realm-bootstrap.service.ts': { OperatorRealmBootstrapService },
    'domain/keycloak-provisioner.service.ts': { KeycloakProvisionerService },
    'domain/live-reader-security-outbox.service.ts': { LiveReaderSecurityOutboxService },
    'config/mongo.module.ts': { MongoModule: EmptyModule },
  };
  const fakeModel = {
    find() {
      assert.equal(effects.transactionGuards, 1, 'native_IamService_must_await_transaction_guard');
      effects.bindingReads++;
      return { lean: () => ({ exec: async () => [] }) };
    },
    collection: { indexes: async () => [], createIndex: async () => 'component-index' },
  };
  const fakeMongoose = { ...mongoose, MongooseModule: {
    forFeature(models) {
      class ControlledModelsModule {}
      const providers = models.map(({ name }) => ({ provide: mongoose.getModelToken(name), useValue: fakeModel }));
      common.Module({ providers, exports: providers.map(row => row.provide) })(ControlledModelsModule);
      return ControlledModelsModule;
    },
  } };
  microservices.ClientProxyFactory.create = () => {
    effects.topologyRequests++;
    throw new Error('unexpected_component_topology_connection');
  };
  const createContext = nest.NestFactory.createApplicationContext.bind(nest.NestFactory);
  const factory = { async createApplicationContext(entry, options) {
    assert.equal(options.abortOnError, false, 'bootstrap_errors_must_reject_into_safe_handler');
    assert.equal(options.logger, false);
    try {
      const app = await createContext(entry, options);
      effects.contextConstructed = true;
      assert.equal(app.get(load('services/iam/src/domain/iam.service.ts').IamService).constructor.name, 'IamService');
      const close = app.close.bind(app);
      app.close = async () => { await close(); effects.closedContexts++; };
      return app;
    } catch (error) {
      effects.missingTopologyRefused = String(error.message).includes('TopologyCameraReferencesClient');
      throw error;
    }
  } };
  function load(file, cli = false) {
    if (cache.has(file)) return cache.get(file).exports;
    const short = file.replace('services/iam/src/', '');
    if (controlled[short]) return controlled[short];
    let bytes = file === mainFile ? fs.readFileSync(path.join(__dirname, 'patched', file)) :
      file === moduleFile ? fs.readFileSync(path.join(__dirname, variant === 'original-graph' ? 'original' : 'patched', file)) : source(file);
    dependencyPins[file] = sha(bytes);
    const compiled = ts.transpileModule(bytes.toString(), { fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021,
        experimentalDecorators: true, emitDecoratorMetadata: true } });
    const local = { exports: {} }; cache.set(file, local);
    const request = spec => {
      if (spec === '@nestjs/core') return { ...nest, NestFactory: factory };
      if (spec === '@nestjs/config') return { ConfigModule: { forRoot: () => EmptyModule } };
      if (spec === '@nestjs/mongoose') return fakeMongoose;
      if (spec.startsWith('.')) return load(path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)) + '.ts');
      return nativeRequire(spec);
    };
    request.main = cli ? local : module;
    const wrapper = vm.runInThisContext('(function(exports,require,module,__filename,__dirname){' + compiled.outputText + '\n})', { filename: file });
    wrapper(local.exports, request, local, file, path.posix.dirname(file));
    return local.exports;
  }
  const entry = load(moduleFile).OperatorRealmBootstrapModule;
  const providers = Reflect.getMetadata('providers', entry);
  assert(providers.includes(LiveReaderSecurityOutboxService));
  assert(providers.every(value => !/Dispatcher|Revocations|Reconciler/.test(value.name)));
  assert.equal((Reflect.getMetadata('controllers', entry) ?? []).length, 0);
  if (variant === 'missing-provider') {
    Reflect.defineMetadata('providers', providers.filter(value => value.name !== 'TopologyCameraReferencesClient'), entry);
  }
  process.env.IAM_CLIENT_RECONCILE_TENANTS = '["component-tenant"]';
  process.env.IAM_CLIENT_RECONCILE_ACTOR_ID = 'component-operator';
  delete process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED;
  delete process.env.MOBILE_NATIVE_CREDENTIAL_LOGIN_ALLOWED_TENANTS;
  global.setInterval = global.setTimeout = () => { effects.timers++; throw new Error('unexpected_component_timer'); };
  process.once('beforeExit', () => console.log(JSON.stringify({ variant, effects, dependencyPins,
    exitCode: process.exitCode ?? 0, rssMiB: Math.ceil(process.memoryUsage().rss / 1048576) })));
  load(mainFile, true); // Execute the real patched CLI guard and fixed secret-safe failure handler.
}

function parent() {
  for (const file of [moduleFile, mainFile]) assert.deepEqual(fs.readFileSync(path.join(__dirname, 'original', file)), source(file));
  const originalModule = fs.readFileSync(path.join(__dirname, 'original', moduleFile), 'utf8');
  const patchedModule = fs.readFileSync(path.join(__dirname, 'patched', moduleFile), 'utf8');
  assert.equal(patchedModule, originalModule.replace("import { PolicyAuditClient }", "import { TopologyCameraReferencesClient } from './clients/topology-camera-references.client';\nimport { PolicyAuditClient }").replace('    PolicyAuditClient,', '    PolicyAuditClient,\n    TopologyCameraReferencesClient,'));
  const originalMain = fs.readFileSync(path.join(__dirname, 'original', mainFile), 'utf8');
  assert.equal(fs.readFileSync(path.join(__dirname, 'patched', mainFile), 'utf8'), originalMain.replace('{ logger: false }', '{ logger: false, abortOnError: false }'));
  const results = [];
  for (const variant of ['original-graph', 'patched-graph', 'missing-provider', 'owner-refusal']) {
    const run = spawnSync(process.execPath, ['--max-old-space-size=256', __filename, '--child', variant], { cwd: root, encoding: 'utf8', timeout: 20000, maxBuffer: 65536, windowsHide: true });
    assert(!run.error && !run.signal, 'component_child_must_exit_within_bound');
    assert(![run.stdout, run.stderr].some(value => /PRIVATE_CONTROL_NOT_FOR_LOGS|secret|stack|UnknownDependenciesException/.test(value)), 'private_failure_details_must_not_be_logged');
    const rows = run.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
    const proof = rows.at(-1), ok = variant === 'patched-graph';
    assert.equal(run.status, ok ? 0 : 1);
    assert.equal(run.stderr.trim(), ok ? '' : 'tenant_client_reconcile failed; inspect owner readiness and configuration');
    assert.equal(proof.effects.topologyRequests, 0); assert.equal(proof.effects.timers, 0);
    const resolved = ok || variant === 'owner-refusal';
    assert.equal(proof.effects.ensureClients, resolved ? 1 : 0);
    assert.equal(proof.effects.contextConstructed, resolved);
    assert.equal(proof.effects.closedContexts, resolved ? 1 : 0);
    assert.equal(proof.effects.missingTopologyRefused, !resolved);
    assert.equal(proof.effects.transactionGuards, resolved ? 1 : 0);
    assert.equal(proof.effects.bindingReads, resolved ? 2 : 0);
    results.push(proof);
  }
  const custody = JSON.parse(fs.readFileSync(path.join(__dirname, 'source-custody.actual.json')));
  const indexPath = execFileSync('git', ['rev-parse', '--git-path', 'index'], { cwd: root, encoding: 'utf8' }).trim();
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), custody.primaryHead);
  assert.equal(sha(fs.readFileSync(path.resolve(root, indexPath))), custody.primaryIndexSha256);
  const receipt = { kind: 'IAM-reconcile-real-Nest-graph-component-check', checkedAtUtc: new Date().toISOString(),
    baseCommit: base, check: 'PASS', componentOnly: true, originalResolutionFailureReproduced: true,
    patchedResolutionPassed: true, missingProviderControlPassed: true, safeRejectedBootstrapHandlerPassed: true,
    ownerRefusalClosesContext: true, sourceDiffOnlyExistingProviderAndAbortOption: true,
    primaryHeadAndIndexPreserved: true, checkSha256: sha(fs.readFileSync(__filename)), results,
    externalEffects: { DB: 0, Keycloak: 0, topology: 0, timers: 0, deployment: 0 },
    controlledBoundaries: ['Mongo/models (empty binding rows)', 'transaction-store edge', 'non-Iam owner providers'],
    limitations: ['Native IamService constructor and initialization execute; transaction storage itself is controlled.', 'Original module failure is executed with patched abortOnError:false to permit bounded safe observation.', 'No actual clone/Keycloak/auth or deployed acceptance proof.'] };
  const out = path.join(__dirname, 'check.actual.json');
  fs.writeFileSync(out, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ check: 'PASS', variants: results.length, externalEffects: receipt.externalEffects,
    peakChildRssMiB: Math.max(...results.map(value => value.rssMiB)), receiptSha256: sha(fs.readFileSync(out)) }));
}
if (process.argv[2] === '--child') child(process.argv[3]).catch(() => { console.error('component_check_initialization_failed'); process.exitCode = 2; });
else parent();
