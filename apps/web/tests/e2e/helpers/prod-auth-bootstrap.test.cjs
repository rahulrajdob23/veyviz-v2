/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const path = require('node:path');

const helperPath = path.resolve(__dirname, 'prod-auth-bootstrap.cjs');
const { normalizeCookiesForTransfer } = require(helperPath);

function runHelperProbe(probe) {
  const script = `
    const { isSessionReady } = require(${JSON.stringify(helperPath)});
    const probe = ${probe};
    const page = {
      async evaluate(callback) {
        const previousFetch = global.fetch;
        global.fetch = async (url) => ({
          async json() {
            return probe(String(url));
          },
        });
        try {
          return await callback();
        } finally {
          global.fetch = previousFetch;
        }
      },
    };
    isSessionReady(page).then((ready) => {
      process.stdout.write(JSON.stringify({ ready }));
    }).catch((error) => {
      console.error(error.stack || error.message || String(error));
      process.exit(1);
    });
  `;
  return spawnSync(process.execPath, ['-e', script], {
    cwd: path.resolve(__dirname, '../../../../..'),
    encoding: 'utf8',
  });
}

test('production auth bootstrap accepts effective access permissions when session payload is sparse', () => {
  const result = runHelperProbe(`(url) => {
    if (url === '/api/auth/session') return {};
    if (url === '/web-api/iam/me') return { permissions: ['dashboard.snapshots.read'] };
    return {};
  }`);

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { ready: true });
});

test('production auth bootstrap rejects sessions without session or effective access roles', () => {
  const result = runHelperProbe(`() => ({})`);

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { ready: false });
});

test('production auth bootstrap preserves __Host cookie semantics during context transfer', () => {
  const cookies = normalizeCookiesForTransfer(
    [
      {
        name: '__Host-next-auth.session-token',
        value: 'opaque',
        domain: 'hub.veyviz.com',
        path: '/',
        secure: true,
        httpOnly: true,
        sameSite: 'Lax',
      },
      {
        name: 'vv_tenant',
        value: 'kgf-studio',
        domain: 'hub.veyviz.com',
        path: '/',
        secure: true,
      },
    ],
    'https://hub.veyviz.com/en',
  );

  assert.equal(cookies[0].url, 'https://hub.veyviz.com');
  assert.equal('domain' in cookies[0], false);
  assert.equal('path' in cookies[0], false);
  assert.equal(cookies[1].domain, 'hub.veyviz.com');
  assert.equal(cookies[1].path, '/');
});
