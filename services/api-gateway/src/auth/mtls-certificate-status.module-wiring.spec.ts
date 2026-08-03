import 'reflect-metadata';

// The certificate status cache is a plain Map held on one provider instance.
// That is only "one cache per pod" if exactly one Nest module declares the
// provider. It was declared twice -- app.module.ts AND api-domain.module.ts,
// with app.module.ts importing ApiDomainModule -- and Nest gives a module that
// re-declares an imported provider its OWN instance. Two Maps in one process
// is not merely a halved hit rate: the `cache.delete(key)` that a rejection
// performs only empties the Map of whichever instance saw the rejection, so a
// subject refused on the OidcGuard path stayed admitted on the DeviceMtlsGuard
// path until that second Map's own TTL lapsed.
//
// The first test below proves the Nest behaviour that makes the duplicate real.
// The second pins the fix.
describe('MtlsCertificateStatusService module wiring', () => {
  const ENV_KEYS = ['API_GATEWAY_ROUTE_GROUPS', 'WS_TICKET_SECRET'];
  const savedEnv = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      savedEnv.set(key, process.env[key]);
    }
    process.env.API_GATEWAY_ROUTE_GROUPS = 'core';
    process.env.WS_TICKET_SECRET = 'test-secret-with-enough-length';
    jest.resetModules();
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      const value = savedEnv.get(key);
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    jest.resetModules();
  });

  it('gives a module that re-declares an imported provider its own instance', async () => {
    const { Module } = await import('@nestjs/common');
    const { Test } = await import('@nestjs/testing');
    const { MtlsCertificateStatusService } = await import(
      './mtls-certificate-status.service'
    );

    // Stands in for OidcGuard: something declared in the OUTER module that
    // takes the certificate cache. Wired by factory rather than by constructor
    // so the test does not depend on emitted parameter metadata.
    const CONSUMER = 'CERT_STATUS_CONSUMER';
    const consumer = {
      provide: CONSUMER,
      useFactory: (status: unknown) => status,
      inject: [MtlsCertificateStatusService],
    };

    class Inner {}
    class DuplicatingOuter {}
    class DelegatingOuter {}

    Module({
      providers: [MtlsCertificateStatusService],
      exports: [MtlsCertificateStatusService],
    })(Inner);
    // The shape app.module.ts used to have.
    Module({
      imports: [Inner],
      providers: [MtlsCertificateStatusService, consumer],
    })(DuplicatingOuter);
    // The shape it has now.
    Module({ imports: [Inner], providers: [consumer] })(DelegatingOuter);

    const duplicated = await Test.createTestingModule({
      imports: [DuplicatingOuter],
    }).compile();
    expect(duplicated.get(CONSUMER)).not.toBe(
      duplicated
        .select(Inner)
        .get(MtlsCertificateStatusService, { strict: true }),
    );
    await duplicated.close();

    const delegating = await Test.createTestingModule({
      imports: [DelegatingOuter],
    }).compile();
    expect(delegating.get(CONSUMER)).toBe(
      delegating
        .select(Inner)
        .get(MtlsCertificateStatusService, { strict: true }),
    );
    await delegating.close();
  });

  it('declares the certificate cache in exactly one module, so one pod holds one cache', async () => {
    const { MtlsCertificateStatusService } = await import(
      './mtls-certificate-status.service'
    );
    const { ApiDomainModule } = await import('../api-domain.module');
    const { AppModule } = await import('../app.module');

    const metadata = (key: string, target: object) =>
      (Reflect.getMetadata(key, target) ?? []) as unknown[];

    expect(metadata('providers', ApiDomainModule)).toContain(
      MtlsCertificateStatusService,
    );
    expect(metadata('exports', ApiDomainModule)).toContain(
      MtlsCertificateStatusService,
    );
    // AppModule resolves that one exported instance through the import instead
    // of minting a second one of its own.
    expect(metadata('imports', AppModule)).toContain(ApiDomainModule);
    expect(metadata('providers', AppModule)).not.toContain(
      MtlsCertificateStatusService,
    );
  });
});
