import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  DEFAULT_REALM,
  VALUES_FILE,
  buildChildEnv,
  loadValues,
  parseArgs,
  readSecretValue,
  resolveAllowedTenants,
  resolveMatrixTarget,
  resolveOperatorRealm,
  shellInvocation,
} from './run-staging-route-matrix.mjs';

const VALUES = loadValues();
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PROD_MATRIX_SPEC = path.join(REPO_ROOT, 'apps/web/tests/e2e/prod-matrix.spec.ts');

function capture(status, stdout = '', stderr = '') {
  return () => ({ status, stdout, stderr });
}

/** The KEYCLOAK_ALLOWED_TENANTS the staging profile actually renders. */
let renderedAllowedTenantsCache;
function renderedAllowedTenants() {
  if (renderedAllowedTenantsCache) return renderedAllowedTenantsCache;
  const args = [
    'template',
    'veyviz-staging',
    'deploy/helm/veyviz-hub',
    '--namespace',
    'veyviz-staging',
    '-f',
    'deploy/helm/veyviz-hub/values.yaml',
    '-f',
    VALUES_FILE,
  ];
  let result;
  for (const executable of process.platform === 'win32' ? ['helm.exe', 'helm'] : ['helm']) {
    result = childProcess.spawnSync(executable, args, {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (result.error?.code !== 'ENOENT') break;
  }
  assert.equal(
    result?.status,
    0,
    result?.stderr || result?.error?.message || 'helm template failed',
  );
  const rendered = [...result.stdout.matchAll(/^\s*KEYCLOAK_ALLOWED_TENANTS:\s*"([^"]*)"/gmu)].map(
    (match) => match[1],
  );
  // A regex that stopped matching would make every assertion below vacuous.
  assert.ok(rendered.length > 0, 'the chart rendered no KEYCLOAK_ALLOWED_TENANTS at all');
  assert.equal(new Set(rendered).size, 1, `KEYCLOAK_ALLOWED_TENANTS disagrees across the release`);
  renderedAllowedTenantsCache = rendered[0]
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return renderedAllowedTenantsCache;
}

test('defaults to the sparemate realm', () => {
  // Pinned to the literal, not to DEFAULT_REALM: asserting the constant against
  // itself is a test that cannot fail, and changing the default target realm is a
  // decision, not a rename.
  assert.equal(DEFAULT_REALM, 'sparemate');
  assert.deepEqual(parseArgs([]), { realm: 'sparemate' });
  assert.deepEqual(parseArgs(['--realm', 'kgf-studio']), { realm: 'kgf-studio' });
  assert.deepEqual(parseArgs(['--tenant=bhive-workspace']).realm, 'bhive-workspace');
  assert.throws(() => parseArgs(['--realm']), /requires a realm name/u);
  assert.throws(() => parseArgs(['--realm', '--headed']), /requires a realm name/u);
});

test('refuses any argument that would reach the Playwright command line', () => {
  // cmd.exe expands %VAR% at parse time, so a forwarded argument of
  // %E2E_PROD_ADMIN_PASSWORD% put the password into the child's argv. Measured
  // before the fix with a sentinel: passing %REVIEW_SENTINEL% produced
  // `unknown option '--sentinel-leaked-value'` from playwright. No argument may
  // reach that command line, so the parser refuses instead of forwarding.
  for (const leaky of [
    '%E2E_PROD_ADMIN_PASSWORD%',
    '%E2E_PROD_VIEWER_PASSWORD%',
    '& set E2E_PROD_ADMIN_PASSWORD',
    '--grep=viewer',
    '--headed',
    '--debug',
  ]) {
    assert.throws(
      () => parseArgs([leaky]),
      (error) => {
        assert.match(error.message, /Unrecognised argument/u);
        assert.match(error.message, /not forwarded/u);
        return true;
      },
    );
  }
  assert.throws(() => parseArgs(['--realm', 'sparemate', '--headed']), /Unrecognised argument/u);
  assert.ok(!('passthrough' in parseArgs(['--realm', 'sparemate'])));
});

test('resolves the deployed sparemate accounts and its dedicated secrets', () => {
  const target = resolveMatrixTarget(VALUES, 'sparemate');
  assert.equal(target.projectId, 'veyviz-staging');
  assert.equal(target.hubDomain, 'staging.veyviz.com');
  assert.equal(target.adminUsername, 'sparemate-admin@veyviz.com');
  assert.equal(target.viewerUsername, 'sparemate-viewer@veyviz.com');
  assert.equal(
    target.adminPasswordSecret,
    'veyviz-staging-premium-cell-keycloak-bootstrap-sparemate-admin-password',
  );
  assert.equal(
    target.viewerPasswordSecret,
    'veyviz-staging-premium-cell-keycloak-bootstrap-sparemate-viewer-password',
  );
});

test('feeds prod-matrix the chart displayName so its workspace-name check is not dead', () => {
  const target = resolveMatrixTarget(VALUES, 'sparemate');
  assert.equal(target.workspaceName, 'Sparemate');
  const env = buildChildEnv({}, target, { adminPassword: 'a', viewerPassword: 'v' });
  assert.equal(env.E2E_EXPECTED_WORKSPACE_NAME, 'Sparemate');

  // A realm with no declared displayName must reach the child as an EMPTY value,
  // which is what makes expectWorkspaceName() return early. Omitting the key
  // instead let a stale exported value through and asserted it against the
  // wrong tenant.
  const undeclared = { ...target, workspaceName: '' };
  assert.equal(
    buildChildEnv({}, undeclared, { adminPassword: 'a', viewerPassword: 'v' })
      .E2E_EXPECTED_WORKSPACE_NAME,
    '',
  );
});

test('names the other catalog tenants as forbidden, derived from the chart not hardcoded', () => {
  const target = resolveMatrixTarget(VALUES, 'sparemate');
  // "Full Screen Cinemas" is kgf-studio, the realm apps/web falls back to, so it
  // is the name a cross-tenant leak would actually show. "Veyviz Mall" is not
  // any tenant's name and cannot catch one.
  assert.deepEqual(target.forbiddenWorkspaceNames, [
    'Full Screen Cinemas',
    'Bhive Workspace',
    'Pukalakkatt Builders',
  ]);
  assert.ok(!target.forbiddenWorkspaceNames.includes(target.workspaceName));

  const env = buildChildEnv({}, target, { adminPassword: 'a', viewerPassword: 'v' });
  assert.equal(
    env.E2E_FORBIDDEN_WORKSPACE_NAMES,
    'Full Screen Cinemas\nBhive Workspace\nPukalakkatt Builders',
  );

  // Every entry must come from the chart's own tenantCatalog, so a new tenant is
  // covered without anyone remembering to edit a list.
  const catalogNames = VALUES.tenantCatalog.tenants.map((tenant) => tenant.displayName);
  for (const forbidden of target.forbiddenWorkspaceNames) {
    assert.ok(catalogNames.includes(forbidden), `${forbidden} is not a catalog displayName`);
  }

  // Two realms may legitimately carry the same display name, and the forbidden
  // list must never contain the name the run expects to SEE, or the check reds
  // on a correct page.
  const twinned = structuredClone(VALUES);
  twinned.tenantCatalog.tenants.find((tenant) => tenant.realm === 'bhive-workspace').displayName =
    'Sparemate';
  assert.deepEqual(resolveMatrixTarget(twinned, 'sparemate').forbiddenWorkspaceNames, [
    'Full Screen Cinemas',
    'Pukalakkatt Builders',
  ]);

  // And the spec must actually consume it, or the derivation is decoration.
  // Anchored on the call, not on the words: the comment beside it says
  // "exact: true" too, and a looser match found the comment after the code was
  // mutated away.
  const spec = readFileSync(PROD_MATRIX_SPEC, 'utf8');
  // Anchored on the two code shapes, not on the declaration: reading the var and
  // then never looping over it left the whole cross-tenant check green, and
  // splitting on ',' while this tool joins on '\n' collapsed the list into one
  // string that getByText can never match - also green, also unconditionally.
  assert.match(
    spec,
    /E2E_FORBIDDEN_WORKSPACE_NAMES \?\? ''\)\s*\.split\('\\n'\)/u,
    'the spec must split E2E_FORBIDDEN_WORKSPACE_NAMES on the newline this tool joins on',
  );
  assert.match(
    spec,
    /for \(const forbidden of forbiddenWorkspaceNames\)[\s\S]{0,200}getByText\(forbidden\)[\s\S]{0,200}toHaveCount\(0\)/u,
    'the spec must assert every other tenant name is absent, or the derived list is decoration',
  );
  assert.match(
    spec,
    /getByRole\('heading', \{ name: expectedWorkspaceName, exact: true \}\)/u,
    'the workspace heading must be matched exactly, or the realm slug passes as the display name',
  );
});

