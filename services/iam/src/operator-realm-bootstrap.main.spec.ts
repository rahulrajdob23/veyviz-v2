import { Module } from '@nestjs/common';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  OPERATOR_BOOTSTRAP_ACTOR_ENV,
  OPERATOR_BOOTSTRAP_ADMIN_EMAIL_ENV,
  OPERATOR_BOOTSTRAP_MAIN_REASONS,
  runOperatorRealmBootstrap,
} from './operator-realm-bootstrap.main';
import { IamModule as IamModuleForControl } from './iam.module';
import {
  OPERATOR_BOOTSTRAP_SECRET_FILE_ENV,
  OPERATOR_REALM_BOOTSTRAP_REASONS,
  computeBootstrapAuthorization,
} from './domain/operator-realm-bootstrap.service';

const REALM = 'veyviz-operators';
const EMAIL = 'ops@veyviz.com';
const SECRET = 'a'.repeat(48);

/** Writes the secret where the CSI mount would put it, so the test drives the real resolver. */
function mountedSecretPath(value = SECRET): string {
  const file = join(
    mkdtempSync(join(tmpdir(), 'operator-bootstrap-')),
    'IAM_OPERATOR_BOOTSTRAP_SECRET',
  );
  writeFileSync(file, `${value}\n`, 'utf8');
  return file;
}

function fakeService(result: Partial<Awaited<ReturnType<any>>> = {}) {
  const bootstrap = jest.fn().mockResolvedValue({
    success: true,
    realm: REALM,
    results: [{ resource: 'realm', outcome: 'unchanged' }],
    invitationStatus: 'pending',
    ...result,
  });
  return { bootstrap };
}

function baseEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    PLATFORM_OPERATOR_REALM: REALM,
    [OPERATOR_BOOTSTRAP_ADMIN_EMAIL_ENV]: EMAIL,
    [OPERATOR_BOOTSTRAP_SECRET_FILE_ENV]: mountedSecretPath(),
    ...overrides,
  };
}

