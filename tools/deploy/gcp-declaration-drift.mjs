#!/usr/bin/env node
// What the live GCP project actually has, against what Terraform actually declares.
//
// WHY THIS EXISTS. Step zero of rebuilding veyviz-staging from the committed
// repository is knowing what the repository does NOT describe. Measured on
// 2026-08-14 the answer was: 64 enabled APIs against 17 declared, 40 project IAM
// bindings against 13, and 53 service accounts against 49. Most of that gap is
// Google's own doing - service agents it creates, APIs it turns on for every
// project or as a dependency of one we asked for - and declaring all of it would
// make every future plan noisier while buying nothing.
//
// SO THIS REPORTS, IT DOES NOT FAIL. Deliberate, and the reason is written here
// rather than left to be re-derived: a gate that reddens on day one over 40
// pre-existing differences gets switched off within a week, and then it is worth
// less than nothing because its silence reads as agreement. Report first, let the
// difference be a diff rather than a wall, and pass --fail-on-drift once somebody
// has actually decided what the residue should be.
//
// ONE DIRECTION IS ALWAYS SERIOUS AND IS CALLED OUT SEPARATELY: `missing` means
// Terraform believes it manages something that is not in the project any more.
// That is state drift, not undeclared infrastructure, and it breaks apply.
//
// WHAT IT NEEDS TO RUN, said plainly because an undocumented prerequisite is how a
// gate quietly stops running: gcloud authenticated against the project, AND a
// Terraform state it can read. By default it gets the state by running
// `terraform show -json` in deploy/terraform/envs/prod, which requires that root to
// be initialised against the veyviz-staging backend and credentials with read
// access to its state bucket. THIS IS NOT AVAILABLE IN CI, and it is not available
// to a developer without deploy access - so both inputs can be handed over as
// files instead, and the comparison itself needs neither.
//
// Usage:
//   node tools/deploy/gcp-declaration-drift.mjs --project veyviz-staging
//   node tools/deploy/gcp-declaration-drift.mjs --project veyviz-staging --json
//   node tools/deploy/gcp-declaration-drift.mjs --project veyviz-staging --state state.json
//   node tools/deploy/gcp-declaration-drift.mjs --live live.json --state state.json
//
// The comparison is a pure function over two snapshots so it is testable without a
// network; only the collectors shell out. That is what the test suite exercises.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_TERRAFORM_ROOT = path.join(repoRoot, 'deploy', 'terraform', 'envs', 'prod');

// Services Google turns on for every project, plus the ones it turns on ITSELF as a
// dependency of a service we do declare (GKE pulls containerfilesystem and
// containerregistry; Firebase pulls its own family, App Engine, Testing and
// identity). Declaring these buys nothing: Terraform cannot stop Google enabling
// them and re-declaring them only lengthens every plan.
//
// This list is evidence, not taste - every entry was observed enabled on
// veyviz-staging on 2026-08-14 with no Terraform resource anywhere claiming it.
// Anything NOT here and not declared is what the report asks a human to look at.
export const GOOGLE_DEFAULT_SERVICES = Object.freeze([
  'analyticshub.googleapis.com',
  'appengine.googleapis.com',
  'autoscaling.googleapis.com',
  'bigquery.googleapis.com',
  'bigqueryconnection.googleapis.com',
  'bigquerydatapolicy.googleapis.com',
  'bigquerydatatransfer.googleapis.com',
  'bigquerymigration.googleapis.com',
  'bigqueryreservation.googleapis.com',
  'bigquerystorage.googleapis.com',
  'cloudapis.googleapis.com',
  'cloudbilling.googleapis.com',
  'cloudquotas.googleapis.com',
  'cloudresourcemanager.googleapis.com',
  'containerfilesystem.googleapis.com',
  'containerregistry.googleapis.com',
  'dataform.googleapis.com',
  'dataplex.googleapis.com',
  'datastore.googleapis.com',
  'deploymentmanager.googleapis.com',
  'fcmregistrations.googleapis.com',
  'firebaseappdistribution.googleapis.com',
  'firebasehosting.googleapis.com',
  'firebaseremoteconfig.googleapis.com',
  'firebaseremoteconfigrealtime.googleapis.com',
  'firebaserules.googleapis.com',
  'iamcredentials.googleapis.com',
  'identitytoolkit.googleapis.com',
  'oslogin.googleapis.com',
  'runtimeconfig.googleapis.com',
  'securetoken.googleapis.com',
  'servicemanagement.googleapis.com',
  'serviceusage.googleapis.com',
  'sql-component.googleapis.com',
  'storage-api.googleapis.com',
  'storage-component.googleapis.com',
  'telemetry.googleapis.com',
  'testing.googleapis.com',
]);