test('the primary realm falls back to the shared bootstrap secret pair', () => {
  const target = resolveMatrixTarget(VALUES, 'kgf-studio');
  assert.equal(target.adminUsername, 'kgf-studio-admin@veyviz.com');
  assert.equal(target.viewerUsername, 'kgf-studio-user@veyviz.com');
  assert.equal(
    target.adminPasswordSecret,
    'veyviz-staging-premium-cell-keycloak-bootstrap-admin-password',
  );
  assert.equal(
    target.viewerPasswordSecret,
    'veyviz-staging-premium-cell-keycloak-bootstrap-viewer-password',
  );
});

test('the allowlist it enforces equals the KEYCLOAK_ALLOWED_TENANTS the chart renders', () => {
  // The tool used to read runtimePlaceholders.keycloak-allowed-tenants-overlay
  // and claim that mirrored apps/web. It does not: veyviz-hub.allowedTenants in
  // _helpers.tpl builds the list from tenantCatalog.tenants[].realm and only
  // falls back to the overlay when the catalog is empty. Nothing gated the two
  // agreeing, which is how a realm absent from the deployed value was admitted.
  assert.deepEqual(resolveAllowedTenants(VALUES), renderedAllowedTenants());

  // No catalog entry carries an .id today, so the parity assertion above cannot
  // exercise the fallback clause at all. Synthetic values pin it against the chart's
  // `default .id .realm`: .realm wins, .id is the fallback, and a whitespace-only
  // .realm is non-empty to Helm, so it wins and is then dropped by the same
  // .filter(Boolean) apps/web applies - it must not resolve back to .id.
  assert.deepEqual(resolveAllowedTenants({ tenantCatalog: { tenants: [{ id: 'x' }] } }), ['x']);
  assert.deepEqual(
    resolveAllowedTenants({ tenantCatalog: { tenants: [{ id: 'x', realm: 'y' }] } }),
    ['y'],
  );
  assert.deepEqual(
    resolveAllowedTenants({
      tenantCatalog: { tenants: [{ id: 'x', realm: ' ' }, { realm: 'sparemate' }] },
    }),
    ['sparemate'],
  );
});

