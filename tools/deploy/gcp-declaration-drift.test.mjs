import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  GOOGLE_DEFAULT_SERVICES,
  compareDeclarations,
  declaredFromState,
  isGoogleManagedPrincipal,
  pasteableIamBindingCommands,
} from './gcp-declaration-drift.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const readRepo = (...parts) => readFileSync(path.join(repoRoot, ...parts), 'utf8');

const PUSH_IDENTITY_TF = ['deploy', 'terraform', 'envs', 'prod', 'firebase-push-identity.tf'];
const RECORD = ['docs', 'operations', 'out-of-band-infrastructure-record.md'];

// --- the comparator ---------------------------------------------------------

test('an undeclared, non-Google service is reported', () => {
  const report = compareDeclarations({
    live: {
      services: ['container.googleapis.com', 'dns.googleapis.com', 'bigquery.googleapis.com'],
    },
    declared: { services: ['container.googleapis.com'] },
  });
  assert.deepEqual(report.services.undeclared, ['dns.googleapis.com']);
  assert.deepEqual(report.services.googleManaged, ['bigquery.googleapis.com']);
  assert.equal(report.services.missing.length, 0);
});

test('a declared service that is not live is reported in the serious direction', () => {
  const report = compareDeclarations({
    live: { services: [] },
    declared: { services: ['redis.googleapis.com'] },
  });
  assert.deepEqual(report.services.missing, ['redis.googleapis.com']);
});

test('service agents are set aside but still counted, and real principals are not', () => {
  const report = compareDeclarations({
    live: {
      serviceAccounts: [
        'service-687844045024@gcp-sa-firebase.iam.gserviceaccount.com',
        '687844045024@cloudservices.gserviceaccount.com',
        'firebase-adminsdk-fbsvc@veyviz-staging.iam.gserviceaccount.com',
        'eas-fcm-push@veyviz-staging.iam.gserviceaccount.com',
        'veyviz-web-ca84d1@veyviz-staging.iam.gserviceaccount.com',
      ],
    },
    declared: { serviceAccounts: ['veyviz-web-ca84d1@veyviz-staging.iam.gserviceaccount.com'] },
    // `project` is required now, not decorative: the firebase-adminsdk exception is
    // "Google issues this account IN OUR PROJECT", so without knowing which project
    // is ours it cannot be confirmed and the account is reported instead. Omitting it
    // used to pass, which meant this fixture was not exercising the rule it names.
    project: 'veyviz-staging',
  });
  assert.deepEqual(report.serviceAccounts.undeclared, [
    'eas-fcm-push@veyviz-staging.iam.gserviceaccount.com',
  ]);
  assert.equal(report.serviceAccounts.googleManaged.length, 3);
});

test('a workload service account is never mistaken for a Google service agent', () => {
  // The pattern that matters: `veyviz-service-...` must not be swallowed by the
  // `service-<digits>@` rule, or the whole report silently reads as clean.
  assert.equal(
    isGoogleManagedPrincipal(
      'veyviz-secret-materiali-269d10@veyviz-staging.iam.gserviceaccount.com',
    ),
    false,
  );
  assert.equal(
    isGoogleManagedPrincipal('service-687844045024@gcp-sa-pubsub.iam.gserviceaccount.com'),
    true,
  );
  assert.equal(
    isGoogleManagedPrincipal('serviceAccount:687844045024@cloudbuild.gserviceaccount.com'),
    true,
  );
  assert.equal(isGoogleManagedPrincipal('user:someone@example.com'), false);
});