// Principals Google creates and binds by itself. A service agent is not
// infrastructure we own, and a Terraform resource for one would be adopted at
// best and fought at worst.
//
// A service agent's DOMAIN PROJECT is what identifies it, not its name shape, and
// two wrong anchors were tried before this one:
//
//   1. the name shape alone. Anyone can create `service-123@<our project>`, and it
//      was filed away as Google's, unreported, forever.
//   2. "any project that is not ours". A custom account is
//      NAME@PROJECT_ID.iam.gserviceaccount.com, so a user-created
//      `service-123@some-other-project` bound on staging matched the shape, lived in
//      a foreign project, and slipped through the same gap one step out. FOREIGN
//      DOES NOT IMPLY GOOGLE-OWNED.
//
// So the anchor is the Google-owned domain itself. Every fixed entry below was
// observed live on veyviz-staging on 2026-08-14; `gcp-sa-*` is the modern naming
// Google uses for new agents, and the rest are the legacy per-product ones.
//
// THIS LIST ROTS, AND IT ROTS SAFELY - which is why it is preferable to "not ours".
// A Google agent domain that is not here is REPORTED as undeclared drift: noise in
// a report-only tool, not a hiding place. The failure direction of the previous
// anchor was the opposite one.
//
// firebase-adminsdk IS issued by Google inside our own project, so it keeps its own
// pattern rather than being caught by the domain rule.
const GOOGLE_AGENT_DOMAIN =
  /^(?:gcp-sa-[a-z0-9-]+|compute-system|container-engine-robot|containerregistry|container-analysis|cloud-filer|cloud-redis|service-networking|firebase-rules|gkebackup|cloudservices|cloudbuild|developer|appspot|system|dataflow-service-producer-prod|serverless-robot-prod|sourcerepo-service-accounts)$/;

const GOOGLE_MANAGED_PRINCIPAL_PATTERNS = Object.freeze([
  { pattern: /^service-\d+@([a-z0-9-]+)\.iam\.gserviceaccount\.com$/, googleDomain: true },
  { pattern: /^service-\d+@([a-z0-9-]+)\.gserviceaccount\.com$/, googleDomain: true },
  { pattern: /^\d+@([a-z0-9-]+)\.gserviceaccount\.com$/, googleDomain: true },
  { pattern: /^\d+-compute@([a-z0-9-]+)\.gserviceaccount\.com$/, googleDomain: true },
  { pattern: /^[a-z0-9-]+@appspot\.gserviceaccount\.com$/ },
]);

// The Firebase admin SDK account, which Google issues INSIDE the project when
// Firebase is added. It gets an exemption because it is genuinely Google's, and the
// exemption is a LITERAL LOCAL PART rather than the `firebase-adminsdk-` prefix.
//
// Twice narrowed and twice still wrong: the prefix matched in any project, then in
// our own project but for any suffix - so `firebase-adminsdk-fake@veyviz-staging`
// was excluded as Google's, which is a hiding place anyone could build. The suffix
// is a random five characters Google picks per project and it cannot be told from a
// hand-picked one by pattern, so the only honest rule is the account we measured.
//
// Rots safely: if Google ever issues a different suffix here, that account is
// REPORTED as undeclared drift. Noise in a report-only tool, which is the direction
// every classification rule in this file is tuned to fail in.
const FIREBASE_ADMIN_SDK_ACCOUNT = 'firebase-adminsdk-fbsvc'; // measured on veyviz-staging, 2026-08-14

export function isGoogleManagedPrincipal(email, project) {
  const bare = String(email).replace(/^(serviceAccount|user|group|domain):/, '');
  // An unknown audited project cannot confirm in-project ownership, so it is not
  // Google's. Refusing to classify is the reportable direction; assuming is the
  // hiding one.
  if (project && bare === `${FIREBASE_ADMIN_SDK_ACCOUNT}@${project}.iam.gserviceaccount.com`) {
    return true;
  }
  return GOOGLE_MANAGED_PRINCIPAL_PATTERNS.some(({ pattern, googleDomain }) => {
    const match = pattern.exec(bare);
    if (!match) return false;
    return !googleDomain || (match[1] !== project && GOOGLE_AGENT_DOMAIN.test(match[1]));
  });
}