test('the operator realm is refused as a matrix target, and is not in the allowlist', () => {
  const operatorRealm = resolveOperatorRealm(VALUES);
  assert.ok(operatorRealm, 'the staging profile must configure an operator realm');

  // Not in the allowlist: it is not a customer, and every consumer of that list treats its
  // entries as customers. Round 1 of this lane appended it there and four separate rollout
  // validator rules failed; this assertion is what would have caught that here.
  assert.ok(!resolveAllowedTenants(VALUES).includes(operatorRealm));

  // Refused for BEING the operator realm, not merely for being unlisted. The distinction is the
  // whole point: the unlisted message ends "add the realm to the tenant catalog", which is the
  // one repair that must never be applied to this realm.
  assert.throws(
    () => resolveMatrixTarget(VALUES, operatorRealm),
    /is the Veyviz operator realm, not a customer workspace/u,
  );
  assert.throws(
    () => resolveMatrixTarget(VALUES, 'not-a-realm-at-all'),
    /not in the deployed KEYCLOAK_ALLOWED_TENANTS/u,
  );
});

test('a realm added to the overlay alone is refused, because the deployed value ignores it', () => {
  // The reviewer's reproduction: ghost-realm in the overlay left the rendered
  // KEYCLOAK_ALLOWED_TENANTS unchanged, yet the tool accepted --realm ghost-realm
  // and would have handed it the shared primary admin secret.
  const values = structuredClone(VALUES);
  values.runtimePlaceholders['keycloak-allowed-tenants-overlay'] += ',ghost-realm';
  assert.deepEqual(resolveAllowedTenants(values), renderedAllowedTenants());
  assert.throws(
    () => resolveMatrixTarget(values, 'ghost-realm'),
    /not in the deployed KEYCLOAK_ALLOWED_TENANTS/u,
  );
});