describe('operator realm bootstrap entrypoint', () => {
  const originalEnv = { ...process.env };
  const originalArgv = [...process.argv];

  afterEach(() => {
    process.env = { ...originalEnv };
    process.argv = [...originalArgv];
    jest.clearAllMocks();
  });

  // REQUIREMENT 3. readKeycloakSecret reads process.env, so the file path is placed there and the
  // assertion is checked against the FILE'S contents — a value this test never puts in `env`.
  it('mints the assertion from the mounted secret file', async () => {
    const env = baseEnv();
    process.env[OPERATOR_BOOTSTRAP_SECRET_FILE_ENV] = env[OPERATOR_BOOTSTRAP_SECRET_FILE_ENV];
    const service = fakeService();

    await runOperatorRealmBootstrap(service, env);

    expect(service.bootstrap).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: REALM,
        adminEmail: EMAIL,
        // Compared against an independently computed HMAC, not against "some non-empty string".
        bootstrapAuthorization: computeBootstrapAuthorization(REALM, EMAIL, SECRET),
      }),
    );
  });

  // REQUIREMENT 3, the half that is actually a security property. A credential on a command line
  // reaches process listings, shell history and any log that echoes argv.
  it('ignores a secret supplied on the command line', async () => {
    const env = baseEnv();
    process.env[OPERATOR_BOOTSTRAP_SECRET_FILE_ENV] = env[OPERATOR_BOOTSTRAP_SECRET_FILE_ENV];
    process.argv = [
      ...originalArgv,
      `--secret=${'b'.repeat(48)}`,
      '--admin-email=attacker@evil.test',
    ];
    const service = fakeService();

    await runOperatorRealmBootstrap(service, env);

    const call = service.bootstrap.mock.calls[0][0];
    // The MOUNTED secret's assertion, and the configured address — argv changed neither.
    expect(call.bootstrapAuthorization).toBe(computeBootstrapAuthorization(REALM, EMAIL, SECRET));
    expect(call.adminEmail).toBe(EMAIL);
  });

  // REQUIREMENT 6. The refusal must come from the SERVICE, so this path and the RPC path fail
  // closed on one rule. Asserted by relaying the service's own reason code, not by this file
  // raising a lookalike.
  it('fails closed when the realm is unset, with the service reason', async () => {
    const service = fakeService({
      success: false,
      realm: '',
      results: [],
      reason: OPERATOR_REALM_BOOTSTRAP_REASONS.realmUnconfigured,
    });
    process.env[OPERATOR_BOOTSTRAP_SECRET_FILE_ENV] = mountedSecretPath();

    const run = await runOperatorRealmBootstrap(
      service,
      baseEnv({ PLATFORM_OPERATOR_REALM: undefined }),
    );

    expect(service.bootstrap).toHaveBeenCalledWith(expect.objectContaining({ tenantId: '' }));
    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.line).reason).toBe('platform_operator_realm_unconfigured');
  });

  // REQUIREMENT 4. Each reason must be distinguishable BY AN OPERATOR READING JOB LOGS. Driven
  // over every code in the closed vocabulary, so a reason added later without being surfaced is
  // caught by this test rather than by an operator staring at a silent failure.
  it('surfaces every refusal code and exits non-zero', async () => {
    for (const reason of Object.values(OPERATOR_REALM_BOOTSTRAP_REASONS)) {
      process.env[OPERATOR_BOOTSTRAP_SECRET_FILE_ENV] = mountedSecretPath();
      const run = await runOperatorRealmBootstrap(
        fakeService({ success: false, realm: REALM, results: [], reason }),
        baseEnv(),
      );
      expect(run.exitCode).toBe(1);
      const parsed = JSON.parse(run.line);
      expect(parsed.ok).toBe(false);
      expect(parsed.reason).toBe(reason);
    }
  });

  // REQUIREMENT 4, the other direction: a missing address must not surface as a stack trace, and
  // must not collide with any service reason.
  it('names a missing administrator address as its own reason, not a service one', async () => {
    const run = await runOperatorRealmBootstrap(
      fakeService(),
      baseEnv({ [OPERATOR_BOOTSTRAP_ADMIN_EMAIL_ENV]: '  ' }),
    );

    expect(run.exitCode).toBe(1);
    expect(JSON.parse(run.line).reason).toBe(
      OPERATOR_BOOTSTRAP_MAIN_REASONS.adminEmailUnconfigured,
    );
    expect(Object.values(OPERATOR_REALM_BOOTSTRAP_REASONS)).not.toContain(
      OPERATOR_BOOTSTRAP_MAIN_REASONS.adminEmailUnconfigured,
    );
  });

  // REQUIREMENT 5, as far as an entrypoint can carry it. Idempotency is the SERVICE's — this
  // asserts the entrypoint neither hides it nor invents work: a settled realm reports every
  // resource `unchanged`, exits 0, and the outcomes reach the log verbatim. Reporting a converge
  // that wrote nothing as `converged` is what makes every re-run look like a repair.
  it('reports a settled realm as unchanged and exits zero', async () => {
    process.env[OPERATOR_BOOTSTRAP_SECRET_FILE_ENV] = mountedSecretPath();
    const service = fakeService({
      results: [
        { resource: 'realm', outcome: 'unchanged' },
        { resource: 'iam-role:admin', outcome: 'unchanged' },
        { resource: 'invitation', outcome: 'unchanged' },
      ],
      invitationStatus: 'accepted',
    });

    const run = await runOperatorRealmBootstrap(service, baseEnv());

    expect(run.exitCode).toBe(0);
    const parsed = JSON.parse(run.line);
    expect(parsed.ok).toBe(true);
    expect(parsed.outcomes).toEqual([
      'realm=unchanged',
      'iam-role:admin=unchanged',
      'invitation=unchanged',
    ]);
  });

  // Driving it twice must send the identical request, or "run it again after they set their
  // password" is not a safe instruction. The assertion is bound to (command, realm, address), so
  // a second run that computed a different one would be refused as `..._invalid`.
  it('sends an identical request on a second run', async () => {
    process.env[OPERATOR_BOOTSTRAP_SECRET_FILE_ENV] = mountedSecretPath();
    const service = fakeService();
    const env = baseEnv();

    await runOperatorRealmBootstrap(service, env);
    await runOperatorRealmBootstrap(service, env);

    expect(service.bootstrap.mock.calls[0][0]).toEqual(service.bootstrap.mock.calls[1][0]);
  });

  it('defaults the actor but prefers a configured one', async () => {
    process.env[OPERATOR_BOOTSTRAP_SECRET_FILE_ENV] = mountedSecretPath();
    const service = fakeService();

    await runOperatorRealmBootstrap(service, baseEnv());
    expect(service.bootstrap.mock.calls[0][0].actorId).toBe('operator-realm-bootstrap-job');

    await runOperatorRealmBootstrap(
      service,
      baseEnv({ [OPERATOR_BOOTSTRAP_ACTOR_ENV]: 'rahul@veyviz.com' }),
    );
    expect(service.bootstrap.mock.calls[1][0].actorId).toBe('rahul@veyviz.com');
  });

  // An unprovisioned cell must reach the service's own "no secret" reason rather than being
  // short-circuited here, because that code tells the operator the Terraform apply has not landed.
  it('passes no assertion when the secret is not mounted', async () => {
    const service = fakeService();
    delete process.env[OPERATOR_BOOTSTRAP_SECRET_FILE_ENV];

    await runOperatorRealmBootstrap(
      service,
      baseEnv({ [OPERATOR_BOOTSTRAP_SECRET_FILE_ENV]: undefined }),
    );

    expect(service.bootstrap.mock.calls[0][0].bootstrapAuthorization).toBeUndefined();
  });
});

