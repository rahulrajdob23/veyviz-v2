#!/usr/bin/env node
// Runs apps/web/tests/e2e/prod-matrix.spec.ts against veyviz-staging with the real
// Keycloak bootstrap credentials.
//
// The two passwords already exist: Terraform's tenant-cell module generates them
// (random_password.runtime_secret -> google_secret_manager_secret_version.runtime)
// and the Helm post-install/post-upgrade Job keycloak-prod-bootstrap-<realm> sets
// them on the accounts. Nothing in the repo ever read them back, so the two
// credentialed tests in prod-matrix.spec.ts could not run. This reads them at run
// time and hands them to the Playwright child process only.
//
// Nothing is written to disk, nothing is echoed. Do not add an "export FOO=..."
// output mode: putting these in the operator's terminal scrollback is the exact
// thing this tool exists to avoid.
//
// The Playwright command line is FIXED and there is no passthrough. It used to
// forward trailing arguments, and on Windows those reach the child through
// cmd.exe, which expands %VAR% at parse time: an argument of
// %E2E_PROD_ADMIN_PASSWORD% turned the password into an argv entry of the
// downstream process, where a process listing shows it. Measured, not reasoned:
// with REVIEW_SENTINEL='--sentinel-leaked-value' in the environment, passing
// %REVIEW_SENTINEL% produced `unknown option '--sentinel-leaked-value'` from
// playwright. Do not re-add passthrough. If it is ever genuinely needed, spawn
// without a shell and pass argv as an array - escaping cmd.exe is not a fix.
//
// The residual edge that argv refusal does NOT cover: a secret NAME or project
// id read out of the deployed values file also reaches that cmd.exe line. Those
// are chart-controlled rather than operator-controlled, but the same rule
// applies - quoting does not stop cmd.exe expanding %VAR% even inside quotes,
// so shellInvocation() REFUSES a metacharacter rather than trying to escape it.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import yaml from 'js-yaml';

export const VALUES_FILE = 'deploy/helm/veyviz-hub/veyviz-staging-premium-shared-cost.yaml';