test('refuses a realm outside the deployed allowlist instead of signing in elsewhere', () => {
  // The value E2E_DEFAULT_TENANT was actually set to. It is not a realm at all,
  // and apps/web would have silently signed in to kgf-studio.
  assert.throws(
    () => resolveMatrixTarget(VALUES, 'demo'),
    (error) => {
      assert.match(error.message, /not in the deployed KEYCLOAK_ALLOWED_TENANTS/u);
      assert.match(error.message, /falls back to "kgf-studio"/u);
      return true;
    },
  );

  // apps/web compares with Set.has(), which is case-sensitive, so a realm that
  // differs from an allowed one only by case is NOT honoured there either.
  assert.throws(
    () => resolveMatrixTarget(VALUES, 'Sparemate'),
    /not in the deployed KEYCLOAK_ALLOWED_TENANTS/u,
  );
});

test('refuses the configured primary realm when it is missing from the allowlist', () => {
  // apps/web falls back to the static default for ANY tenant outside the list,
  // the primary realm included, so exempting it here bought a green run against
  // whatever the fallback happened to be.
  const values = structuredClone(VALUES);
  const primary = values.runtimePlaceholders['tenant-realm-overlay'];
  assert.equal(primary, 'kgf-studio');
  values.tenantCatalog.tenants = values.tenantCatalog.tenants.filter(
    (tenant) => tenant.realm !== primary,
  );
  assert.throws(
    () => resolveMatrixTarget(values, primary),
    /not in the deployed KEYCLOAK_ALLOWED_TENANTS/u,
  );
  // An empty catalog AND an empty overlay admits nothing at all, rather than
  // everything. Emptying only the catalog hands the overlay back its fallback
  // job, which is exactly the chart's behaviour.
  const empty = structuredClone(VALUES);
  empty.tenantCatalog.tenants = [];
  empty.runtimePlaceholders['keycloak-allowed-tenants-overlay'] = '';
  assert.throws(() => resolveMatrixTarget(empty, 'sparemate'), /<empty>/u);
  assert.throws(() => resolveMatrixTarget(empty, primary), /<empty>/u);
});

test('an empty catalog falls back to the overlay, as the chart helper does', () => {
  const values = structuredClone(VALUES);
  values.tenantCatalog.tenants = [];
  assert.deepEqual(resolveAllowedTenants(values), [
    'kgf-studio',
    'sparemate',
    'bhive-workspace',
    'pukalakkatt-builders',
  ]);
});

test('refuses a realm with no bootstrap entry, naming the file', () => {
  // Reachable only through the empty-catalog fallback now: with a catalog, the
  // allowlist IS the catalog, so an allowed realm always has an entry.
  const values = structuredClone(VALUES);
  values.tenantCatalog.tenants = [];
  values.runtimePlaceholders['keycloak-allowed-tenants-overlay'] = 'kgf-studio,ghost-realm';
  assert.throws(
    () => resolveMatrixTarget(values, 'ghost-realm'),
    (error) => {
      assert.match(
        error.message,
        /no entry under tenantCatalog\.tenants or keycloakBootstrap\.extraRealms/u,
      );
      assert.ok(error.message.includes(VALUES_FILE));
      return true;
    },
  );
});

test('refuses a missing username instead of inventing a default account', () => {
  const values = structuredClone(VALUES);
  delete values.keycloakBootstrap.adminUsername;
  assert.throws(() => resolveMatrixTarget(values, 'kgf-studio'), /No admin username for realm/u);

  const viewerless = structuredClone(VALUES);
  delete viewerless.keycloakBootstrap.viewerUsername;
  assert.throws(
    () => resolveMatrixTarget(viewerless, 'kgf-studio'),
    /No viewer username for realm/u,
  );
});