// Every pasteable `gcloud projects add|remove-iam-policy-binding`, whatever project
// it names. Exported so the record assertion and its fixtures run the SAME code -
// the previous fixture carried its own copy of this regex, so breaking the live
// matcher left it green, which is a test asserting against a duplicate of the rule
// rather than the rule.
//
// The separator is whitespace, a POSIX backslash continuation, OR A POWERSHELL
// BACKTICK. This repository is operated from PowerShell, so the backtick form is the
// likelier paste of the two, and a matcher that knew only the backslash was still
// calling itself "every pasteable command". Global flags are allowed between the
// words, because `gcloud --quiet projects add-...` is ordinary in a script. The
// captured project may not start with `-`, or `add-iam-policy-binding --help`
// reports `--help` as a project id.
const SEPARATOR = '[\\s\\\\`]+';
const GLOBAL_FLAGS = `(?:--?[^\\s\\\\\`]+${SEPARATOR})*`;
// `gcloud.cmd` / `gcloud.exe`, because this file spawns exactly that name on Windows
// (see the collector below) and the repository is operated from PowerShell. A
// matcher that misses the binary its own module calls is not "every pasteable
// command", however many separators it understands.
const IAM_BINDING_COMMAND = new RegExp(
  `gcloud(?:\\.cmd|\\.exe)?${SEPARATOR}${GLOBAL_FLAGS}projects${SEPARATOR}${GLOBAL_FLAGS}` +
    `(?:add|remove)-iam-policy-binding${SEPARATOR}${GLOBAL_FLAGS}([^\\s\\\\\`-][^\\s\\\\\`]*)`,
  'g',
);

export function pasteableIamBindingCommands(text) {
  return [...String(text).matchAll(IAM_BINDING_COMMAND)].map((match) => match[1]);
}

function bucket(live, declared, isExpected) {
  const liveSet = [...new Set(live)].sort();
  const declaredSet = [...new Set(declared)].sort();
  const undeclared = liveSet.filter((item) => !declaredSet.includes(item));
  return {
    declared: declaredSet.length,
    live: liveSet.length,
    // Live, not declared, and not something Google put there.
    undeclared: undeclared.filter((item) => !isExpected(item)),
    // Live, not declared, but Google's own. Counted so the report shows what it
    // set aside rather than quietly shrinking the number.
    googleManaged: undeclared.filter((item) => isExpected(item)),
    // Declared but NOT live. This direction is always a problem.
    missing: declaredSet.filter((item) => !liveSet.includes(item)),
  };
}

export function compareDeclarations({ live, declared, project }) {
  return {
    services: bucket(live.services ?? [], declared.services ?? [], (service) =>
      GOOGLE_DEFAULT_SERVICES.includes(service),
    ),
    iamMembers: bucket(
      (live.iamMembers ?? []).map(formatBinding),
      (declared.iamMembers ?? []).map(formatBinding),
      (binding) => isGoogleManagedPrincipal(binding.split(/\s+/).pop(), project),
    ),
    serviceAccounts: bucket(live.serviceAccounts ?? [], declared.serviceAccounts ?? [], (email) =>
      isGoogleManagedPrincipal(email, project),
    ),
  };
}

function formatBinding(binding) {
  return typeof binding === 'string' ? binding : `${binding.role} ${binding.member}`;
}

// --- collectors -------------------------------------------------------------

// gcloud on Windows is a .cmd, and Node refuses to execFile a .cmd without a shell
// (EINVAL, since the argument-injection fix). Going through the shell means the
// `--format=value(...)` parentheses have to be quoted or cmd.exe eats them, and it
// means an unquoted project id would be an injection point - hence assertProjectId.
function gcloud(args) {
  const windows = process.platform === 'win32';
  const quoted = args.map((arg) => (/^[\w.=/:-]+$/.test(arg) ? arg : `"${arg}"`));
  // On Windows the whole command goes in as one string rather than file + args:
  // args + shell:true is deprecated (DEP0190) precisely because it concatenates
  // without escaping, which is what we are doing here deliberately and visibly.
  const [file, rest] = windows ? [`gcloud.cmd ${quoted.join(' ')}`, []] : ['gcloud', args];
  return execFileSync(file, rest, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: windows,
  })
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function assertProjectId(project) {
  // Google's own rule. Enforced because this value reaches a shell on Windows.
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(String(project))) {
    throw new Error(`not a GCP project id: ${project}`);
  }
  return project;
}

export function collectLive(project) {
  assertProjectId(project);
  return {
    services: gcloud([
      'services',
      'list',
      '--enabled',
      `--project=${project}`,
      '--format=value(config.name)',
    ]),
    iamMembers: gcloud([
      'projects',
      'get-iam-policy',
      project,
      '--flatten=bindings[].members',
      '--format=value(bindings.role,bindings.members)',
    ]).map((line) => line.replace(/\s+/, ' ')),
    serviceAccounts: gcloud([
      'iam',
      'service-accounts',
      'list',
      `--project=${project}`,
      '--format=value(email)',
    ]),
  };
}

