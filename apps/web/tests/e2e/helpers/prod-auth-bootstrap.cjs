/* eslint-disable @typescript-eslint/no-require-imports */
const { chromium, devices } = require('@playwright/test');
const readline = require('node:readline');

function isInteractiveTerminal() {
  return Boolean(process.stdin.isTTY && process.stderr.isTTY);
}

function resolveCredential(cliValue, envNames) {
  if (typeof cliValue === 'string' && cliValue.trim()) {
    return cliValue.trim();
  }
  for (const envName of envNames) {
    const value = process.env[envName];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return '';
}

function createInterface() {
  return readline.createInterface({
    input: process.stdin,
    output: process.stderr,
    terminal: true,
  });
}

async function promptText(prompt) {
  const rl = createInterface();
  try {
    const answer = await new Promise((resolve) => {
      rl.question(prompt, resolve);
    });
    return String(answer).trim();
  } finally {
    rl.close();
  }
}

async function promptHidden(prompt) {
  process.stderr.write(prompt);
  const wasRaw = process.stdin.isRaw;
  const chunks = [];

  if (typeof process.stdin.setRawMode === 'function') {
    process.stdin.setRawMode(true);
  }
  process.stdin.resume();
  process.stdin.setEncoding('utf8');

  try {
    while (true) {
      const chunk = await new Promise((resolve) => process.stdin.once('data', resolve));
      const text = String(chunk);
      if (text === '\r' || text === '\n') {
        process.stderr.write('\n');
        return chunks.join('').trim();
      }
      if (text === '\u0003') {
        throw new Error('Credential prompt cancelled.');
      }
      if (text === '\u0008' || text === '\u007f') {
        if (chunks.length > 0) {
          chunks.pop();
        }
        continue;
      }
      chunks.push(text);
    }
  } finally {
    if (typeof process.stdin.setRawMode === 'function') {
      process.stdin.setRawMode(Boolean(wasRaw));
    }
    process.stdin.pause();
  }
}

async function resolveCredentials(argv) {
  let username = resolveCredential(argv[2], ['E2E_PROD_ADMIN_USERNAME', 'E2E_PROD_USERNAME']);
  let password = resolveCredential(argv[3], ['E2E_PROD_ADMIN_PASSWORD', 'E2E_PROD_PASSWORD']);

  if (username && password) {
    return { username, password };
  }

  if (!isInteractiveTerminal()) {
    throw new Error(
      'Missing production credentials. Set E2E_PROD_ADMIN_USERNAME and E2E_PROD_ADMIN_PASSWORD, or run this from an interactive terminal so it can prompt before login begins.',
    );
  }

  process.stderr.write(
    'Production Forensics login requires secure credentials for hub.veyviz.com.\n',
  );

  if (!username) {
    username = await promptText('Username: ');
  }
  if (!password) {
    password = await promptHidden('Password: ');
  }

  if (!username || !password) {
    throw new Error('A username and password are both required for production login.');
  }

  return { username, password };
}

async function startKeycloakSignin(context, page, baseURL, tenant) {
  await page.goto('/offline.html', { waitUntil: 'domcontentloaded', timeout: 120_000 });
  const csrfToken = await page.evaluate(async () => {
    const response = await fetch('/api/auth/csrf', { credentials: 'same-origin' });
    const payload = await response.json();
    if (!response.ok || !payload?.csrfToken) {
      throw new Error(`CSRF request failed with status ${response.status}`);
    }
    return payload.csrfToken;
  });

  const actionUrl = new URL('/api/auth/signin/keycloak', baseURL);
  actionUrl.searchParams.set('tenant', tenant);

  await Promise.all([
    page.waitForURL((url) => /keycloak|realms|protocol\/openid-connect/i.test(url.toString()), {
      timeout: 90_000,
    }),
    page.evaluate(
      ({ action, token }) => {
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = action;
        form.style.display = 'none';
        const fields = { csrfToken: token, callbackUrl: '/en' };
        for (const [name, value] of Object.entries(fields)) {
          const input = document.createElement('input');
          input.type = 'hidden';
          input.name = name;
          input.value = value;
          form.appendChild(input);
        }
        document.body.appendChild(form);
        form.submit();
      },
      { action: actionUrl.toString(), token: csrfToken },
    ),
  ]);
}

async function discoverWorkspace(context, baseURL, username) {
  const response = await context.request.post(new URL('/api/auth/discovery', baseURL).toString(), {
    data: { email: username },
    headers: { 'content-type': 'application/json' },
  });
  if (!response.ok()) {
    throw new Error(`Workspace discovery failed with status ${response.status()}.`);
  }

  const payload = await response.json();
  const candidates =
    payload?.status === 'single'
      ? [payload.tenant].filter(Boolean)
      : payload?.status === 'multiple'
        ? (payload.tenants ?? [])
        : [];
  const expectedWorkspace = process.env.E2E_EXPECTED_WORKSPACE_NAME?.trim().toLowerCase();
  const preferredRealm = process.env.E2E_DEFAULT_TENANT?.trim().toLowerCase();

  if (expectedWorkspace) {
    const match = candidates.find(
      (tenant) =>
        tenant.displayName?.trim().toLowerCase() === expectedWorkspace ||
        tenant.realm?.trim().toLowerCase() === expectedWorkspace,
    );
    if (!match) {
      throw new Error('Workspace discovery did not return the expected workspace.');
    }
    return match.realm;
  }

  if (candidates.length === 1) {
    return candidates[0].realm;
  }

  const preferred = candidates.find(
    (tenant) => tenant.realm?.trim().toLowerCase() === preferredRealm,
  );
  if (preferred) {
    return preferred.realm;
  }

  throw new Error('Workspace discovery did not identify one unambiguous workspace.');
}

function hasEffectiveAccess(payload) {
  return Boolean(
    payload?.roles?.length || payload?.permissions?.length || payload?.scopedPermissions?.length,
  );
}

function normalizeCookiesForTransfer(cookies, baseURL) {
  const origin = new URL(baseURL).origin;
  return cookies.map((cookie) => {
    if (!cookie.name.startsWith('__Host-')) {
      return cookie;
    }

    const hostCookie = { ...cookie };
    delete hostCookie.domain;
    delete hostCookie.path;
    return { ...hostCookie, url: origin };
  });
}

async function isSessionReady(page) {
  const session = await page.evaluate(async () => {
    const response = await fetch('/api/auth/session', { credentials: 'include' });
    return response.json();
  });
  if (hasEffectiveAccess(session)) {
    return true;
  }

  const access = await page.evaluate(async () => {
    const response = await fetch('/web-api/iam/me', { credentials: 'include' });
    return response.json();
  });
  return hasEffectiveAccess(access);
}

async function main() {
  const { username, password } = await resolveCredentials(process.argv);

  const baseURL = process.env.E2E_WEB_BASE_URL || 'https://hub.veyviz.com';
  const ignoreHTTPSErrors = process.env.E2E_IGNORE_HTTPS_ERRORS === '1';
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    ...devices['Desktop Chrome'],
    baseURL,
    ignoreHTTPSErrors,
  });

  try {
    const page = await context.newPage();
    const tenant = await discoverWorkspace(context, baseURL, username);
    const base = new URL(baseURL);
    await context.addCookies([
      {
        name: 'vv_tenant',
        value: tenant,
        domain: base.hostname,
        path: '/',
        sameSite: 'Lax',
        secure: base.protocol === 'https:',
        httpOnly: false,
        expires: Math.floor(Date.now() / 1000) + 86_400,
      },
    ]);
    await startKeycloakSignin(context, page, baseURL, tenant);
    await page
      .locator('input[name="username"], input[autocomplete="username"], input[type="email"]')
      .first()
      .fill(username);
    await page
      .locator(
        'input[name="password"], input[autocomplete="current-password"], input[type="password"]',
      )
      .first()
      .fill(password);

    const submit = page.getByRole('button', { name: /sign in|log in/i }).first();
    if (await submit.isVisible().catch(() => false)) {
      await submit.click({ force: true });
    } else {
      await page
        .locator('input[type="submit"], button[type="submit"]')
        .first()
        .click({ force: true });
    }

    await page.waitForURL(
      (url) => !/keycloak|realms|protocol\/openid-connect/i.test(url.toString()),
      { timeout: 90_000 },
    );

    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      if (await isSessionReady(page).catch(() => false)) {
        break;
      }
      await page.waitForTimeout(1_000);
    }

    if (!(await isSessionReady(page).catch(() => false))) {
      throw new Error(`Session bootstrap failed; final URL ${page.url()}`);
    }

    const cookies = normalizeCookiesForTransfer(await context.cookies(), baseURL);
    process.stdout.write(JSON.stringify(cookies));
  } finally {
    await browser.close();
  }
}

module.exports = {
  hasEffectiveAccess,
  isSessionReady,
  normalizeCookiesForTransfer,
};

if (require.main === module) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack || error.message : String(error));
    process.exit(1);
  });
}