// BLIND SPOT 9, named by review: every test above drives `runOperatorRealmBootstrap` and none
// drives `main()`, so the entire Nest lifecycle — which module is booted, whether the context is
// closed, whether a refusal reaches the process exit code — was invisible. That is exactly where
// the "boots the whole IAM runtime" defect lived.
describe('main()', () => {
  const OriginalExitCode = process.exitCode;

  afterEach(() => {
    process.exitCode = OriginalExitCode;
    jest.resetModules();
    jest.clearAllMocks();
  });

  // resetModules BEFORE doMock, and the module re-imported after: a top-level import is already
  // cached, so mocking afterwards silently does nothing and the REAL NestFactory runs. That is how
  // the first version of this test booted a live Nest context and tried to reach Mongo.
  async function driveMain(run: { exitCode: 0 | 1; line: string }) {
    jest.resetModules();
    const close = jest.fn().mockResolvedValue(undefined);
    const bootstrap = jest.fn().mockResolvedValue({
      success: run.exitCode === 0,
      realm: 'veyviz-operators',
      results: [],
      ...(run.exitCode === 0 ? {} : { reason: 'x' }),
    });
    const createApplicationContext = jest.fn().mockResolvedValue({
      get: jest.fn().mockReturnValue({ bootstrap }),
      close,
    });
    jest.doMock('@nestjs/core', () => ({ NestFactory: { createApplicationContext } }));
    const module = await import('./operator-realm-bootstrap.main');
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    process.env.PLATFORM_OPERATOR_REALM = 'veyviz-operators';
    process.env[OPERATOR_BOOTSTRAP_ADMIN_EMAIL_ENV] = 'ops@veyviz.com';
    process.env[OPERATOR_BOOTSTRAP_SECRET_FILE_ENV] = mountedSecretPath();
    await module.main();
    return { createApplicationContext, close, log, module };
  }

  it('boots the minimal module, never IamModule', async () => {
    const { createApplicationContext, module } = await driveMain({ exitCode: 0, line: '{}' });
    const { OperatorRealmBootstrapModule } = await import('./operator-realm-bootstrap.module');
    const { IamModule } = await import('./iam.module');

    expect(createApplicationContext).toHaveBeenCalledWith(
      OperatorRealmBootstrapModule,
      expect.anything(),
    );
    // Asserted BOTH ways. "is the minimal module" alone would still pass if someone made
    // IamModule and the minimal module the same object; naming the thing that must NOT be booted
    // is what keeps the assertion about the defect.
    expect(createApplicationContext).not.toHaveBeenCalledWith(IamModule, expect.anything());
    expect(module.OPERATOR_BOOTSTRAP_MODULE).not.toBe(IamModule);
  });

  it('closes the context and sets a non-zero exit code on refusal', async () => {
    const { close, log } = await driveMain({ exitCode: 1, line: '{"ok":false}' });
    expect(close).toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"ok":false'));
    expect(process.exitCode).toBe(1);
  });

  it('leaves the exit code alone on success', async () => {
    process.exitCode = undefined;
    const { close, log } = await driveMain({ exitCode: 0, line: '{"ok":true}' });
    expect(close).toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"ok":true'));
    expect(process.exitCode).toBeUndefined();
  });
});