test('refuses a half-declared dedicated secret pair, as the chart render does', () => {
  const values = structuredClone(VALUES);
  const sparemate = values.tenantCatalog.tenants.find((tenant) => tenant.realm === 'sparemate');
  delete sparemate.keycloak.viewerPasswordSecret;
  assert.throws(
    () => resolveMatrixTarget(values, 'sparemate'),
    /declares only one of adminPasswordSecret \/ viewerPasswordSecret/u,
  );
});

test('refuses a missing runtime placeholder by name', () => {
  const values = structuredClone(VALUES);
  values.runtimePlaceholders['project-id'] = '';
  assert.throws(
    () => resolveMatrixTarget(values, 'sparemate'),
    /runtimePlaceholders\.project-id is missing/u,
  );
});

test('readSecretValue refuses a failed or empty secret read and never echoes a payload', () => {
  assert.equal(readSecretValue('s', 'p', capture(0, 'value-48-chars')), 'value-48-chars');
  // A shell-captured trailing newline is an artefact, not part of the password.
  assert.equal(readSecretValue('s', 'p', capture(0, 'value\n')), 'value');

  assert.throws(
    () => readSecretValue('missing-secret', 'veyviz-staging', capture(1, '', 'NOT_FOUND')),
    (error) => {
      assert.match(error.message, /Could not read Secret Manager secret "missing-secret"/u);
      assert.match(error.message, /veyviz-staging/u);
      assert.match(error.message, /gcloud auth list/u);
      return true;
    },
  );
  assert.throws(
    () => readSecretValue('blank-secret', 'veyviz-staging', capture(0, '   ')),
    /returned an empty value/u,
  );
  // A gcloud binary that is not on PATH surfaces as status null, not as a pass.
  assert.throws(
    () => readSecretValue('s', 'p', capture(null, '', 'ENOENT')),
    /gcloud exited without running/u,
  );
});

test('buildChildEnv injects the four spec vars and pins the staging target', () => {
  const target = resolveMatrixTarget(VALUES, 'sparemate');
  const env = buildChildEnv({ PATH: '/usr/bin' }, target, {
    adminPassword: 'a-password',
    viewerPassword: 'v-password',
  });
  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.E2E_WEB_NO_SERVER, '1');
  assert.equal(env.E2E_WEB_BASE_URL, 'https://staging.veyviz.com');
  assert.equal(env.E2E_IGNORE_HTTPS_ERRORS, '1');
  assert.equal(env.E2E_DEFAULT_TENANT, 'sparemate');
  assert.equal(env.E2E_PROD_ADMIN_USERNAME, 'sparemate-admin@veyviz.com');
  assert.equal(env.E2E_PROD_ADMIN_PASSWORD, 'a-password');
  assert.equal(env.E2E_PROD_VIEWER_USERNAME, 'sparemate-viewer@veyviz.com');
  assert.equal(env.E2E_PROD_VIEWER_PASSWORD, 'v-password');
});

test('buildChildEnv refuses an empty credential rather than launching a doomed run', () => {
  const target = resolveMatrixTarget(VALUES, 'sparemate');
  for (const blank of ['', '   ', undefined]) {
    assert.throws(
      () => buildChildEnv({}, target, { adminPassword: blank, viewerPassword: 'v' }),
      /E2E_PROD_ADMIN_PASSWORD resolved to an empty value/u,
    );
    assert.throws(
      () => buildChildEnv({}, target, { adminPassword: 'a', viewerPassword: blank }),
      /E2E_PROD_VIEWER_PASSWORD resolved to an empty value/u,
    );
    assert.throws(
      () =>
        buildChildEnv(
          {},
          { ...target, adminUsername: blank },
          { adminPassword: 'a', viewerPassword: 'v' },
        ),
      /E2E_PROD_ADMIN_USERNAME resolved to an empty value/u,
    );
  }
});