test('an impostor named like a service agent, but living in our project, is reported', () => {
  // A real Google service agent lives in a Google-owned project - gcp-sa-pubsub,
  // compute-system, container-engine-robot. It is never issued inside the project
  // being audited. Anyone can create `service-123@<our project>`, and a rule keyed
  // only on the `service-<digits>@` shape files it away as Google's, unreported,
  // forever. That is a hiding place, not a false negative in a count.
  const impostor = 'service-123@veyviz-staging.iam.gserviceaccount.com';
  assert.equal(isGoogleManagedPrincipal(impostor, 'veyviz-staging'), false);
  // CORRECTED IN ROUND 3, and the old line is worth reading because it encoded the
  // wrong anchor: it asserted this same string audited from another project was
  // `true` - "an ordinary cross-project agent-shaped principal, set aside". That is
  // the hole one step out. `veyviz-staging` is not a Google-owned domain from any
  // vantage point, so it is reported from every vantage point.
  assert.equal(isGoogleManagedPrincipal(impostor, 'veyviz-product'), false);
  // firebase-adminsdk IS created by Google inside our project, so the rule cannot
  // simply be "nothing Google-managed lives here".
  assert.equal(
    isGoogleManagedPrincipal(
      'firebase-adminsdk-fbsvc@veyviz-staging.iam.gserviceaccount.com',
      'veyviz-staging',
    ),
    true,
  );
  // ...and IN-PROJECT is the whole of that exception. The source comment said so and
  // the code did not: the prefix matched in ANY project, so anyone could create
  // `firebase-adminsdk-anything@a-project-they-own` and be waved through. The
  // exception exists because Google issues that account HERE; it does not extend to
  // an account of the same shape somewhere else.
  assert.equal(
    isGoogleManagedPrincipal(
      'firebase-adminsdk-fake@some-other-project.iam.gserviceaccount.com',
      'veyviz-staging',
    ),
    false,
  );
  // ...and the SAME project is not enough either, which is where the previous fix
  // stopped short. `firebase-adminsdk-<anything>` matched by prefix, so a custom
  // account named that way IN OUR OWN PROJECT was excluded as Google's - the exact
  // hiding place this rule keeps being narrowed to close. Only the account Google
  // actually issued here is exempt.
  assert.equal(
    isGoogleManagedPrincipal(
      'firebase-adminsdk-fake@veyviz-staging.iam.gserviceaccount.com',
      'veyviz-staging',
    ),
    false,
  );

  const report = compareDeclarations({
    live: { serviceAccounts: [impostor] },
    declared: { serviceAccounts: [] },
    project: 'veyviz-staging',
  });
  assert.deepEqual(report.serviceAccounts.undeclared, [impostor]);
  assert.deepEqual(report.serviceAccounts.googleManaged, []);
});

test('an impostor one project over is reported too', () => {
  // "Not our project" was the wrong anchor and it left the same hole one step away.
  // A custom account is NAME@PROJECT_ID.iam.gserviceaccount.com, so a user-created
  // `service-123@some-other-project` bound on staging matched the agent shape, lived
  // in a foreign project, and was filed away as Google's. Foreign does not imply
  // Google-owned. The anchor is now the Google-owned domain itself.
  const foreign = 'serviceAccount:service-123@some-other-project.iam.gserviceaccount.com';
  assert.equal(isGoogleManagedPrincipal(foreign, 'veyviz-staging'), false);
  // Real agents, all observed live on veyviz-staging on 2026-08-14.
  for (const agent of [
    'service-687844045024@gcp-sa-firebase.iam.gserviceaccount.com',
    'service-687844045024@compute-system.iam.gserviceaccount.com',
    'service-687844045024@container-engine-robot.iam.gserviceaccount.com',
    'service-687844045024@cloud-redis.iam.gserviceaccount.com',
    'service-687844045024@service-networking.iam.gserviceaccount.com',
  ]) {
    assert.equal(isGoogleManagedPrincipal(agent, 'veyviz-staging'), true, agent);
  }

  const report = compareDeclarations({
    live: { iamMembers: [{ role: 'roles/editor', member: foreign }] },
    declared: { iamMembers: [] },
    project: 'veyviz-staging',
  });
  assert.deepEqual(report.iamMembers.undeclared, [`roles/editor ${foreign}`]);
});

test('an IAM binding is compared as role AND member, not either alone', () => {
  // Widening an existing principal's role is the mutation this catches: same
  // member, different role, and a member-only comparison would call it declared.
  const report = compareDeclarations({
    live: {
      iamMembers: [
        {
          role: 'roles/owner',
          member: 'serviceAccount:staging-admin-55@veyviz-staging.iam.gserviceaccount.com',
        },
      ],
    },
    declared: {
      iamMembers: [
        {
          role: 'roles/viewer',
          member: 'serviceAccount:staging-admin-55@veyviz-staging.iam.gserviceaccount.com',
        },
      ],
    },
  });
  assert.deepEqual(report.iamMembers.undeclared, [
    'roles/owner serviceAccount:staging-admin-55@veyviz-staging.iam.gserviceaccount.com',
  ]);
  assert.deepEqual(report.iamMembers.missing, [
    'roles/viewer serviceAccount:staging-admin-55@veyviz-staging.iam.gserviceaccount.com',
  ]);
});