// Accepts either `terraform show -json` (applied state, under `values`) or
// `terraform show -json <planfile>` (what the CONFIG declares, under
// `planned_values`). The difference matters: state answers "what does the deploy
// manage today", the plan answers "what would a rebuild from this repository
// produce" - which is the question this whole file exists for. Plan wins when both
// are present, because a plan file always carries the state's values too.
export function declaredFromState(stateJson) {
  // REFUSE an empty state rather than reporting it. `terraform show -json` in a root
  // that was never initialised exits 0 and prints a document with no `values` at
  // all, and without this the tool cheerfully reported "declared 0, undeclared 26"
  // - a maximally alarming answer that is entirely an artifact of not having read
  // anything. Found by pointing --terraform-root at the wrong directory while
  // testing the error path added for exactly this class of problem.
  if (!stateJson?.planned_values?.root_module && !stateJson?.values?.root_module) {
    throw new Error(
      'the Terraform state carries no root module, so nothing is declared and every live ' +
        'object would be reported as drift. That is an uninitialised or wrong root, not a ' +
        'clean project. Point --terraform-root at an initialised root, or pass --state with ' +
        'a real `terraform show -json` snapshot.',
    );
  }
  const resources = [];
  const walk = (module) => {
    for (const resource of module.resources ?? []) resources.push(resource);
    for (const child of module.child_modules ?? []) walk(child);
  };
  walk(stateJson.planned_values?.root_module ?? stateJson.values?.root_module);

  const of = (type) => resources.filter((resource) => resource.type === type);
  return {
    services: of('google_project_service').map((resource) => resource.values.service),
    iamMembers: of('google_project_iam_member').map(
      (resource) => `${resource.values.role} ${resource.values.member}`,
    ),
    serviceAccounts: of('google_service_account').map((resource) => resource.values.email),
  };
}

// PREREQUISITE, and it is the one an undocumented gate dies of: `terraform show`
// reads the REMOTE state, so this path needs the envs/prod root already initialised
// against the veyviz-staging backend AND credentials that can read
// gs://veyviz-tfstate-veyviz-staging. Neither is true in CI or on a laptop without
// deploy access. That is why --state exists, and why the failure below names it
// instead of surfacing terraform's own message about a backend.
function readTerraformState(terraformRoot) {
  try {
    const raw = execFileSync(
      process.platform === 'win32' ? 'terraform.exe' : 'terraform',
      ['-chdir=' + terraformRoot, 'show', '-json'],
      { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `could not read Terraform state from ${terraformRoot}. This needs the root ` +
        'initialised against the veyviz-staging backend and credentials that can read its ' +
        'state bucket. Without those, hand it a snapshot instead:\n' +
        `  terraform -chdir=${terraformRoot} show -json > state.json\n` +
        '  node tools/deploy/gcp-declaration-drift.mjs --project <project> --state state.json\n' +
        `underlying error: ${error.message}`,
      { cause: error },
    );
  }
}

// --- CLI --------------------------------------------------------------------

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    if (key === 'json' || key === 'fail-on-drift') args[key] = true;
    else args[key] = argv[++index];
  }
  return args;
}

function render(report) {
  const rows = [
    ['API services', report.services],
    ['project IAM', report.iamMembers],
    ['service accounts', report.serviceAccounts],
  ];
  const lines = [];
  for (const [label, result] of rows) {
    lines.push(
      `${label.padEnd(18)} declared ${String(result.declared).padStart(3)}   live ${String(
        result.live,
      ).padStart(3)}   undeclared ${String(result.undeclared.length).padStart(3)}` +
        `   google-managed ${String(result.googleManaged.length).padStart(3)}` +
        `   MISSING ${String(result.missing.length).padStart(3)}`,
    );
  }
  for (const [label, result] of rows) {
    if (result.undeclared.length) {
      lines.push('', `${label}: live, declared by no Terraform resource -`);
      for (const item of result.undeclared) lines.push(`  + ${item}`);
    }
    if (result.missing.length) {
      lines.push('', `${label}: DECLARED BUT NOT LIVE - Terraform state is wrong here -`);
      for (const item of result.missing) lines.push(`  - ${item}`);
    }
  }
  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const project = assertProjectId(args.project ?? 'veyviz-staging');
  const live = args.live ? JSON.parse(readFileSync(args.live, 'utf8')) : collectLive(project);
  const stateJson = args.state
    ? JSON.parse(readFileSync(args.state, 'utf8'))
    : readTerraformState(args['terraform-root'] ?? DEFAULT_TERRAFORM_ROOT);
  const report = compareDeclarations({ live, declared: declaredFromState(stateJson), project });

  process.stdout.write(args.json ? `${JSON.stringify(report, null, 2)}\n` : `${render(report)}\n`);

  const drifted =
    report.services.undeclared.length +
    report.iamMembers.undeclared.length +
    report.serviceAccounts.undeclared.length +
    report.services.missing.length +
    report.iamMembers.missing.length +
    report.serviceAccounts.missing.length;
  if (args['fail-on-drift'] && drifted > 0) process.exitCode = 1;
}

// pathToFileURL, not a `file://` template: on Windows argv[1] is `E:\vw\...` and a
// hand-built URL never equals import.meta.url, so the CLI would silently do nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