test('a polluted operator environment is overridden, not inherited', () => {
  // The real call site is buildChildEnv(process.env, ...), and every test here
  // used to pass {} - so the override-precedence property was never tested
  // against the shape that actually occurs.
  const target = resolveMatrixTarget(VALUES, 'sparemate');
  const polluted = {
    PATH: '/usr/bin',
    E2E_DEFAULT_TENANT: 'demo',
    E2E_WEB_BASE_URL: 'https://hub.veyviz.com',
    E2E_WEB_NO_SERVER: '0',
    E2E_IGNORE_HTTPS_ERRORS: '0',
    E2E_EXPECTED_WORKSPACE_NAME: 'Full Screen Cinemas',
    E2E_FORBIDDEN_WORKSPACE_NAMES: 'Sparemate',
    E2E_PROD_ADMIN_USERNAME: 'stale-admin@veyviz.com',
    E2E_PROD_ADMIN_PASSWORD: 'stale',
    E2E_PROD_VIEWER_USERNAME: 'stale-viewer@veyviz.com',
    E2E_PROD_VIEWER_PASSWORD: 'stale',
  };
  const env = buildChildEnv(polluted, target, { adminPassword: 'a', viewerPassword: 'v' });
  assert.equal(env.PATH, '/usr/bin');
  for (const [name, stale] of Object.entries(polluted)) {
    if (name === 'PATH') continue;
    assert.notEqual(env[name], stale, `${name} kept the operator's stale value`);
  }
  assert.equal(env.E2E_EXPECTED_WORKSPACE_NAME, 'Sparemate');
  assert.equal(env.E2E_DEFAULT_TENANT, 'sparemate');
  assert.equal(env.E2E_PROD_ADMIN_PASSWORD, 'a');

  // A realm with no declared displayName must clear the stale value, not keep it.
  const undeclared = buildChildEnv(
    polluted,
    { ...target, workspaceName: '', forbiddenWorkspaceNames: [] },
    { adminPassword: 'a', viewerPassword: 'v' },
  );
  assert.equal(undeclared.E2E_EXPECTED_WORKSPACE_NAME, '');
  assert.equal(undeclared.E2E_FORBIDDEN_WORKSPACE_NAMES, '');
});

test('shellInvocation refuses a shell metacharacter rather than escaping cmd.exe', () => {
  // Not reachable from argv - the parser refuses every unrecognised argument -
  // but a secret NAME or project id out of the deployed values file does reach
  // this command line. Quoting does not disarm cmd.exe: %VAR% expands inside
  // double quotes too. The refusal runs on every platform so CI executes it.
  for (const hostile of [
    'veyviz-staging-%E2E_PROD_ADMIN_PASSWORD%',
    'secret&whoami',
    'secret|whoami',
    'secret^x',
    'secret<in',
    'secret>out',
    'secret"quoted',
  ]) {
    assert.throws(
      () => shellInvocation('gcloud', ['secrets', `--secret=${hostile}`]),
      /shell metacharacter/u,
      `${hostile} must be refused`,
    );
    assert.throws(() => shellInvocation(hostile, ['x']), /shell metacharacter/u);
  }
  // The literals the tool actually spawns still go through untouched.
  const clean = shellInvocation('gcloud', [
    'secrets',
    '--secret=veyviz-staging-premium-cell-keycloak-bootstrap-sparemate-admin-password',
    '--project=veyviz-staging',
  ]);
  assert.ok(clean.command);
});

test('the tool sets every E2E_ var prod-matrix.spec.ts reads, read out of the spec itself', () => {
  // This used to re-assert four hardcoded names already covered above, under a
  // title claiming it policed the spec. It never opened the spec, so a fifth var
  // added there went unnoticed. Parse it.
  const spec = readFileSync(PROD_MATRIX_SPEC, 'utf8');
  const names = [
    ...new Set([...spec.matchAll(/process\.env\.(E2E_[A-Z0-9_]+)/gu)].map((m) => m[1])),
  ]
    .sort()
    .filter((name) => name !== 'E2E_PROD_USERNAME' && name !== 'E2E_PROD_PASSWORD');
  // Guard against a regex that silently stops matching, which would make the
  // assertion below vacuous.
  assert.ok(
    names.length >= 8,
    `expected prod-matrix.spec.ts to read at least 8 E2E_ vars, saw: ${names.join(', ')}`,
  );
  assert.ok(names.includes('E2E_PROD_ADMIN_PASSWORD'));

  const env = buildChildEnv({}, resolveMatrixTarget(VALUES, 'sparemate'), {
    adminPassword: 'a',
    viewerPassword: 'v',
  });
  assert.deepEqual(
    names.filter((name) => !(name in env)),
    [],
    'prod-matrix.spec.ts reads an E2E_ var this tool never sets',
  );
});
