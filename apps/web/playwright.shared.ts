import path from 'node:path';

const baseURL = process.env.E2E_WEB_BASE_URL || 'http://127.0.0.1:3100';
const ignoreHTTPSErrors =
  process.env.E2E_IGNORE_HTTPS_ERRORS === '1' || process.env.E2E_IGNORE_HTTPS_ERRORS === 'true';
const reuseExistingServer =
  process.env.E2E_REUSE_EXISTING_SERVER === '1' || process.env.E2E_REUSE_EXISTING_SERVER === 'true';
const repoRoot = path.resolve(__dirname, '../..');
const defaultWebServerCommand = 'node apps/web/scripts/start-e2e-web.mjs';
const usesLocalWildcardHost = /\.localtest\.me(?::\d+)?(?:\/|$)/i.test(baseURL);
const chromiumLaunchArgs = [
  ...(ignoreHTTPSErrors ? ['--ignore-certificate-errors'] : []),
  ...(usesLocalWildcardHost
    ? ['--host-resolver-rules=MAP *.localtest.me 127.0.0.1,MAP localtest.me 127.0.0.1']
    : []),
];

export { baseURL, chromiumLaunchArgs, ignoreHTTPSErrors, reuseExistingServer };

export function createWebServer(
  defaultSecret: string,
  extraEnv: Record<string, string | undefined> = {},
) {
  if (process.env.E2E_WEB_NO_SERVER) {
    return undefined;
  }

  const e2eAuthMode = extraEnv.E2E_AUTH_MODE ?? process.env.E2E_AUTH_MODE ?? 'local';
  const e2eTenant = extraEnv.E2E_DEFAULT_TENANT ?? process.env.E2E_DEFAULT_TENANT ?? 'master';
  const configuredTenants = (
    extraEnv.KEYCLOAK_ALLOWED_TENANTS ??
    process.env.KEYCLOAK_ALLOWED_TENANTS ??
    ''
  )
    .split(',')
    .map((tenant) => tenant.trim())
    .filter(Boolean);
  if (e2eAuthMode === 'local' && !configuredTenants.includes(e2eTenant)) {
    configuredTenants.push(e2eTenant);
  }

  return {
    command: process.env.E2E_WEB_SERVER_COMMAND?.trim() || defaultWebServerCommand,
    cwd: repoRoot,
    env: {
      ...process.env,
      ...extraEnv,
      NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET ?? defaultSecret,
      NEXTAUTH_URL: process.env.NEXTAUTH_URL ?? baseURL,
      NEXT_PUBLIC_DEFAULT_TENANT: process.env.NEXT_PUBLIC_DEFAULT_TENANT ?? 'master',
      E2E_DEFAULT_TENANT: e2eTenant,
      E2E_AUTH_MODE: e2eAuthMode,
      KEYCLOAK_ALLOWED_TENANTS: configuredTenants.join(','),
    },
    port: 3100,
    reuseExistingServer,
    timeout: 240_000,
  };
}