test('terraform state is read through every nested module, not just the root', () => {
  const declared = declaredFromState({
    values: {
      root_module: {
        resources: [
          { type: 'google_service_account', values: { email: 'root@x.iam.gserviceaccount.com' } },
        ],
        child_modules: [
          {
            resources: [
              { type: 'google_project_service', values: { service: 'redis.googleapis.com' } },
            ],
            child_modules: [
              {
                resources: [
                  {
                    type: 'google_project_iam_member',
                    values: {
                      role: 'roles/cloudtrace.agent',
                      member: 'serviceAccount:deep@x.iam.gserviceaccount.com',
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
    },
  });
  assert.deepEqual(declared.serviceAccounts, ['root@x.iam.gserviceaccount.com']);
  assert.deepEqual(declared.services, ['redis.googleapis.com']);
  assert.deepEqual(declared.iamMembers, [
    'roles/cloudtrace.agent serviceAccount:deep@x.iam.gserviceaccount.com',
  ]);
});

test('an unread Terraform root is refused, and a genuinely empty state is not', () => {
  // A review said these two are indistinguishable and that this test modelled a
  // shape Terraform never emits. MEASURED against terraform 1.15.2 rather than
  // argued, and they are distinguishable - both literals below are copied verbatim
  // from a real run against a root with one output and no resources:
  //
  //   no state at all      {"format_version":"1.0"}
  //   applied, 0 resources {"format_version":"1.0","terraform_version":"1.15.2",
  //                         "values":{"outputs":{...},"root_module":{}}}
  //
  // The presence of `values.root_module` is the discriminator, which is exactly
  // what the guard keys on. Reporting the first as "declared 0, everything is
  // drift" was a fail-open dressed as an alarm - the loudest possible answer,
  // produced by having read nothing. Found by pointing --terraform-root at the
  // wrong directory while testing the error path added for this class of problem.
  assert.throws(() => declaredFromState({ format_version: '1.0' }), /no root module/);
  assert.throws(() => declaredFromState({}), /no root module/);
  assert.throws(() => declaredFromState(null), /no root module/);
  assert.deepEqual(
    declaredFromState({
      format_version: '1.0',
      terraform_version: '1.15.2',
      values: { outputs: { x: { sensitive: false, value: 1, type: 'number' } }, root_module: {} },
    }).services,
    [],
  );
});

test('the Google-default service list is a set, not an accumulating paste', () => {
  assert.equal(new Set(GOOGLE_DEFAULT_SERVICES).size, GOOGLE_DEFAULT_SERVICES.length);
});

// --- the record has to agree with what Terraform declares -------------------
//
// Both halves derive the expected project from firebase-push-identity.tf rather
// than restating it. A literal here would be the third stale-literal gate in this
// programme; the point is that the record and the import block cannot disagree.

function declaredPushProject(source) {
  const block = source.match(/variable\s+"firebase_push_identity_project"\s*\{[\s\S]*?\n\}/);
  assert.ok(
    block,
    'firebase-push-identity.tf must declare variable "firebase_push_identity_project"',
  );
  const value = block[0].match(/default\s*=\s*"([^"]+)"/);
  assert.ok(value, 'that variable must carry a literal default naming the owning project');
  return value[1];
}

test('the record names the project the push identity is actually declared in', () => {
  const project = declaredPushProject(readRepo(...PUSH_IDENTITY_TF));
  const record = readRepo(...RECORD);
  const homes = [...record.matchAll(/eas-fcm-push@([a-z0-9-]+)\.iam\.gserviceaccount\.com/g)].map(
    (match) => match[1],
  );
  assert.ok(homes.length > 0, 'the record must name the push identity somewhere');
  assert.deepEqual(
    [...new Set(homes)],
    [project],
    `the record names the push sender in a project Terraform does not declare it in (${project})`,
  );
});

test('the record carries no pasteable IAM grant at all', () => {
  // NOT "no grant on a project other than ours". That was the first version and it
  // permitted exactly what the rule exists to stop: a pasteable
  // `add-iam-policy-binding veyviz-staging …` sitting in an operations record is an
  // owner action nobody approved, and it is the shape that gets pasted precisely
  // because it names the project the reader is already working in.
  //
  // Adding one back is meant to be a deliberate act - edit this assertion, the way
  // the revocation allowlist next door forces a deliberate act. That is the whole
  // design: no wording passes, so no wording has to be judged.
  assert.deepEqual(
    pasteableIamBindingCommands(readRepo(...RECORD)),
    [],
    'the record must carry no pasteable IAM policy binding command',
  );
});

test('the grant rule is proven on fixtures, through the SAME function the record is judged by', () => {
  // The previous version of this test carried its own copy of the regex. Mutating
  // the live matcher to never match left it green - a test asserting against a
  // duplicate of the rule instead of the rule, which is the dominant defect shape in
  // this repository and the twelfth instance found this session. It calls the
  // exported function now, so breaking the matcher breaks this test.
  assert.deepEqual(pasteableIamBindingCommands('nothing to see here'), []);
  assert.deepEqual(
    pasteableIamBindingCommands(
      'gcloud projects add-iam-policy-binding veyviz-staging --role="roles/owner"',
    ),
    ['veyviz-staging'],
  );
  assert.deepEqual(
    pasteableIamBindingCommands('gcloud projects add-iam-policy-binding veyviz-staging-2b36b \\'),
    ['veyviz-staging-2b36b'],
  );
  assert.deepEqual(
    pasteableIamBindingCommands('gcloud projects remove-iam-policy-binding veyviz-staging \\'),
    ['veyviz-staging'],
  );
  // Whitespace the old single-space matcher walked straight past.
  assert.deepEqual(
    pasteableIamBindingCommands('gcloud  projects   add-iam-policy-binding  veyviz-staging'),
    ['veyviz-staging'],
  );
  assert.deepEqual(
    pasteableIamBindingCommands(
      'gcloud projects \\\n  add-iam-policy-binding \\\n  veyviz-staging',
    ),
    ['veyviz-staging'],
  );
  // POWERSHELL. This repository is operated from PowerShell, so a backtick
  // continuation is the likelier paste of the two, and it walked straight past a
  // matcher that only knew about the POSIX backslash.
  assert.deepEqual(
    pasteableIamBindingCommands('gcloud projects `\n  add-iam-policy-binding `\n  veyviz-staging'),
    ['veyviz-staging'],
  );
  // A global flag between the verb words. `gcloud --quiet projects add-...` is an
  // ordinary way to write this in a script.
  assert.deepEqual(
    pasteableIamBindingCommands('gcloud --quiet projects add-iam-policy-binding veyviz-staging'),
    ['veyviz-staging'],
  );
  assert.deepEqual(
    pasteableIamBindingCommands(
      'gcloud --project=x --verbosity=none projects remove-iam-policy-binding veyviz-staging',
    ),
    ['veyviz-staging'],
  );
  // ...and a flag must never be reported AS the project.
  assert.deepEqual(
    pasteableIamBindingCommands('gcloud projects add-iam-policy-binding --help'),
    [],
  );
  // THE WINDOWS EXECUTABLE. This file already knows the binary is `gcloud.cmd` -
  // collectLive spawns it by that name - and the matcher did not, while the comment
  // above it claimed "every pasteable command". On the platform this repository is
  // actually operated from, that is the likeliest paste of all.
  assert.deepEqual(
    pasteableIamBindingCommands('gcloud.cmd projects add-iam-policy-binding veyviz-staging'),
    ['veyviz-staging'],
  );
  assert.deepEqual(
    pasteableIamBindingCommands('gcloud.exe projects remove-iam-policy-binding veyviz-staging'),
    ['veyviz-staging'],
  );
});

// DELETED 2026-08-14: `both record rules are proven on fixtures, not only on the
// record as it stands`. It claimed to prove the project rule and the command rule on
// fixtures and did neither - it parsed two constants with a THIRD local copy of each
// regex, so hard-coding declaredPushProject to 'veyviz-staging' or breaking the
// exported matcher left it green. Not a hole in coverage: the project rule is
// covered by the two record assertions above plus mutations that edit the record and
// the .tf, and the command rule by the fixture test above, which calls the shipped
// function. It was a test claiming evidence it did not provide, which is the exact
// thing this session has been counting - the fourteenth instance - and the honest
// close is to delete it rather than let the claim stand.