// sparemate rather than kgf-studio: it is shaped like a real customer, and
// kgf-studio-admin@veyviz.com is the account whose session token was pasted into
// an old transcript and which the task log says should be retired.
export const DEFAULT_REALM = 'sparemate';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// cmd.exe re-parses the whole /d /s /c string, and quoting does not disarm it:
// %VAR% expands inside double quotes too, and &, |, <, > and ^ survive a naive
// quote. Nothing that legitimately reaches here can contain any of them - the
// pnpm/playwright arguments are literals, and a GCP secret name or project id is
// [a-zA-Z0-9_-] by the API's own rules - so refuse instead of escaping.
const SHELL_METACHARACTERS = /["%&<>^|]/u;

function quoteWindowsArg(value) {
  const raw = String(value);
  if (!/[ \t]/u.test(raw)) return raw;
  return `"${raw}"`;
}

// Node >= 20 on Windows refuses to spawn a .cmd shim directly (EINVAL), and
// shell: true is deprecated when args are passed. cmd.exe /d /s /c is the shape
// tools/quality/live-war-room-access-preflight.mjs already uses here.
//
// The refusal below runs on EVERY platform, not just win32. A guard that only
// fires on Windows is a guard CI never executes, and refusing a metacharacter
// costs nothing on POSIX because nothing legitimate carries one.
export function shellInvocation(command, args) {
  for (const value of [command, ...args]) {
    if (SHELL_METACHARACTERS.test(String(value))) {
      throw new Error(
        `Refusing to spawn with argument "${value}": it contains a shell metacharacter ` +
          '(one of " % & < > ^ |). On Windows this argument reaches the child through ' +
          'cmd.exe /d /s /c, which expands %VAR% and honours & and | even inside quotes. ' +
          'These arguments come from the chart, so fix the value in the deployed profile ' +
          'rather than escaping it here.',
      );
    }
  }
  if (process.platform !== 'win32') return { command, args };
  return {
    command: 'cmd.exe',
    args: ['/d', '/s', '/c', [command, ...args.map(quoteWindowsArg)].join(' ')],
  };
}

function defaultCapture(command, args) {
  const invocation = shellInvocation(command, args);
  const result = spawnSync(invocation.command, invocation.args, {
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.error) {
    return { status: null, stdout: '', stderr: String(result.error.message ?? result.error) };
  }
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

export function parseArgs(argv) {
  let realm = DEFAULT_REALM;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--realm' || arg === '--tenant') {
      const next = argv[index + 1];
      if (!next || next.startsWith('-')) {
        throw new Error(`${arg} requires a realm name, for example --realm ${DEFAULT_REALM}.`);
      }
      realm = next.trim();
      index += 1;
      continue;
    }
    const inline = /^--(?:realm|tenant)=(.*)$/u.exec(arg);
    if (inline) {
      realm = inline[1].trim();
      continue;
    }
    throw new Error(
      `Unrecognised argument "${arg}". This tool takes --realm/--tenant and nothing else. ` +
        'Playwright arguments are not forwarded: on Windows they pass through cmd.exe, which ' +
        'expands %E2E_PROD_ADMIN_PASSWORD% into the child command line. ' +
        'To run Playwright with your own flags, run it directly with credentials you supply yourself.',
    );
  }
  if (!realm) {
    throw new Error('--realm cannot be empty.');
  }
  return { realm };
}

function requirePlaceholder(placeholders, name) {
  const value = String(placeholders?.[name] ?? '').trim();
  if (!value) {
    throw new Error(
      `runtimePlaceholders.${name} is missing or empty in ${VALUES_FILE}. ` +
        'That file is the deployed profile; add the value there rather than passing it on the command line.',
    );
  }
  return value;
}

/**
 * The chart's `default .id .realm`: .realm wins, .id is the fallback, and neither
 * side is trimmed before that choice is made. Trimming first diverges on a
 * whitespace-only .realm - Helm sees it as non-empty and keeps it, so the rendered
 * KEYCLOAK_ALLOWED_TENANTS carries a blank entry that apps/web's own .filter(Boolean)
 * drops. Falling back to .id there would admit a realm apps/web ignores, and apps/web
 * silently resolves an unlisted realm back to the static default.
 */
function tenantRealm(tenant) {
  const realm = String(tenant?.realm ?? '');
  return (realm || String(tenant?.id ?? '')).trim();
}

/**
 * The list apps/web actually enforces as KEYCLOAK_ALLOWED_TENANTS.
 *
 * This mirrors `veyviz-hub.allowedTenants` in
 * deploy/helm/veyviz-hub/templates/_helpers.tpl: the tenant catalog is the
 * source, and runtimePlaceholders.keycloak-allowed-tenants-overlay is consulted
 * ONLY when the catalog yields nothing. Reading the overlay unconditionally -
 * which is what this used to do - accepted realms the deployed value never
 * contained: adding `ghost-realm` to the overlay left the rendered
 * KEYCLOAK_ALLOWED_TENANTS unchanged, yet the tool admitted it and would have
 * presented the shared primary admin secret under a realm apps/web then silently
 * resolved back to the static default. run-staging-route-matrix.test.mjs pins
 * this function's output against the rendered chart value.
 */
export function resolveAllowedTenants(values) {
  const catalogRealms = (values?.tenantCatalog?.tenants ?? []).map(tenantRealm).filter(Boolean);
  if (catalogRealms.length > 0) return catalogRealms;
  return String(values?.runtimePlaceholders?.['keycloak-allowed-tenants-overlay'] ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** The realm a Veyviz operator signs in to, or '' when the console is switched off. */
export function resolveOperatorRealm(values) {
  return String(values?.platformOperator?.realm ?? '').trim();
}

/**
 * Resolves the realm's usernames and Secret Manager secret NAMES from the deployed
 * profile. Mirrors deploy/helm/veyviz-hub/templates/keycloak-prod-bootstrap.yaml so
 * the tool reads the same credentials the bootstrap Job wrote. No secret VALUES here.
 */
export function resolveMatrixTarget(values, realm) {
  const placeholders = values?.runtimePlaceholders ?? {};
  const projectId = requirePlaceholder(placeholders, 'project-id');
  const secretPrefix = requirePlaceholder(placeholders, 'secret-prefix');
  const hubDomain = requirePlaceholder(placeholders, 'hub-domain-overlay');
  const primaryRealm = requirePlaceholder(placeholders, 'tenant-realm-overlay');
  const catalogTenants = values?.tenantCatalog?.tenants ?? [];
  const allowedTenants = resolveAllowedTenants(values);

  // Refused BEFORE the allowlist check, because the operator realm is not in that list and the
  // allowlist message would tell an operator to "add the realm to the tenant catalog" -- which is
  // the one thing that must never be done with it. It is not a customer workspace: the Keycloak
  // bootstrap Job seeds admin/viewer accounts for the primary realm and the extra realms only, so
  // this tool has no credential for it and never will. Its first administrator arrives by
  // invitation and sets their own password (docs/operations/operator-realm-bootstrap.md).
  const operatorRealm = resolveOperatorRealm(values);
  if (operatorRealm && realm === operatorRealm) {
    throw new Error(
      `Realm "${realm}" is the Veyviz operator realm, not a customer workspace. ` +
        'It carries no seeded admin or viewer account -- the first operator arrives by ' +
        'invitation and sets their own password -- so there is no credential for this tool to ' +
        'present. Do NOT add it to the tenant catalog to make this pass: every consumer of that ' +
        'list treats its entries as customers. Pass --realm with a customer realm.',
    );
  }

  // apps/web/lib/auth/tenant.ts (resolveTenantFromRequestState) only honours a
  // request tenant that is in KEYCLOAK_ALLOWED_TENANTS; anything else silently
  // falls back to the static tenant. Signing in to the wrong realm and passing is
  // worse than refusing, so refuse. The configured primary realm is NOT exempt:
  // if the profile ever drops it from the allowlist, apps/web applies the same
  // fallback to it, and an exemption here would be a green run against whatever
  // the static default happens to be.
  if (!allowedTenants.includes(realm)) {
    throw new Error(
      `Realm "${realm}" is not in the deployed KEYCLOAK_ALLOWED_TENANTS ` +
        `(currently: ${allowedTenants.join(', ') || '<empty>'}) rendered from ${VALUES_FILE}. ` +
        'That list is tenantCatalog.tenants[].realm; ' +
        'runtimePlaceholders.keycloak-allowed-tenants-overlay only applies when the catalog is empty ' +
        '(veyviz-hub.allowedTenants in deploy/helm/veyviz-hub/templates/_helpers.tpl). ' +
        `apps/web/lib/auth/tenant.ts ignores a tenant outside that list and falls back to "${primaryRealm}", ` +
        'so this run would sign in to the wrong realm and still report a pass. ' +
        'This applies to the configured primary realm too, which is why it gets no exemption here. ' +
        'Add the realm to the tenant catalog and redeploy, or pass --realm with a listed realm.',
    );
  }

  const bootstrap = values?.keycloakBootstrap ?? {};
  const catalogTenant = catalogTenants.find((tenant) => tenantRealm(tenant) === realm);
  let entry;
  if (realm === primaryRealm) {
    entry = { adminUsername: bootstrap.adminUsername, viewerUsername: bootstrap.viewerUsername };
  } else {
    const legacyEntry = (bootstrap.extraRealms ?? []).find(
      (extra) => String(extra?.realm ?? '') === realm,
    );
    if (!catalogTenant && !legacyEntry) {
      throw new Error(
        `Realm "${realm}" has no entry under tenantCatalog.tenants or keycloakBootstrap.extraRealms in ${VALUES_FILE}, ` +
          'so no bootstrap account was ever created for it.',
      );
    }
    // The chart does `mergeOverwrite $catalogEntry $legacyEntry`, so the
    // keycloakBootstrap.extraRealms entry wins on any overlapping key.
    entry = { ...(catalogTenant?.keycloak ?? {}), ...(legacyEntry ?? {}) };
  }

  const adminUsername =
    String(entry.adminUsername ?? '').trim() ||
    (realm === primaryRealm ? '' : `admin-${realm}@veyviz.com`);
  const viewerUsername =
    String(entry.viewerUsername ?? '').trim() ||
    (realm === primaryRealm ? '' : `viewer-${realm}@veyviz.com`);
  if (!adminUsername) {
    throw new Error(
      `No admin username for realm "${realm}". Set keycloakBootstrap.adminUsername in ${VALUES_FILE}.`,
    );
  }
  if (!viewerUsername) {
    throw new Error(
      `No viewer username for realm "${realm}". Set keycloakBootstrap.viewerUsername in ${VALUES_FILE}.`,
    );
  }

  const dedicatedAdmin = String(entry.adminPasswordSecret ?? '').trim();
  const dedicatedViewer = String(entry.viewerPasswordSecret ?? '').trim();
  // The chart fails the render when only one of the pair is declared. Mirror it,
  // or this tool would quietly read the shared realm's password instead.
  if (Boolean(dedicatedAdmin) !== Boolean(dedicatedViewer)) {
    throw new Error(
      `Realm "${realm}" declares only one of adminPasswordSecret / viewerPasswordSecret in ${VALUES_FILE}. ` +
        'The chart fails the render on this; declare both or neither.',
    );
  }

  const workspaceDisplayName = String(catalogTenant?.displayName ?? '').trim();

  return {
    realm,
    projectId,
    hubDomain,
    // prod-matrix.spec.ts's expectWorkspaceName() returns early when
    // E2E_EXPECTED_WORKSPACE_NAME is unset, so the "no other tenant's name is
    // leaking onto this dashboard" assertion has never run. Feed it the chart's
    // own displayName rather than leaving it dead.
    workspaceName: workspaceDisplayName,
    // Every OTHER catalog tenant's displayName, so the spec can assert that none
    // of them appears on this tenant's dashboard. The assertion it joins used to
    // name only "Veyviz Mall", which is apps/web's generic fallback title
    // (lib/dashboard-workspace-title.ts:23) and does catch that fallback - but it
    // is not any other tenant's name, so it never covered a cross-tenant leak.
    // The name that would is "Full Screen Cinemas": kgf-studio is the realm
    // resolveTenantFromRequestState falls back to.
    forbiddenWorkspaceNames: catalogTenants
      .filter((tenant) => tenantRealm(tenant) !== realm)
      .map((tenant) => String(tenant?.displayName ?? '').trim())
      .filter((displayName) => displayName && displayName !== workspaceDisplayName),
    adminUsername,
    viewerUsername,
    adminPasswordSecret: dedicatedAdmin || `${secretPrefix}-keycloak-bootstrap-admin-password`,
    viewerPasswordSecret: dedicatedViewer || `${secretPrefix}-keycloak-bootstrap-viewer-password`,
  };
}

/** Returns the secret's value. Never log, echo, or persist the return value. */
export function readSecretValue(secretName, projectId, capture = defaultCapture) {
  const result = capture('gcloud', [
    'secrets',
    'versions',
    'access',
    'latest',
    `--secret=${secretName}`,
    `--project=${projectId}`,
  ]);
  if (result.status !== 0) {
    // A failed access produced no value, so its stderr cannot contain one.
    const detail = String(result.stderr ?? '')
      .trim()
      .slice(0, 500);
    throw new Error(
      `Could not read Secret Manager secret "${secretName}" from project "${projectId}" ` +
        `(gcloud exited ${result.status ?? 'without running'}). ` +
        'Check that gcloud is authenticated for this project: `gcloud auth list`, `gcloud config get-value project`. ' +
        (detail ? `gcloud said: ${detail}` : ''),
    );
  }
  // gcloud writes the payload raw; a captured trailing newline would be a shell
  // artefact and would break the password. Strip exactly one.
  const value = String(result.stdout ?? '').replace(/\r?\n$/u, '');
  if (!value.trim()) {
    throw new Error(
      `Secret Manager secret "${secretName}" in project "${projectId}" returned an empty value. ` +
        'It has no enabled version with a payload; check Terraform applied ' +
        'google_secret_manager_secret_version.runtime for that name. ' +
        'Refusing rather than running the matrix with a blank password.',
    );
  }
  return value;
}

/** Builds the Playwright child environment. Refuses rather than substituting anything. */
export function buildChildEnv(baseEnv, target, credentials) {
  const injected = {
    E2E_PROD_ADMIN_USERNAME: target.adminUsername,
    E2E_PROD_ADMIN_PASSWORD: credentials.adminPassword,
    E2E_PROD_VIEWER_USERNAME: target.viewerUsername,
    E2E_PROD_VIEWER_PASSWORD: credentials.viewerPassword,
  };
  for (const [name, value] of Object.entries(injected)) {
    if (!String(value ?? '').trim()) {
      throw new Error(
        `${name} resolved to an empty value for realm "${target.realm}". ` +
          'Refusing to launch the matrix: a blank credential would fail as an auth error and hide the real cause.',
      );
    }
  }
  return {
    ...baseEnv,
    E2E_WEB_NO_SERVER: '1',
    E2E_WEB_BASE_URL: `https://${target.hubDomain}`,
    E2E_IGNORE_HTTPS_ERRORS: '1',
    E2E_DEFAULT_TENANT: target.realm,
    // Set unconditionally. These were the only conditional entries, so an
    // operator who already had E2E_EXPECTED_WORKSPACE_NAME exported from an
    // earlier realm kept it, and the run asserted the previous tenant's name
    // against this one. expectWorkspaceName() returns early on an empty string,
    // so '' is how "the chart declares no display name" is said - not by
    // leaving whatever the shell happened to hold.
    E2E_EXPECTED_WORKSPACE_NAME: target.workspaceName ?? '',
    // Newline-delimited: a display name can legitimately contain a comma, never
    // a newline (it is a single-line YAML scalar in the tenant catalog).
    E2E_FORBIDDEN_WORKSPACE_NAMES: (target.forbiddenWorkspaceNames ?? []).join('\n'),
    ...injected,
  };
}

export function loadValues(repoRoot = REPO_ROOT) {
  return yaml.load(readFileSync(path.join(repoRoot, VALUES_FILE), 'utf8'));
}

function main(argv) {
  const { realm } = parseArgs(argv);
  const target = resolveMatrixTarget(loadValues(), realm);

  // Usernames and secret names are already published in the chart in plain text.
  console.log(`realm            ${target.realm}`);
  console.log(`base url         https://${target.hubDomain}`);
  console.log(`admin account    ${target.adminUsername}`);
  console.log(`viewer account   ${target.viewerUsername}`);
  console.log(`admin secret     ${target.adminPasswordSecret}`);
  console.log(`viewer secret    ${target.viewerPasswordSecret}`);
  console.log(`workspace name   ${target.workspaceName || '<not declared, check skipped>'}`);
  console.log(
    `must not appear   ${target.forbiddenWorkspaceNames.join(' | ') || '<no other catalog tenant>'}`,
  );

  const credentials = {
    adminPassword: readSecretValue(target.adminPasswordSecret, target.projectId),
    viewerPassword: readSecretValue(target.viewerPasswordSecret, target.projectId),
  };
  // Length only. Proves the read landed without putting the value anywhere.
  console.log(
    `secrets read     admin ${credentials.adminPassword.length} chars, viewer ${credentials.viewerPassword.length} chars\n`,
  );

  // Every entry here is a literal. Nothing from argv reaches this command line,
  // which is what keeps the cmd.exe hop below from being a credential path.
  const args = [
    '--filter',
    '@veyviz/web',
    'exec',
    'playwright',
    'test',
    'tests/e2e/prod-matrix.spec.ts',
    '--project=chromium',
  ];
  const invocation = shellInvocation('pnpm', args);
  const result = spawnSync(invocation.command, invocation.args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    env: buildChildEnv(process.env, target, credentials),
  });
  if (result.error) {
    throw new Error(`Could not launch Playwright: ${result.error.message}`);
  }
  return result.status ?? 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    console.error(`[staging-route-matrix] ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
