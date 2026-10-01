import { encode } from 'next-auth/jwt';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { getLocalE2EUser, LOCAL_E2E_MAX_AGE_SECONDS } from '@/lib/auth/local-e2e-auth';

export const TEST_BASE_URL = process.env.E2E_WEB_BASE_URL || 'http://127.0.0.1:3100';
const TEST_AUTH_SECRET = process.env.NEXTAUTH_SECRET ?? 'playwright-smoke-secret-2026';

export async function createLocalSession(role: 'admin' | 'operator' | 'viewer') {
  const user = getLocalE2EUser(role);

  if (!user) {
    throw new Error(`Missing local E2E user for role: ${role}`);
  }

  const target = new URL(TEST_BASE_URL);
  const accessTokenExpires = Date.now() + LOCAL_E2E_MAX_AGE_SECONDS * 1000;
  const sessionToken = await encode({
    secret: TEST_AUTH_SECRET,
    maxAge: LOCAL_E2E_MAX_AGE_SECONDS,
    token: {
      sub: user.id,
      name: user.name,
      email: user.email,
      preferredUsername: user.preferredUsername,
      tenant: user.tenant,
      roles: user.roles,
      accessToken: `local-e2e-access-token-${role}`,
      idToken: `local-e2e-id-token-${role}`,
      accessTokenExpires,
      authMode: 'local-e2e',
    },
  });

  return { user, target, sessionToken };
}

export async function seedLocalSession(
  context: BrowserContext,
  role: 'admin' | 'operator' | 'viewer',
) {
  const { user, target, sessionToken } = await createLocalSession(role);
  const sessionCookie =
    target.protocol === 'https:'
      ? {
          name: '__Host-next-auth.session-token',
          value: sessionToken,
          url: `${target.origin}/`,
          httpOnly: true,
          sameSite: 'Lax' as const,
          secure: true,
        }
      : {
          name: 'next-auth.session-token',
          value: sessionToken,
          domain: target.hostname,
          path: '/',
          httpOnly: true,
          sameSite: 'Lax' as const,
          secure: false,
        };

  await context.addCookies([
    {
      name: 'vv_tenant',
      value: user.tenant,
      domain: target.hostname,
      path: '/',
      httpOnly: false,
      sameSite: 'Lax',
      secure: target.protocol === 'https:',
    },
    sessionCookie,
  ]);

  return { user, target, sessionToken };
}

export async function signInAs(page: Page, role: 'admin' | 'operator' | 'viewer') {
  await seedLocalSession(page.context(), role);
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page).not.toHaveURL(/\/login/);
  await expect(page.getByLabel('Open profile menu')).toBeVisible();
}
