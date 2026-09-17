#!/usr/bin/env node
// The Mongo authority proof Job asserts, at upgrade time, that it proved a given number of
// service authorities. That number used to be a chart-wide literal `14`, which matched exactly
// one profile. When the tenancy authority was added, the product and staging profiles began
// rendering 15 users while the Job still demanded 14, so every enforced `helm upgrade` failed on
// the post-upgrade hook -- and because that upgrade runs with `--atomic`, Helm rolled staging
// back onto a revision whose images the registry had since deleted. One stale constant took the
// cell down, and no gate saw it, because the only validator that inspected the rendered Job read
// the one profile where the literal happened to be right.
//
// This suite ties the declared number to the list it describes, for EVERY profile that enables
// the Job, and proves the template fails closed when the number is absent.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const helmDir = path.join(root, 'deploy/helm/veyviz-hub');
const templatePath = path.join(helmDir, 'templates/mongodb-auth-proof.yaml');

// Every values file that can switch the proof Job on. A new profile that enables it and is not
// listed here is caught by the template's own `required`, which fails the render.
const PROFILES = [
  'veyviz-product-premium-shared-cost.yaml',
  'veyviz-staging-premium-shared-cost.yaml',
  'vevyiz-tenants-premium-shared-cost.yaml',
];

function loadProfile(fileName) {
  return yaml.load(readFileSync(path.join(helmDir, fileName), 'utf8')) ?? {};
}

/** A service authority is a reconcile user with no explicit `roles:` -- it owns one database. */
function authorityNames(values) {
  const users = values?.mongodb?.userReconcile?.users ?? [];
  return users.filter((user) => !user.roles).map((user) => user.name);
}

function renderProofJob(fileName, extraArguments = []) {
  return execFileSync(
    'helm',
    [
      'template',
      'authority-count-gate',
      helmDir,
      '--namespace',
      'veyviz-staging',
      '-f',
      path.join(helmDir, 'values.yaml'),
      '-f',
      path.join(helmDir, fileName),
      '--set-string',
      'mongodb.auth.phase=enforced',
      '--show-only',
      'templates/mongodb-auth-proof.yaml',
      ...extraArguments,
    ],
    { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
}

test('every profile that enables the authority proof declares a count that matches its own list', () => {
  let profilesChecked = 0;
  for (const fileName of PROFILES) {
    const values = loadProfile(fileName);
    if (values?.mongodb?.auth?.proofJob?.enabled !== true) continue;
    profilesChecked += 1;

    const authorities = authorityNames(values);
    const declared = values?.mongodb?.userReconcile?.expectedAuthorities;

    assert.equal(
      typeof declared,
      'number',
      `${fileName} enables the Mongo authority proof but declares no mongodb.userReconcile.expectedAuthorities`,
    );
    assert.equal(
      declared,
      authorities.length,
      `${fileName} declares ${declared} service authorities but lists ${authorities.length}: ${authorities.join(', ')}`,
    );
  }

  // Guard the guard: a rename or a parse change that silently matched nothing would leave every
  // assertion above unexecuted and this suite green.
  assert.ok(
    profilesChecked >= 3,
    `expected at least 3 profiles to enable the authority proof; inspected ${profilesChecked}`,
  );
});

test('the rendered Job demands the profile-declared number, not a chart-wide literal', () => {
  const rendered = renderProofJob('veyviz-staging-premium-shared-cost.yaml');
  const values = loadProfile('veyviz-staging-premium-shared-cost.yaml');
  const expected = values.mongodb.userReconcile.expectedAuthorities;

  assert.match(rendered, new RegExp(`if \\[ "\\$PROVEN" -ne ${expected} \\]; then`));
  assert.match(rendered, new RegExp(`expected ${expected} service authorities; proven=`));

  // And the Job really does walk that many authorities, so the number is about this cell rather
  // than about a number typed twice.
  const proven = rendered.match(/mongo-authority-proven authority=/gu) ?? [];
  assert.equal(
    proven.length,
    expected,
    `staging renders ${proven.length} authority proofs but demands ${expected}`,
  );
});

test('the template refuses to render when a profile enables the Job without declaring the count', () => {
  assert.throws(
    () =>
      renderProofJob('veyviz-staging-premium-shared-cost.yaml', [
        '--set',
        'mongodb.userReconcile.expectedAuthorities=null',
      ]),
    /expectedAuthorities must be declared/u,
    'an enforced profile with no declared authority count must fail the render, not default to a number',
  );
});

test('the expected count is never re-hardcoded into the template', () => {
  const template = readFileSync(templatePath, 'utf8');
  assert.match(template, /-ne \{\{ \$expectedAuthorities \}\}/u);
  assert.doesNotMatch(
    template,
    /"\$PROVEN" -ne [0-9]/u,
    'the authority count must come from the profile, never from a literal in the chart',
  );
});