// The module composition itself, asserted on Nest's own metadata rather than by instantiating it —
// instantiating needs a live Mongo connection, and a test that cannot run is not a gate.
describe('OperatorRealmBootstrapModule composition', () => {
  // THE EFFECTIVE GRAPH, not the direct provider list. Reading only `providers` metadata was the
  // eighth blind spot and my disclosure of it was too narrow: adding `IamModule` to the `imports`
  // array restarts the 250 ms dispatcher, the Redis service, the reconciler and both controllers,
  // and a direct-providers assertion stays green through all of it. The mocked NestFactory cannot
  // see it either, so nothing anywhere would have caught it.
  //
  // Walked rather than instantiated: compiling the real graph needs a live Mongo, and a gate that
  // cannot run is not a gate. `imports` holds either a module class or a DynamicModule object
  // (`ConfigModule.forRoot()`, `MongooseModule.forFeature()`), so both shapes are handled — a walk
  // that understood only classes would silently skip exactly the dynamic ones.
  function walkModule(entry: unknown, seen = new Set<unknown>()): string[] {
    if (!entry || seen.has(entry)) return [];
    seen.add(entry);
    const dynamic = entry as { module?: unknown; providers?: unknown[]; imports?: unknown[] };
    const target = (dynamic.module ?? entry) as object;
    if (dynamic.module && !seen.has(target)) seen.add(target);

    const providers = [
      ...(Reflect.getMetadata('providers', target) ?? []),
      ...(dynamic.providers ?? []),
    ];
    const controllers = Reflect.getMetadata('controllers', target) ?? [];
    const names = ([...providers, ...controllers] as unknown[])
      .map((item) => {
        if (typeof item === 'function') return item.name;
        // `{ provide, useFactory }` form: the token carries the identity.
        const token = (item as { provide?: unknown })?.provide;
        if (typeof token === 'function') return token.name;
        return typeof token === 'string' ? token : undefined;
      })
      .filter(Boolean) as string[];

    const imports = [...(Reflect.getMetadata('imports', target) ?? []), ...(dynamic.imports ?? [])];
    return [...names, ...imports.flatMap((child) => walkModule(child, seen))];
  }

  it('reaches the bootstrap service and nothing that runs continuously, transitively', async () => {
    const { OperatorRealmBootstrapModule } = await import('./operator-realm-bootstrap.module');
    const reachable = walkModule(OperatorRealmBootstrapModule);

    expect(reachable).toContain('OperatorRealmBootstrapService');

    // Named individually with the reason each is excluded. Re-adding any of them — directly OR by
    // importing a module that provides them — reddens here.
    for (const forbidden of [
      'LiveReaderSecurityOutboxDispatcher', // polls every 250ms and CLAIMS security-outbox rows
      'SessionRevocationsService', // opens a Redis connection this command never uses
      'TenantInvitationReconciler', // a second writer against the rows being converged
      'IamController', // this context answers no RPC
      'IamHealthController',
    ]) {
      expect(reachable).not.toContain(forbidden);
    }

    // The STORE stays: it is the C8 transaction-path guard IamService awaits, and Nest requires it
    // because IamService's `securityOutbox?` parameter carries no `@Optional()`.
    expect(reachable).toContain('LiveReaderSecurityOutboxService');
  });

  // THE CONTROL, REBUILT, BECAUSE THE FIRST ONE HAD THE DEFECT IT EXISTED TO CATCH. It walked
  // IamModule and expected names that are all DIRECT IamModule providers and controllers — so
  // deleting the recursion left it green, along with every assertion that depends on the walk
  // being transitive. A control that shares the failure it guards against is worse than no
  // control: it buys confidence.
  //
  // These sentinels are reachable ONLY through `imports`, so the walk must actually descend to
  // find them. Two shapes, because the walk handles two and each can break alone:
  //   - a module CLASS in `imports` (what `IamModule` would be)
  //   - a DYNAMIC module object in `imports`, whose providers live on the object rather than in
  //     `Reflect` metadata (what `ConfigModule.forRoot()` and `MongooseModule.forFeature()` are)
  class SentinelViaClassImport {}
  class SentinelViaDynamicImport {}
  class SentinelHost {}

  @Module({ providers: [SentinelViaClassImport] })
  class DeepClassModule {}

  @Module({
    imports: [DeepClassModule, { module: SentinelHost, providers: [SentinelViaDynamicImport] }],
  })
  class WrapperModule {}

  it('descends into a module class reached through imports', () => {
    // Fails if `imports.flatMap` is removed. Nothing about this sentinel is a direct provider of
    // WrapperModule, so only a recursive walk can reach it.
    expect(walkModule(WrapperModule)).toContain('SentinelViaClassImport');
  });

  it('descends into a DynamicModule reached through imports', () => {
    // Fails if `imports.flatMap` is removed OR if `dynamic.providers` is dropped — a walk that
    // reads only Reflect metadata sees nothing here, because a DynamicModule carries its
    // providers on the object. That is most of what the real imports array contains.
    expect(walkModule(WrapperModule)).toContain('SentinelViaDynamicImport');
  });

  it('still surfaces the providers of IamModule, which the real assertion contrasts with', () => {
    const reachable = walkModule(IamModuleForControl);
    for (const expected of [
      'LiveReaderSecurityOutboxDispatcher',
      'SessionRevocationsService',
      'TenantInvitationReconciler',
      'IamController',
    ]) {
      expect(reachable).toContain(expected);
    }
  });

  it('is strictly smaller than IamModule, which is the point of it existing', async () => {
    const { OperatorRealmBootstrapModule } = await import('./operator-realm-bootstrap.module');
    const { IamModule } = await import('./iam.module');
    const mine = new Set(walkModule(OperatorRealmBootstrapModule));
    const full = new Set(walkModule(IamModule));

    expect(mine.size).toBeGreaterThan(0);
    expect(mine.size).toBeLessThan(full.size);
    // Every provider here must be one IamModule also reaches: a subset, not a fork. A provider
    // unique to this module would be a second wiring of IAM that nothing else tests.
    for (const name of mine) expect([...full]).toContain(name);
  });
});
