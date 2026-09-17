import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { I18nJsonLoader, I18nModule } from 'nestjs-i18n';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { DEFAULT_LOCALE } from '@veyviz/shared/dist/i18n';
import { ApiDomainModule } from './api-domain.module';
import { GatewayHealthModule } from './health/gateway-health.module';
import { OidcGuard } from './auth/oidc.guard';
import { PlatformRealmGuard } from './api/platform/platform-realm.guard';
import { LegalAcceptanceGuard } from './auth/legal-acceptance.guard';
import { RolesGuard } from './auth/roles.guard';
import { PermissionsGuard } from './auth/permissions.guard';
import { SecurityAuditInterceptor } from './common/security-audit.interceptor';
import { ProblemDetailsFilter } from './common/problem.filter';
import { RequestLanguageResolver } from './i18n/request-language.resolver';
import { JwtAssertionVerifierService } from './security/jwt-assertion-verifier.service';

// The first candidate wins whenever the directory merely exists, and in a built
// image `dist/i18n` always exists because the i18n TypeScript compiles into it.
// The language JSON therefore has to be copied in beside it, which is what the
// `assets` entry in nest-cli.json does. Without that entry every error the API
// returns is the raw key (`problem.title.invalidRequestPayload`) instead of a
// sentence, in English and Arabic alike. Do not remove it.
function resolveI18nPath() {
  const candidates = [
    join(__dirname, 'i18n'),
    join(process.cwd(), 'services/api-gateway/src/i18n'),
    join(process.cwd(), 'src/i18n'),
  ];

  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
}

@Module({
  imports: [
    I18nModule.forRoot({
      fallbackLanguage: DEFAULT_LOCALE,
      loader: I18nJsonLoader,
      loaderOptions: {
        path: resolveI18nPath(),
        watch: false,
      },
      resolvers: [RequestLanguageResolver],
    }),
    GatewayHealthModule,
    ApiDomainModule,
  ],
  providers: [
    // MtlsCertificateStatusService is deliberately NOT declared here. It is
    // declared and exported by ApiDomainModule, which this module imports, so
    // the APP_GUARD chain below resolves the same instance the controllers and
    // DeviceMtlsGuard use. Declaring it here as well gave this module its own
    // instance -- two independent certificate caches in one pod, so a subject
    // refused on one request path stayed admitted on the other.
    JwtAssertionVerifierService,
    ProblemDetailsFilter,
    {
      provide: APP_INTERCEPTOR,
      useClass: SecurityAuditInterceptor,
    },
    {
      provide: APP_GUARD,
      useClass: OidcGuard,
    },
    // Order is load-bearing: after OidcGuard because it reads req.user.tenantId, and before
    // PermissionsGuard because holding `platform.tenants.view` must never be enough on its own —
    // see platform-realm.guard.ts for why that string alone is obtainable from a customer realm.
    {
      provide: APP_GUARD,
      useClass: PlatformRealmGuard,
    },
    {
      provide: APP_GUARD,
      useClass: LegalAcceptanceGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionsGuard,
    },
  ],
})
export class AppModule {}
