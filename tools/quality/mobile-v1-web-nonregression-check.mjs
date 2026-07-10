#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function assertIncludes(source, needle, message) {
  if (!source.includes(needle)) throw new Error(message);
}

function assertMatches(source, pattern, message) {
  if (!pattern.test(source)) throw new Error(message);
}

function assertPathMissing(relativePath, message) {
  if (fs.existsSync(path.join(repoRoot, relativePath))) throw new Error(message);
}

export function runMobileV1WebNonRegressionCheck() {
  const baseline = read('docs/mobile-v1/web-regression-baseline.md');
  const releaseGates = read('docs/mobile-v1/release-gates.md');
  const finalAudit = read('docs/mobile-v1/final-integration-audit.md');
  const readiness = read('docs/mobile-release-readiness.md');
  const packageJson = JSON.parse(read('package.json'));
  const middleware = read('apps/web/middleware.ts');
  const middlewareSpec = read('apps/web/middleware.spec.ts');
  const apiDomainModule = read('services/api-gateway/src/api-domain.module.ts');
  const apiDomainSpec = read('services/api-gateway/src/api-domain.module.spec.ts');

  for (const frozenSurface of [
    'Web dashboard routes and dashboard snapshot response shape',
    'Web alert list/detail/media behavior',
    'Web camera registry/list default sorting',
    'Web live stream access and lease behavior',
    'Web recordings list, signed URL, media proxy, and deletion behavior',
    'Web LNPR/LPR visit, policy, purpose, and decision routes',
    'Web operations ledger routes and review/decision behavior',
    'Web auth/session/IAM routes',
  ]) {
    assertIncludes(baseline, frozenSurface, `Web baseline must freeze: ${frozenSurface}.`);
  }

  for (const riskyPath of [
    'apps/web/app/**',
    'apps/web/components/**',
    'apps/web/middleware.ts',
    'services/api-gateway/src/api/dashboard/**',
    'services/api-gateway/src/api/alerts/**',
    'services/api-gateway/src/api/cameras/**',
    'services/api-gateway/src/api/live/**',
    'services/api-gateway/src/api/recordings/**',
    'services/api-gateway/src/api/lpr/**',
  ]) {
    assertIncludes(baseline, riskyPath, `Web baseline must list high-risk surface ${riskyPath}.`);
  }

  for (const command of [
    'pnpm --filter @veyviz/web build',
    'pnpm --filter @veyviz/api-gateway build',
    'pnpm --filter @veyviz/topology build',
    'pnpm run release:docker:verify',
  ]) {
    assertIncludes(baseline, command, `Web baseline must keep focused command ${command}.`);
  }

  assertIncludes(
    middleware,
    "'/mobile-preview'",
    'Web middleware must explicitly publish only the imported mobile preview path.',
  );
  for (const broadPublicPath of ["'/mobile'", "'/mobile-v1'", "'/api/mobile'"]) {
    if (middleware.includes(broadPublicPath)) {
      throw new Error(`Web middleware must not publish broad mobile public path ${broadPublicPath}.`);
    }
  }
  assertMatches(
    middleware,
    /FORBIDDEN_QUERY_KEYS[\s\S]*access_token[\s\S]*authorization[\s\S]*function isPublicPathname/,
    'Token-like query parameter definitions must remain before public-path handling.',
  );
  assertMatches(
    middleware,
    /function shouldLocalizePath[\s\S]*!isPathMatch\(pathname, '\/mobile-preview'\)/,
    'Web middleware must not locale-prefix mobile preview assets.',
  );
  assertMatches(
    middlewareSpec,
    /publishes imported mobile Stitch preview assets without login/,
    'Middleware spec must prove mobile preview assets are public.',
  );
  assertMatches(
    middlewareSpec,
    /still redirects browser routes without a session to login/,
    'Middleware spec must prove normal browser routes remain protected.',
  );
  assertMatches(
    middlewareSpec,
    /lets machine live client routes reach their bearer-auth handlers/,
    'Middleware spec must preserve machine live-client bypass behavior.',
  );
  assertMatches(
    middlewareSpec,
    /lets service-client admin routes reach the BFF without redirecting to login/,
    'Middleware spec must preserve service-client BFF bypass behavior.',
  );

  assertIncludes(
    apiDomainModule,
    "const MOBILE_BUNDLE: RouteBundle",
    'API Gateway must keep mobile route wiring in a distinct bundle.',
  );
  assertIncludes(
    apiDomainModule,
    "| 'mobile'",
    'API Gateway route group type must include mobile.',
  );
  assertMatches(
    apiDomainModule,
    /KNOWN_GROUPS[\s\S]*'mobile'/,
    'API Gateway known route groups must include mobile.',
  );
  assertMatches(
    apiDomainModule,
    /API_GATEWAY_ROUTE_GROUPS is required[\s\S]*KNOWN_GROUPS\.join\(', '\)/,
    'API Gateway route-group help text must be derived from KNOWN_GROUPS so mobile stays documented.',
  );
  assertMatches(
    apiDomainModule,
    /if \(includeMobile\)[\s\S]*selectedControllers\.push\(\.\.\.MOBILE_BUNDLE\.controllers\)/,
    'API Gateway must only add mobile controllers when the mobile route group is selected.',
  );
  assertMatches(
    apiDomainSpec,
    /routes the mobile auth facade through the mobile bundle/,
    'API domain spec must pin mobile bundle routing.',
  );

  assertPathMissing(
    'apps/web/app/web-api/mobile',
    'Mobile backend implementation must not be added under apps/web/app/web-api/mobile.',
  );

  assertIncludes(
    releaseGates,
    'Web non-regression',
    'Release gates must include web non-regression.',
  );
  assertIncludes(
    releaseGates,
    'pending final release run',
    'Release gates must not claim final web regression proof is complete.',
  );
  assertIncludes(
    finalAudit,
    'A final release run must still re-run web build and focused regression checks immediately before canary.',
    'Final audit must keep final web regression verification pending.',
  );
  assertIncludes(
    readiness,
    'check:mobile-v1:web-nonregression',
    'Release readiness must reference the local web non-regression gate.',
  );
  assertIncludes(
    packageJson.scripts?.['check:mobile-v1:web-nonregression'] ?? '',
    'mobile-v1-web-nonregression-check.mjs',
    'Package scripts must expose check:mobile-v1:web-nonregression.',
  );

  return { status: 'passed', checks: 39 };
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  try {
    const result = runMobileV1WebNonRegressionCheck();
    console.log(`mobile-v1-web-nonregression PASSED (${result.checks} checks)`);
  } catch (error) {
    console.error(`mobile-v1-web-nonregression FAILED: ${error.message}`);
    process.exit(1);
  }
}
