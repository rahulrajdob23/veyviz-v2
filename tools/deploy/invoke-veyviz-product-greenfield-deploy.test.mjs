import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  symlinkSync,
  realpathSync,
  lstatSync,
  unlinkSync,
  existsSync,
} from 'node:fs';
import crypto from 'node:crypto';
import yaml from 'js-yaml';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { HELD_OPERATION_BUDGET, assertHeldReportsOperationBudget } from './topology-analytics-component-reuse.mjs';
import { renderGreenfieldTargetProfile } from './render-greenfield-target-profile.mjs';
import {
  unsignedNativeOrigins,
  assertUnsignedIteration,
  chartFiles,
  checkCustody,
  assertAdminManifests,
  resourceHash,
  resources,
  checkSelectedCustody,
  assertHistoricalRenditions,
  selectedImageValues,
  assertSelectedResourceCopies,
  selectionControlFiles,
  preservedPublicFields,
  selectedPreservationValues,
  reviewedBaselineCopies,
  retiredBootstrapKeys,
  assertBootstrapRetirement,
  assertInitializedAuthObservation,
  assertLoopbackAuthTransport,
  initializedAuthBodyName,
  heldTailscaleValues,
  assertControlHashInventory,
  assertGatewayFollowupBaseline,
  assertGatewayHookRuns,
  assertOperationsBootstrapAddition,
  operationsAdditionEntry,
  writePrivateRuntimeDiagnostic,
  checkRenderArguments,
  readReviewedRuntimeRenderArguments,
  liveRelease,
  qualifyGatewayNativeOrigin,
  assertRuntimeAdmissionReceipt,
  nativeRuntimeParentIdentity,
  assertNativeRuntimeParentIdentity,
  assertAdmittedDeploymentStatus,
  assertAdmittedHookRuns,
  assertRetainedTailscaleHealth,
} from './assert-reviewed-runtime-custody.mjs';
import {
  GATEWAY_BASE_SOURCE,
  gatewayControlFiles,
  proveGatewaySourceDelta,
  resolveGatewayComponentBuild,
} from './gateway-component-reuse.mjs';

const scriptPath = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1';
const runbookPath = 'docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md';
const source = readFileSync(scriptPath, 'utf8');
const runbook = readFileSync(runbookPath, 'utf8');

test('frozen actual IAM packet maps only into the exact schema 6 successor', (t) => {
  const inputPath = process.env.VEYVIZ_FROZEN_IAM_CONTRACT;
  if (!inputPath) return t.skip('Requires the consumed actual IAM packet/native metadata contract');
  const directory = mkdtempSync(path.join(tmpdir(), 'frozen-iam-contract-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const script = path.join(directory, 'check.ps1');
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  writeFileSync(
    script,
    [
      "$ErrorActionPreference='Stop'",
      `$sourcePath=${quote(path.resolve(scriptPath))}`,
      '$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($sourcePath,[ref]$tokens,[ref]$errors)',
      "if($errors.Count){throw 'source syntax error'}",
      "foreach($name in @('Get-SigningContinuationHash','ConvertTo-SigningContinuationCanonicalJson','Get-SigningContinuationFinalCandidate','Get-SigningContinuationImportedSelection')){$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $name);Set-Item -LiteralPath ('Function:'+$name) -Value $fn[0].Body.GetScriptBlock()}",
      `$inputs=Get-Content -LiteralPath ${quote(inputPath)} -Raw|ConvertFrom-Json`,
      '$rows=@();foreach($case in $inputs.cases){$c=Get-Content -LiteralPath $case.continuation.path -Raw|ConvertFrom-Json;$failure=$null;$admitted=$false;try{$p=Get-SigningContinuationImportedSelection $c $case.job;$admitted=$p.kind -ceq "one-native-IAM-signing-root-review" -and $p.importedSelectionSchema -eq 1}catch{$failure=$_.Exception.Message};$rows+=@{name=$case.name;admitted=$admitted;failure=$failure}};$rows|ConvertTo-Json -Compress',
    ].join('\n'),
  );
  const result = spawnSync('pwsh', ['-NoProfile', '-File', script], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120000,
  });
  assert.equal(result.status, 0, result.stderr);
  for (const row of JSON.parse(result.stdout)) {
    if (row.name === 'actualContract') {
      assert.equal(row.failure, null);
      assert.equal(row.admitted, true);
    } else {
      assert(row.failure, row.name);
      assert.equal(row.admitted, false);
    }
  }
});
const stagingWrapperPath = 'tools/deploy/invoke-veyviz-staging-deploy.ps1';
const operatorRealmRunbookPath = 'docs/operations/operator-realm-bootstrap.md';

const requiredRuntimeSecrets = [
  'veyviz-product-premium-cell-alerts-aisensy-api-campaign-key',
  'veyviz-product-premium-cell-alerts-meta-phone-number-id',
  'veyviz-product-premium-cell-alerts-meta-whatsapp-token',
  'veyviz-product-premium-cell-alerts-smtp-password',
  'veyviz-product-premium-cell-keycloak-smtp-password',
  'veyviz-product-premium-cell-reports-smtp-pass',
  'veyviz-product-premium-cell-reports-smtp-user',
];
const optionalRuntimeSecrets = [
  'veyviz-product-premium-cell-alerts-twilio-auth-token',
  'veyviz-product-premium-cell-forensics-processor-bearer-token',
  'veyviz-product-premium-cell-reports-summary-llm-api-key',
];

function privateConfig(overrides = {}) {
  return {
    tailscale: {
      clientId: 'ts-client-value-must-not-print',
      clientSecret: 'ts-secret-value-must-not-print',
    },
    runtimeSecretValueOverrides: Object.fromEntries(
      [...requiredRuntimeSecrets, ...optionalRuntimeSecrets].map((name) => [
        name,
        `${name}-value-must-not-print`,
      ]),
    ),
    ...overrides,
  };
}

function flatPrivateConfig() {
  return {
    _tailscaleOAuthClientId: 'ts-client-value-must-not-print',
    _tailscaleOAuthClientSecret: 'ts-secret-value-must-not-print',
    ...Object.fromEntries(
      [...requiredRuntimeSecrets, ...optionalRuntimeSecrets].map((name) => [
        name,
        `${name}-value-must-not-print`,
      ]),
    ),
  };
}

function runScript(args, config) {
  const dir = mkdtempSync(path.join(tmpdir(), 'veyviz-product-greenfield-'));
  const configPath = path.join(dir, 'private.json');
  if (config) writeFileSync(configPath, JSON.stringify(config), 'utf8');
  try {
    return spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptPath,
        ...args.map((arg) => arg.replace('<PRIVATE_CONFIG>', configPath)),
      ],
      { encoding: 'utf8' },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Drives the STAGING WRAPPER, which is what an operator types. runScript above spawns the
// orchestrator underneath it and passes -EnvironmentName, which the wrapper refuses outright â€” so
// it could never have exercised the documented command.
function runStagingWrapper(args, config) {
  const dir = mkdtempSync(path.join(tmpdir(), 'veyviz-staging-wrapper-'));
  const configPath = path.join(dir, 'private.json');
  if (config) writeFileSync(configPath, JSON.stringify(config), 'utf8');
  try {
    return spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        stagingWrapperPath,
        ...args.map((arg) => arg.replace('<PRIVATE_CONFIG>', configPath)),
      ],
      { encoding: 'utf8' },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The powershell block the operator-realm runbook tells an operator to type, as tokens. */
function documentedBootstrapCommand() {
  const text = readFileSync(operatorRealmRunbookPath, 'utf8');
  const fence = '```powershell';
  const start = text.indexOf(fence);
  assert.notEqual(start, -1, 'the operator-realm runbook must document a powershell invocation');
  const end = text.indexOf('```', start + fence.length);
  assert.notEqual(end, -1, 'the documented powershell block is unterminated');
  // Split on whitespace and drop PowerShell's backtick line-continuations, which become bare
  // tokens. No regex over the fence itself: this is read by a gate, and a gate whose own parser
  // is fragile is a gate that fails for reasons unrelated to what it checks.
  return text
    .slice(start + fence.length, end)
    .split(/\s+/u)
    .filter((token) => token && token !== '`');
}

test('the documented bootstrap command is one an operator can actually run', () => {
  const tokens = documentedBootstrapCommand();
  assert.equal(tokens[0], './tools/deploy/invoke-veyviz-staging-deploy.ps1');

  // -RunId IS THE DEFECT. Runtime reuses a completed Builds phase's RunId to find that run's
  // Cloud Build evidence and image digests; omitting it mints a fresh UTC timestamp naming a
  // directory nothing wrote, and the run stops at Assert-Artifact before Helm. A dry run cannot
  // catch it â€” Assert-Artifact returns early under -preview â€” so it is pinned on the DOCUMENT.
  for (const required of [
    '-RunId',
    '-PrivateConfigPath',
    '-OperatorRealmBootstrapAdminEmail',
    '-Phase',
  ]) {
    assert.ok(tokens.includes(required), `the documented command omits ${required}`);
  }
  assert.equal(tokens[tokens.indexOf('-Phase') + 1], 'Runtime');
  // The wrapper pins the environment and refuses this outright; documenting it would hand an
  // operator a command that throws on its first line.
  assert.ok(!tokens.includes('-EnvironmentName'), 'the wrapper refuses -EnvironmentName');

  // AND IT RUNS. -Execute swapped for -DryRun, which is the ceiling of what is provable here and
  // is stated rather than glossed: this proves the invocation SHAPE survives the wrapper and
  // Preflight and reaches helm with both overrides. It does NOT prove an executable sequence,
  // because artifact validation returns early under preview.
  const args = tokens
    .slice(1)
    .map((token) => (token === '-Execute' ? '-DryRun' : token))
    .map((token) =>
      token === 'C:/secure/veyviz-staging-greenfield.private.json' ? '<PRIVATE_CONFIG>' : token,
    );
  const run = runStagingWrapper(args, stagingPrivateConfig());
  const output = `${run.stdout}
${run.stderr}`;
  assert.equal(run.status, 0, output);
  assert.match(output, /--set operatorRealmBootstrap\.enabled=true/u);
  assert.match(output, /--set-string operatorRealmBootstrap\.adminEmail=/u);
});

test('orchestrator fixes the target and preserves the required stage order', () => {
  assert.match(source, /\$project = 'veyviz-product'/);
  assert.match(source, /\$cluster = 'veyviz-product-gke-asia-south1'/);
  assert.match(source, /\$namespace = 'veyviz-product'/);
  assert.match(source, /backend-veyviz-product\.hcl/);
  assert.match(source, /veyviz-product\.premium-shared-cost\.tfvars\.json/);

  const stageOffsets = [
    "'BootstrapState'",
    "'Foundation'",
    "'Builds'",
    "'Runtime'",
    "'Edge'",
    "'Dns'",
    "'Certificates'",
    "'Proof'",
  ].map((stage) => source.indexOf(stage, source.indexOf('$phaseOrder =')));
  assert.deepEqual(
    stageOffsets,
    [...stageOffsets].sort((a, b) => a - b),
  );
  assert.ok(stageOffsets.every((offset) => offset >= 0));
});

test('greenfield provenance is bound to the current repository and complete declarative inputs', () => {
  assert.match(source, /https:\/\/github\.com\/accumenbridge\/veyviz-mobile-app-v2\.git/);
  assert.doesNotMatch(source, /veyviz_Phase2_k8s_tenant_provision_flow/);
  assert.match(source, /deploy\\terraform\\bootstrap-state/);
  assert.match(source, /-SourceUri \$buildSource\.remoteUrl/);
  const signing = readFileSync('cloudbuild.sign-image.yaml', 'utf8');
  assert.match(
    signing,
    /_SOURCE_URI: https:\/\/github\.com\/accumenbridge\/veyviz-mobile-app-v2\.git/,
  );
  assert.match(signing, /reproducible: false/);
  assert.doesNotMatch(signing, /reproducible: true/);
});

test('portable target drives project creation and state bootstrap without fixed product names', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'veyviz-portable-target-'));
  try {
    const profile = await renderGreenfieldTargetProfile({
      config: {
        projectId: 'customer-vision-prod',
        region: 'us-central1',
        baseDomain: 'vision.example.org',
        managedZone: 'vision-prod',
        operatorIamMember: 'group:platform@example.org',
        tailnetDomain: 'tailcustomer.ts.net',
        projectName: 'Customer Vision Prod',
        billingAccountId: 'ABCDEF-123456-7890AB',
        organizationId: '123456789012',
      },
      outputDirectory: directory,
    });
    const result = runScript([
      '-Phase',
      'BootstrapProject',
      '-DryRun',
      '-TargetProfilePath',
      path.join(directory, 'target-profile.json'),
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /project=customer-vision-prod region=us-central1/);
    assert.match(result.stdout, /PHASE BootstrapProject/);
    assert.match(result.stdout, /bootstrap-project plan/);
    assert.match(result.stdout, new RegExp(profile.projectBootstrapTfvarsPath.replace('.', '\\.')));
    assert.doesNotMatch(result.stdout, /veyviz-tfstate-veyviz-product/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a committed environment retargets every derived name away from veyviz-product', () => {
  const secretPrefix = 'veyviz-staging-premium-cell';
  const result = runScript(
    [
      '-Phase',
      'All',
      '-DryRun',
      '-RunId',
      'environment-name-test',
      '-EnvironmentName',
      'veyviz-staging',
      '-PrivateConfigPath',
      '<PRIVATE_CONFIG>',
    ],
    {
      _tailscaleOAuthClientId: 'ts-client-value-must-not-print',
      _tailscaleOAuthClientSecret: 'ts-secret-value-must-not-print',
      ...Object.fromEntries(
        requiredRuntimeSecrets
          .map((name) => name.replace('veyviz-product-premium-cell', secretPrefix))
          .map((name) => [name, `${name}-value-must-not-print`]),
      ),
    },
  );

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const output = result.stdout;
  assert.match(
    output,
    /Target: project=veyviz-staging region=asia-south1 cluster=veyviz-staging-gke-asia-south1 namespace=veyviz-staging release=veyviz-staging/,
  );
  assert.match(output, /asia-south1-docker\.pkg\.dev\/veyviz-staging\/veyviz/);
  assert.match(output, /bucket_name=veyviz-tfstate-veyviz-staging/);
  assert.match(
    output,
    /deploy\\config\\tenants\\veyviz-staging\.premium-shared-cost\.tfvars\.json/,
  );
  assert.match(output, /deploy\\helm\\veyviz-hub\\veyviz-staging-premium-shared-cost\.yaml/);
  assert.match(output, /veyviz-staging-release-build@veyviz-staging\.iam\.gserviceaccount\.com/);
  assert.match(output, /gs:\/\/veyviz-staging-cloudbuild-release-source\/source/);
  assert.match(output, /staging\.veyviz\.com and ingest-staging\.veyviz\.com/);
  // The backend file the environment renderer generates, not backend-veyviz-product.hcl.
  assert.ok(
    readFileSync('deploy/terraform/envs/prod/backend-veyviz-staging.hcl', 'utf8').length > 0,
  );
  // Preflight must re-check the generated inputs instead of validating veyviz-product.
  assert.match(
    output,
    /render-greenfield-target-profile\.mjs --environments --check --env veyviz-staging/,
  );
  assert.doesNotMatch(output, /validate-veyviz-product-greenfield-config\.mjs/);
  // Nothing about the default approved target may survive an environment run.
  assert.doesNotMatch(output, /veyviz-product/);
  assert.doesNotMatch(output, /value-must-not-print/);
});

test('the environment secret prefix follows the target, so product secret names are refused', () => {
  const environmentArgs = [
    '-Phase',
    'Runtime',
    '-DryRun',
    '-RunId',
    'environment-secret-prefix-test',
    '-EnvironmentName',
    'veyviz-staging',
    '-PrivateConfigPath',
    '<PRIVATE_CONFIG>',
  ];

  // The documented nested shape names the secrets explicitly, so copying the
  // runbook's veyviz-product prefix onto staging is rejected by name.
  const nested = runScript(environmentArgs, privateConfig());
  assert.notEqual(nested.status, 0);
  assert.match(
    `${nested.stdout}\n${nested.stderr}`,
    /Private config contains unsupported runtime secret names: veyviz-product-premium-cell-/,
  );

  // The flat shape is filtered by prefix, so the same file yields no overrides at
  // all. That must report the missing required staging secret, not a strict-mode
  // "property 'Name' cannot be found" crash.
  const flat = runScript(environmentArgs, flatPrivateConfig());
  assert.notEqual(flat.status, 0);
  const flatOutput = `${flat.stdout}\n${flat.stderr}`;
  // PowerShell hard-wraps host errors at the console width, so match across it.
  assert.match(
    flatOutput,
    /Private config runtime secret veyviz-staging-premium-cell-[a-z-]+ must be a non-empty,\s+non-placeholder string/,
  );
  assert.doesNotMatch(flatOutput, /cannot be found on this object/);

  for (const result of [nested, flat]) {
    assert.doesNotMatch(result.stdout, /value-must-not-print/);
    assert.doesNotMatch(result.stderr, /value-must-not-print/);
  }
});

test('the two target selectors are mutually exclusive and an unknown environment is named', () => {
  const both = runScript([
    '-Phase',
    'All',
    '-DryRun',
    '-EnvironmentName',
    'veyviz-staging',
    '-TargetProfilePath',
    'does-not-matter.json',
  ]);
  assert.notEqual(both.status, 0);
  assert.match(
    `${both.stdout}\n${both.stderr}`,
    /Choose either -TargetProfilePath[\s\S]*or -EnvironmentName/,
  );

  const unknown = runScript([
    '-Phase',
    'All',
    '-DryRun',
    '-EnvironmentName',
    'veyviz-product-does-not-exist',
  ]);
  assert.notEqual(unknown.status, 0);
  const unknownOutput = `${unknown.stdout}\n${unknown.stderr}`;
  assert.match(unknownOutput, /Unknown environment 'veyviz-product-does-not-exist'/);
  assert.match(unknownOutput, /Available environments:\s*[^\r\n]*veyviz-staging/);
});

test('Terraform credentials can be pinned to the target project and are warned about otherwise', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'veyviz-adc-'));
  try {
    const wrongKey = path.join(dir, 'wrong-project.json');
    writeFileSync(
      wrongKey,
      JSON.stringify({ type: 'service_account', project_id: 'veyviz-product' }),
      'utf8',
    );
    const mismatch = runScript([
      '-Phase',
      'All',
      '-DryRun',
      '-EnvironmentName',
      'veyviz-staging',
      '-GoogleCredentialsPath',
      wrongKey,
    ]);
    assert.notEqual(mismatch.status, 0);
    assert.match(
      `${mismatch.stdout}\n${mismatch.stderr}`,
      /belongs to project veyviz-product but this run targets veyviz-staging/,
    );

    const missing = runScript([
      '-Phase',
      'All',
      '-DryRun',
      '-GoogleCredentialsPath',
      path.join(dir, 'absent.json'),
    ]);
    assert.notEqual(missing.status, 0);
    assert.match(`${missing.stdout}\n${missing.stderr}`, /GoogleCredentialsPath does not exist/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // Terraform reads ADC, not the gcloud active configuration, so an Execute run
  // without a pinned key file has to say so out loud.
  assert.match(source, /\$env:GOOGLE_APPLICATION_CREDENTIALS = \$resolvedGoogleCredentialsPath/);
  assert.match(source, /Write-Warning[\s\S]{0,400}Application Default Credentials/);
  assert.match(source, /Terraform does NOT read the gcloud active/);
  // The base domain for an environment is derived, and only an Execute Certificates
  // run reaches it, so the derivation is pinned here in source rather than observed.
  // It is the registrable parent of hubDomain -- the last two labels -- because
  // verify-greenfield-dns-tls.mjs resolves that zone's authoritative name servers.
  assert.match(
    source,
    /\$environmentBaseDomain = \(\$appLabels\[-2\], \$appLabels\[-1\]\) -join '\.'/,
  );
  // ingestDomain must live inside that same zone, or one delegation check would
  // silently cover only the hub hostname.
  assert.match(source, /is not inside the [\s\S]{0,80}base domain derived from hubDomain/);
  // The old derivation took the longest shared suffix of hubDomain AND ingestDomain,
  // which rejected an environment the spec accepts. It must not come back.
  assert.doesNotMatch(source, /\$sharedLabels/);
});

test('a missing generated input names the render command, not just the path', () => {
  // This check runs before Preflight, so the renderer's own
  // "run pnpm run deploy:profile:render" message is never reached. Without a remedy
  // here an operator sees a bare path and no way to act on it.
  assert.match(source, /Required deployment input is missing/);
  assert.match(source, /is not rendered\. Run: npx pnpm@9\.12\.3 run deploy:profile:render/);
  // Only for the three generated files, and only for an environment target: a missing
  // cloudbuild.images.yaml is not fixed by rendering a profile.
  assert.match(
    source,
    /\$remedy = if \(\$environmentInput -and[\s\S]{0,160}\$backendPath, \$tfvarsPath, \$productValuesPath\) -contains \$requiredPath\)/,
  );
});

test('the orchestrator stays pure ASCII so PowerShell can parse it', () => {
  // PowerShell reads this file as ANSI on the deploy host. A single em-dash in a
  // comment produced six cascading parser errors and a script that could not run at
  // all, which no dry run catches because the file never loads.
  const nonAscii = source.match(/[^\x00-\x7F]/gu) ?? [];
  assert.deepEqual(
    nonAscii,
    [],
    `non-ASCII characters in orchestrator: ${[...new Set(nonAscii)].join(' ')}`,
  );
});

test('runbook documents environment selection and credential pinning', () => {
  assert.match(runbook, /-EnvironmentName/);
  assert.match(runbook, /-GoogleCredentialsPath/);
  assert.match(runbook, /deploy\/config\/environments\/<name>\.json/);
  assert.match(runbook, /--environments --check --env <name>/);
  assert.match(runbook, /Terraform authenticates with \*\*Application Default Credentials\*\*/);
  // The Private input block shows the default target's prefix; it must not read
  // as a constant, or a copied private file fails on unsupported secret names.
  assert.match(runbook, /is the default approved\r?\ntarget's prefix, not a constant/);
  assert.match(runbook, /Private config contains unsupported runtime secret names/);
  assert.match(runbook, /veyviz-staging-premium-cell/);
});

test('orchestrator uses Terraform, Cloud Build, and digest-pinned Helm only', () => {
  assert.match(source, /create_global_edge=\$edgeValue/);
  assert.match(source, /-CreateGlobalEdge \$false/);
  assert.match(source, /-CreateGlobalEdge \$true/);
  assert.match(source, /-PublishMongoServiceUris \$true/);
  assert.match(source, /mongodb_authority_publish_service_uris=\$mongoPublishValue/);
  assert.match(source, /cloudbuild\.images\.yaml/);
  assert.match(source, /cloudbuild\.external-images\.yaml/);
  assert.match(source, /'-parallelism=3'/);
  assert.match(source, /validate-veyviz-product-greenfield-config\.mjs/);
  assert.match(source, /cloud\.admin@veyviz\.com/);
  assert.match(source, /generate-terraform-helm-runtime-values\.mjs/);
  assert.match(source, /'output', '-json', 'helm_media_runtime_values'/);
  assert.match(source, /'--media-input', \$terraformMediaRuntimePath/);
  assert.match(source, /'--target-tfvars', \$tfvarsPath/);
  assert.match(source, /generate-helm-image-values\.mjs/);
  assert.match(source, /generate-tailscale-image-values\.mjs/);
  assert.match(source, /generate-tailscale-runtime-values\.mjs/);
  assert.match(source, /tailscale-image-digests\.values\.yaml/);
  assert.match(source, /tailscale-runtime\.values\.yaml/);
  assert.match(source, /generate-image-signing-manifest\.mjs/);
  assert.match(source, /cloudbuild\.sign-image\.yaml/);
  assert.match(source, /Assert-ReleaseImageSigningEvidence/);
  assert.match(source, /Builds requires a clean committed worktree/);
  assert.match(source, /image-digests\.values\.yaml/);
  assert.match(source, /'upgrade', '--install', 'tailscale-operator'/);
  assert.match(source, /'upgrade', '--install', \$release/);
  assert.match(source, /mongodb\.auth\.phase=bootstrap/);
  assert.match(source, /mongodb\.networkPolicy\.mode=closed/);
  assert.match(source, /mongodb\.auth\.phase=enforced/);
  assert.match(source, /mongodb\.networkPolicy\.mode=clients/);
  assert.match(source, /Get-HelmMongoState/);
  assert.match(source, /\$previousErrorActionPreference = \$ErrorActionPreference/);
  assert.match(
    source,
    /\$ErrorActionPreference = 'Continue'[\s\S]*helm status[\s\S]*\$statusExitCode = \$LASTEXITCODE/,
  );
  assert.match(
    source,
    /finally \{[\s\S]*\$ErrorActionPreference = \$previousErrorActionPreference/,
  );
  assert.match(source, /if \(\$statusExitCode -ne 0\)/);
  // The rollback flag is carried in $atomicArguments so one recovery switch can drop it, but
  // the DEFAULT must still roll back and must still wait. Both halves are pinned: the default
  // value of the variable, and the fact that every upgrade that used to be atomic still
  // spreads it.
  //
  // T4-11: the spelling is `--rollback-on-failure`, not `--atomic`. Measured on helm v4.1.4 -
  // `--atomic` is absent from `helm upgrade --help` and prints "Flag --atomic has been
  // deprecated, use --rollback-on-failure instead". A hidden alias is not a contract.
  assert.match(
    source,
    /\$atomicArguments = if \(\$DisableAtomicRollback\) \{ @\(\) \} else \{ @\('--rollback-on-failure'\) \}/,
  );
  // And the deprecated spelling must not creep back in anywhere in the script. Either quoting
  // style: `@("--atomic")` slipped past the single-quoted-only form.
  assert.doesNotMatch(source, /["']--atomic["']/);

  // `--rollback-on-failure` is helm-4-only, and NOTHING pins the helm version - no setup-helm
  // step in any workflow, no version guard anywhere else in this script. Without this the run
  // would abort with "unknown flag" at the first upgrade on a helm 3 host, roughly forty minutes
  // in, after Builds. Fail in Preflight instead, before anything is built.
  assert.match(source, /function Assert-HelmMajorVersion/);
  assert.match(source, /helm version --template/);
  assert.match(source, /Assert-Tool 'helm'\r?\nAssert-HelmMajorVersion -Minimum 4/);
  // The guard is only worth anything if it refuses; a version it cannot read or parse must not
  // fall through into the run.
  assert.match(source, /if \(\$major -lt \$Minimum\) \{\r?\n\s*throw/);
  assert.match(source, /if \(\$raw -notmatch '\^v\?\(\\d\+\)\\\.'\) \{\r?\n\s*throw/);
  assert.equal((source.match(/\+ \$atomicArguments \+ @\(/gu) ?? []).length, 3);
  assert.match(
    source,
    /\$atomicArguments \+ @\(\r?\n\s*'--wait', '--wait-for-jobs',\r?\n\s*'--timeout', '20m'/,
  );
  assert.match(
    source,
    /\$atomicArguments \+ @\(\r?\n\s*'--wait', '--wait-for-jobs', '--timeout', '30m'/,
  );
  assert.doesNotMatch(source, /\bkubectl\b/i);
  assert.match(source, /detect-turn-tcp-ownership\.mjs/u);
  assert.match(source, /helm' -Arguments @\(\s*'get', 'manifest'/u);
  assert.match(source, /machineIngress\.turnTcpProxy\.standaloneServiceEnabled=false/u);
  assert.match(source, /\$deployedTurnTcpOwnership\.owner -eq 'standalone'/u);
  assert.match(source, /machineIngress\.turnTcpProxy\.reconcileNonce=\$RunId/u);
  assert.match(source, /BootstrapAuthorityStatePath/);
  assert.match(source, /backend-config=path=\$bootstrapAuthorityStatePath/);
  assert.doesNotMatch(source, /(?:^|[\s'"`])docker(?:[\s'"`]|$)/im);
  assert.doesNotMatch(source, /gcloud[^\r\n]*(?:secrets versions access|dns record-sets)/i);
});

test('dry run emits all stages in canonical order without invoking cloud tools', () => {
  const result = runScript(
    [
      '-Phase',
      'All',
      '-DryRun',
      '-RunId',
      'focused-test',
      '-PrivateConfigPath',
      '<PRIVATE_CONFIG>',
    ],
    privateConfig(),
  );

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const output = result.stdout;
  const offsets = [
    'BootstrapState',
    'Foundation',
    'Builds',
    'Runtime',
    'Edge',
    'Dns',
    'Certificates',
    'Proof',
  ].map((stage) => output.indexOf(`PHASE ${stage}`));
  assert.deepEqual(
    offsets,
    [...offsets].sort((a, b) => a - b),
  );
  assert.ok(offsets.every((offset) => offset >= 0));
  // Foundation used to print `create_global_edge=false` here, and that literal is exactly
  // what a rehearsal must NOT show any more: the value is now read off the Terraform state,
  // and a -DryRun initialises no backend and issues no terraform command, so it has no state
  // to read. Printing either constant would rehearse a run this script does not perform.
  assert.match(output, /\[Foundation\] terraform -chdir=\S+ state list/);
  assert.match(output, /\[Foundation\][^\r\n]*create_global_edge=<from-terraform-state>/);
  assert.match(output, /\[Edge\][^\r\n]*create_global_edge=true/);
  assert.doesNotMatch(output, /create_global_edge=false/);
  assert.match(output, /mongodb_authority_publish_service_uris=true/);
  assert.match(output, /cloudbuild\.images\.yaml/);
  assert.match(output, /cloudbuild\.external-images\.yaml/);
  assert.match(output, /helm lint .*veyviz-hub/);
  assert.match(output, /helm template veyviz-product .*veyviz-hub/);
  assert.match(output, /helm upgrade --install veyviz-product .*veyviz-hub/);
  assert.match(output, /mongodb\.auth\.phase=bootstrap/);
  assert.match(output, /mongodb\.networkPolicy\.mode=closed/);
  assert.match(output, /mongodb\.auth\.phase=enforced/);
  assert.match(output, /mongodb\.networkPolicy\.mode=clients/);
  assert.match(
    output,
    /helm upgrade --install veyviz-product[^\r\n]*values\.yaml[^\r\n]*veyviz-product-premium-shared-cost\.yaml[^\r\n]*terraform-runtime\.values\.yaml[^\r\n]*image-digests\.values\.yaml/,
  );
  assert.match(output, /hub\.veyviz\.com and hubingest\.veyviz\.com/);
  assert.match(output, /helm status veyviz-product --namespace veyviz-product --output json/);
  assert.match(output, /write redacted Helm convergence status .*helm-release-status\.json/);
  // Both liveness assertions rehearse rather than run: a dry run holds no cluster
  // credentials, and a 330s sample per release would make -DryRun useless anyway.
  assert.match(output, /helm status tailscale-operator --namespace tailscale --output json/);
  assert.match(
    output,
    /node .*assert-release-workloads-live\.mjs --namespace tailscale --release tailscale-operator --out .*tailscale-workloads-live\.json/,
  );
  assert.match(
    output,
    /node .*assert-release-workloads-live\.mjs --namespace veyviz-product --release veyviz-product --out .*workloads-live\.json/,
  );
  assert.doesNotMatch(output, /value-must-not-print/);
  assert.match(output, /certificate-manager certificates describe/);
  assert.match(output, /product-proof-runner\.mjs --run/);
  assert.match(output, /--base-url=https:\/\/hub\.veyviz\.com/);
  assert.match(output, /--namespace=veyviz-product/);
  assert.match(output, /--allow-mutation-tests --require-complete/);
  assert.doesNotMatch(result.stderr, /value-must-not-print/);
});

test('native selected phases admit Runtime and Signing while retaining custody and full-proof guards', () => {
  const phaseStart = source.indexOf('$phaseOrder = @()');
  const phaseEnd = source.indexOf('if ($DerivedSupportImages', phaseStart);
  const custodyStart = source.indexOf('if ($ReviewedRuntimeCustodyPath -or');
  const custodyEnd = source.indexOf('if (@($selectedPhases).Count -eq 0)', custodyStart);
  assert(
    phaseStart >= 0 && phaseEnd > phaseStart && custodyStart >= 0 && custodyEnd > custodyStart,
  );
  const directory = mkdtempSync(path.join(tmpdir(), 'runtime-phase-guards-'));
  try {
    const cases = [
      { name: 'Runtime', phases: ['Runtime'], allowed: true },
      { name: 'Signing', phases: ['Signing'], allowed: true },
      { name: 'RuntimeCustody', phases: ['Runtime'], custody: true, allowed: true },
      { name: 'All', phases: ['All'], allowed: false },
      { name: 'Multiple', phases: ['Runtime', 'Edge'], allowed: false },
      { name: 'SkipProof', phases: ['Runtime'], skip: true, allowed: false },
      { name: 'SigningMissingProof', phases: ['Signing'], missingProof: true, allowed: false },
      {
        name: 'CustodyMissingProof',
        phases: ['Runtime'],
        custody: true,
        missingProof: true,
        allowed: false,
      },
      {
        name: 'CustodyWrongTarget',
        phases: ['Runtime'],
        custody: true,
        wrongTarget: true,
        allowed: false,
      },
      {
        name: 'CustodyMissingValues',
        phases: ['Runtime'],
        custody: true,
        missingValues: true,
        allowed: false,
      },
      { name: 'CustodyBadPin', phases: ['Runtime'], custody: true, badPin: true, allowed: false },
    ];
    const fixture = path.join(directory, 'cases.json');
    const script = path.join(directory, 'check.ps1');
    writeFileSync(fixture, JSON.stringify(cases));
    writeFileSync(
      script,
      `$ErrorActionPreference='Stop'
$rows=@()
foreach($case in (Get-Content -LiteralPath '${fixture.replaceAll("'", "''")}' -Raw|ConvertFrom-Json)){
  $Phase=@($case.phases);$ProjectBootstrapTfvarsPath='';$SigningContinuationPath=if($case.missingProof){''}else{'immutable-proof.json'};$SkipImageSigning=[bool]$case.skip
  $ReviewedRuntimeCustodyPath=if($case.custody){'immutable-custody.json'}else{''};$ReviewedRuntimeCustodySha256=if(-not $case.custody){''}elseif($case.badPin){'bad'}else{'${'a'.repeat(64)}'};$PreserveAdminRuntime=$false
  $EnvironmentName=if($case.wrongTarget){'wrong'}else{'veyviz-staging'};$project='veyviz-staging';$region='asia-south1';$cluster='veyviz-staging-gke-asia-south1';$namespace='veyviz-staging';$release='veyviz-staging';$RuntimeValuesPath=if($case.missingValues){''}else{'immutable-values.yaml'}
  $failure=$null;try{
${source.slice(phaseStart, phaseEnd)}
${source.slice(custodyStart, custodyEnd)}
  }catch{$failure=$_.Exception.Message}
  $rows+=@{name=$case.name;allowed=($null -eq $failure);phases=@($selectedPhases);failure=$failure}
}
$rows|ConvertTo-Json -Depth 4 -Compress`,
    );
    const result = spawnSync('pwsh', ['-NoProfile', '-File', script], {
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(result.status, 0, result.stderr);
    for (const row of JSON.parse(result.stdout)) {
      const expected = cases.find((entry) => entry.name === row.name);
      assert.equal(row.allowed, expected.allowed, `${row.name}: ${row.failure}`);
      if (row.allowed) assert.deepEqual(row.phases, expected.phases);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('execution requires one explicit phase and keeps All preview-only', () => {
  const allResult = runScript(['-Phase', 'All', '-Execute', '-RunId', 'execute-all-test']);
  assert.notEqual(allResult.status, 0);
  assert.match(`${allResult.stdout}\n${allResult.stderr}`, /-Phase All is preview-only/);

  const combinedResult = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `& '${scriptPath}' -Phase Runtime,Edge,Dns -RunId combined-phase-test -Execute`,
    ],
    { encoding: 'utf8' },
  );
  assert.notEqual(combinedResult.status, 0);
  assert.match(
    `${combinedResult.stdout}\n${combinedResult.stderr}`,
    /exactly one explicit phase per invocation/,
  );
});

test('runtime execution refuses an empty required secret before any deployment command', () => {
  const config = privateConfig();
  config.runtimeSecretValueOverrides[requiredRuntimeSecrets[0]] = '   ';
  const result = runScript(
    [
      '-Phase',
      'Runtime',
      '-Execute',
      '-RunId',
      'empty-secret-test',
      '-PrivateConfigPath',
      '<PRIVATE_CONFIG>',
    ],
    config,
  );

  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /must be a non-empty, non-placeholder string/);
  assert.doesNotMatch(result.stdout, /value-must-not-print/);
  assert.doesNotMatch(result.stderr, /value-must-not-print/);
  assert.doesNotMatch(result.stdout, /gcloud container clusters get-credentials/);
  assert.doesNotMatch(result.stdout, /helm upgrade/);
});

test('disabled optional provider secrets may be absent', () => {
  const config = privateConfig();
  for (const name of optionalRuntimeSecrets) delete config.runtimeSecretValueOverrides[name];
  const result = runScript(
    [
      '-Phase',
      'Foundation',
      '-DryRun',
      '-RunId',
      'optional-provider-secret-test',
      '-PrivateConfigPath',
      '<PRIVATE_CONFIG>',
    ],
    config,
  );

  assert.equal(result.status, 0, result.stdout + '\n' + result.stderr);
  assert.doesNotMatch(result.stdout, /forensics-processor-bearer-token-value/);
  assert.doesNotMatch(result.stdout, /reports-summary-llm-api-key-value/);
});

test('existing flat private file format is accepted without printing values', () => {
  const result = runScript(
    [
      '-Phase',
      'Foundation',
      '-DryRun',
      '-RunId',
      'flat-private-config-test',
      '-PrivateConfigPath',
      '<PRIVATE_CONFIG>',
    ],
    flatPrivateConfig(),
  );

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /PHASE Foundation/);
  assert.doesNotMatch(result.stdout, /value-must-not-print/);
  assert.doesNotMatch(result.stderr, /value-must-not-print/);
});

test('private config stays outside Git and Tailscale OAuth reaches Helm only by Secret Manager CSI', () => {
  assert.match(source, /PrivateConfigPath must be outside the Git repository/);
  assert.match(source, /TF_VAR_runtime_secret_value_overrides/);
  assert.match(source, /Remove-Item Env:TF_VAR_runtime_secret_value_overrides/);
  assert.match(source, /tailscale-oauth-client-id/);
  assert.match(source, /tailscale-oauth-client-secret/);
  assert.match(source, /terraform-tailscale-runtime-values\.json/);
  assert.match(source, /GetTempPath/);
  assert.match(source, /PlanStorePath must be outside the Git repository/);
  assert.match(source, /TerraformAction -eq 'ApplyApprovedPlan'/);
  assert.match(source, /ApprovedPlanDigest/);
  assert.match(source, /Get-Sha256Digest -Path \$savedPlanPath/);
  assert.match(source, /without re-planning/);
  assert.match(source, /Remove-Item -LiteralPath \$temporaryRenderedManifestPath -Force/);
  assert.doesNotMatch(source, /tailscalePrivateValues/);
  assert.doesNotMatch(source, /oauth\s*=\s*@\{/);
  assert.match(source, /terraform' -Arguments @\(\s*"-chdir=\$terraformDir", 'show', '-no-color'/);
  assert.doesNotMatch(source, /Join-Path \$artifactDir '[^']+\.tfplan'/);
  assert.doesNotMatch(source, /Join-Path \$artifactDir 'veyviz-product\.rendered\.yaml'/);
  assert.doesNotMatch(
    source,
    /Write-(?:Output|Host)[^\r\n]*(?:clientSecret|runtimeSecretValueOverrides)/i,
  );
});

test('approved Terraform plan dry run applies only the saved digest without re-planning', () => {
  const result = runScript(
    [
      '-Phase',
      'Foundation',
      '-TerraformAction',
      'ApplyApprovedPlan',
      '-ApprovedPlanDigest',
      `sha256:${'a'.repeat(64)}`,
      '-DryRun',
      '-RunId',
      'approved-plan-test',
      '-PrivateConfigPath',
      '<PRIVATE_CONFIG>',
    ],
    privateConfig(),
  );

  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /terraform .* apply .*<approved-private-saved-plan>/);
  assert.doesNotMatch(result.stdout, /terraform .* plan /);
});

test('runtime enumerates every top-level signing evidence record on Windows PowerShell', () => {
  assert.match(source, /\$summaryDocument\.GetEnumerator\(\)/);
  assert.doesNotMatch(source, /\$summary = @\(Get-Content[^\n]+image-signing-summary/s);
});

test('runtime resume permits only pushed orchestrator-only repairs', () => {
  assert.match(source, /AllowOrchestratorOnlyResume/);
  assert.match(source, /merge-base --is-ancestor/);
  assert.match(source, /invoke-veyviz-product-greenfield-deploy\.test\.mjs/);
  assert.match(source, /found changed release input/);
  assert.match(
    source,
    /source = \$script:sourceProvenance; executor = \$script:executorProvenance/,
  );
});

test('runtime can reuse signed images only for exact infrastructure-only repairs', () => {
  assert.match(source, /AllowInfrastructureOnlyResume/);
  assert.match(source, /deploy\/terraform\/modules\/tenant-cell\/main\.tf/);
  assert.match(source, /deploy\/terraform\/modules\/gke-foundation\/main\.tf/);
  assert.match(source, /deploy\/terraform\/modules\/gke-foundation\/versions\.tf/);
  assert.match(source, /tools\/deploy\/secret-security-boundaries\.test\.mjs/);
  assert.match(source, /tools\/deploy\/device-identity-ca-ownership\.test\.mjs/);
  assert.match(source, /\$allowedChangePrefixes \+= 'deploy\/helm\/veyviz-hub\/'/);
  assert.match(source, /\$allowedChangePrefixes \+= 'deploy\/k8s\/'/);
  assert.match(source, /Choose only one guarded Runtime resume mode/);
});

test('infrastructure-only resume follows the selected environment profile and its renderer', () => {
  assert.match(
    source,
    /\$targetInputPath = if \(\$resolvedTargetProfilePath\) \{ \$resolvedTargetProfilePath \} else \{ \$environmentInputPath \}/,
  );
  assert.match(source, /\$targetProfileRepoPath = if \(\$targetInputPath\.StartsWith/);
  assert.match(
    source,
    /\$signingCloudBuildConfigPath, \$targetRendererPath, \$tfvarsPath, \$backendPath, \$targetInputPath, \$ProjectBootstrapTfvarsPath/,
  );
  assert.match(source, /\$allowedChanges \+= @\([\s\S]*\$targetProfileRepoPath,/u);
  assert.match(
    source,
    /\$excludedReleaseInputs \+= @\([\s\S]*\$targetProfileRepoPath,[\s\S]*render-greenfield-target-profile\.mjs/u,
  );
  assert.match(source, /tools\/deploy\/render-helm-runtime-bundle\.mjs/);
  assert.match(source, /tools\/deploy\/verify-greenfield-dns-tls\.mjs/);
});

test('the infrastructure resume admits the Helm chart its own refusal message promises', () => {
  // The refusal text has always told operators this switch covers "Terraform/Helm inputs".
  // The allowlist did not, so a chart repair between Builds and Runtime forced a full rebuild
  // of images that were already built and signed. Both halves are pinned here so they cannot
  // drift apart again: the promise, and the rule that keeps it.
  assert.match(source, /if the only change is to the Terraform\/Helm inputs/);
  assert.match(source, /\$allowedChangePrefixes \+= 'deploy\/helm\/veyviz-hub\/'/);

  // The prefix rule is INSIDE the infrastructure branch. A chart change must still be refused
  // when neither guarded mode was asked for, and when only the orchestrator mode was.
  const infrastructureBranch = source.slice(
    source.indexOf(
      'if ($AllowInfrastructureOnlyResume) {',
      source.indexOf('$allowedChangePrefixes = @()'),
    ),
    source.indexOf('$changedPaths = @('),
  );
  assert.match(infrastructureBranch, /\$allowedChangePrefixes \+= 'deploy\/helm\/veyviz-hub\/'/);
  assert.equal((source.match(/\$allowedChangePrefixes = @\(\)/gu) ?? []).length, 1);

  // Default-deny survives: the prefix list is consulted only to EXEMPT a path, never to admit
  // one that is not under an allowed prefix or in the exact list.
  assert.match(source, /\$changedPath -notin \$allowedChanges -and/);
  assert.match(
    source,
    /-not @\(\$allowedChangePrefixes \| Where-Object \{ \$changedPath\.StartsWith/,
  );
});

test('no chart or profile edit can change which image digests a resumed run deploys', () => {
  // This is what makes admitting a chart repair safe. The generated image overlay is the LAST
  // --values on every Helm call, so a values file cannot override a digest, and Runtime
  // re-validates the CURRENT chart with --require-digests rather than trusting the earlier run.
  const valueArguments = source.slice(
    source.indexOf('$helmValueArguments = @('),
    source.indexOf('$bootstrapHelmValueArguments = $helmValueArguments'),
  );
  const overlayOrder = [
    '$baseValuesPath',
    '$productValuesPath',
    '$runtimeOverlayPath',
    '$imageOverlayPath',
  ].map((name) => valueArguments.indexOf(name));
  assert.ok(
    overlayOrder.every(
      (position, index) => position > 0 && (index === 0 || position > overlayOrder[index - 1]),
    ),
    'the generated image overlay must be the last --values so no profile edit can move a digest',
  );
  assert.match(source, /'--reject-placeholders', '--require-digests'/);
});

test('Windows execution bypasses the failing PowerShell gcloud wrapper', () => {
  assert.match(
    source,
    /\$gcloudCommand = if \(\[System\.Environment\]::OSVersion\.Platform -eq \[System\.PlatformID\]::Win32NT\)/,
  );
  assert.match(source, /\{ 'gcloud\.cmd' \} else \{ 'gcloud' \}/);
  assert.doesNotMatch(source, /-FilePath 'gcloud'/);
});

test('native stderr stays non-fatal while native exit codes remain authoritative', () => {
  const functionStart = source.indexOf('function Invoke-NativeProcess');
  const functionEnd = source.indexOf('function Invoke-NativeCommand', functionStart);
  assert.ok(functionStart >= 0 && functionEnd > functionStart);
  const nativeProcess = source.slice(functionStart, functionEnd);

  assert.match(nativeProcess, /\$ErrorActionPreference = 'Continue'/);
  assert.match(
    nativeProcess,
    /finally\s*\{[\s\S]*\$ErrorActionPreference = \$previousErrorActionPreference/,
  );
  assert.match(nativeProcess, /\$exitCode = \$LASTEXITCODE/);
  assert.match(nativeProcess, /Output = \$output; ExitCode = \$exitCode/);

  for (const functionName of ['Invoke-NativeCommand', 'Invoke-NativeCapture', 'Get-NativeValue']) {
    const wrapperStart = source.indexOf(`function ${functionName}`);
    const wrapperEnd = source.indexOf('\nfunction ', wrapperStart + 1);
    assert.ok(wrapperStart >= 0 && wrapperEnd > wrapperStart, `${functionName} is present`);
    assert.match(source.slice(wrapperStart, wrapperEnd), /\$result\.ExitCode -ne 0/);
  }
});

test('runtime retains redacted Helm convergence and incremental certificate evidence', () => {
  // Renamed from Write-HelmConvergenceEvidence when it was parameterised over the release,
  // so the tailscale operator gets the same two guards instead of a second copy of them.
  const functionStart = source.indexOf('function Assert-HelmReleaseHealthy');
  const functionEnd = source.indexOf('function Assert-Tool', functionStart);
  assert.ok(functionStart >= 0 && functionEnd > functionStart);
  const helmEvidenceFunction = source.slice(functionStart, functionEnd);

  // The artifact path is now a parameter, so the callers are what pin it: both the product
  // and the tailscale release must write their own status evidence somewhere.
  assert.match(helmEvidenceFunction, /Write-SafeJson -Path \$StatusPath/);
  assert.match(source, /-StatusPath \$helmStatusPath /);
  assert.match(source, /-StatusPath \$tailscaleHelmStatusPath /);
  assert.match(source, /\$helmStatusPath = Join-Path \$artifactDir 'helm-release-status\.json'/);
  assert.match(helmEvidenceFunction, /'status'.*'--output', 'json'/s);
  assert.match(helmEvidenceFunction, /revision = \[int\]\$statusDocument\.version/);
  assert.match(helmEvidenceFunction, /complete = \$status -eq 'deployed'/);
  assert.doesNotMatch(helmEvidenceFunction, /Invoke-NativeCapture/);
  assert.doesNotMatch(
    helmEvidenceFunction,
    /\$statusDocument\.(?:manifest|chart|config|hooks)|\$statusDocument\.info\.notes/,
  );
  // Every exit path out of a phase updates the manifest - the failure path from inside the
  // phase loop's `catch`, and the success path immediately after it. It used to be one
  // `finally`, which was shorter and was wrong: PowerShell replaces the exception already
  // being handled with one thrown from `finally`, so a manifest write that failed would
  // have destroyed the product failure that stopped the run.
  assert.match(
    source,
    /foreach \(\$currentPhase[\s\S]*try \{[\s\S]*switch \(\$currentPhase\)[\s\S]*\$manifestFailure = Update-ReleaseRunManifestSafely[\s\S]*throw \$failureDetail\s*\r?\n\s*\}\s*\r?\n(?:\s*#[^\r\n]*\r?\n)*\s*Update-ReleaseRunManifest\s*\r?\n\}/,
  );
  assert.doesNotMatch(
    source,
    /\} finally \{\s*\r?\n\s*Update-ReleaseRunManifest\s*\r?\n\s*\}/,
    'the manifest update must never sit in a finally: an exception thrown from finally replaces the one already in flight',
  );
  // The same hazard, one statement over. Runtime's temp-render cleanup DOES run from a
  // `finally`, and under $ErrorActionPreference='Stop' a locked file would have thrown from
  // there and replaced the product error before the catch above ever received it - so the
  // claimed product -> deferred -> manifest ordering did not hold. It cannot throw now.
  assert.match(
    source,
    /\} finally \{(?:\s*#[^\r\n]*\r?\n)*\s*try \{\s*\r?\n\s*if \(Test-Path -LiteralPath \$temporaryRenderedManifestPath\) \{\s*\r?\n\s*Remove-Item -LiteralPath \$temporaryRenderedManifestPath -Force\s*\r?\n\s*\}\s*\r?\n\s*if \(Test-Path -LiteralPath \$temporaryDeployedManifestPath\) \{\s*\r?\n\s*Remove-Item -LiteralPath \$temporaryDeployedManifestPath -Force\s*\r?\n\s*\}\s*\r?\n\s*\} catch \{/,
    'temporary manifest cleanups stay non-fatal while reviewed arguments remain retained',
  );
  assert.doesNotMatch(source, /Remove-Item[^\r\n]*(?:PreservationArgumentsPath|reviewedRenderArgumentsPath)/);
  // And the manifest must not report success over a list it could not finish reading. The
  // write failure was reported; the ENUMERATION failure was suppressed, so an unreadable
  // artifact subdirectory produced a shorter list and a green update.
  assert.match(source, /Get-ChildItem -LiteralPath \$artifactDir -Recurse -File\s*\|/);
  assert.doesNotMatch(
    source,
    /Get-ChildItem -LiteralPath \$artifactDir[^\r\n]*-ErrorAction SilentlyContinue/,
    'suppressing the manifest traversal writes an incomplete artifact list as a successful update',
  );
  assert.match(
    source,
    /for \(\$attempt[\s\S]*Write-SafeJson -Path \$certificateProofPath[\s\S]*if \(\$active\) \{ break \}/,
  );
});

test('release submissions use the Terraform-owned identity and safe proof artifacts', () => {
  assert.match(source, /--service-account=\$releaseServiceAccount/);
  assert.match(source, /--gcs-source-staging-dir=\$sourceStagingDir/);
  assert.match(source, /cloud_build_release_evidence_bucket/);
  assert.match(source, /-EvidenceBucket \$evidenceBucket/);
  assert.doesNotMatch(source, /-EvidenceBucket \$releaseSourceBucket/);
  for (const configPath of [
    'cloudbuild.runtime-config-controller.yaml',
    'cloudbuild.redis-publisher-bridge.yaml',
  ]) {
    const config = readFileSync(configPath, 'utf8');
    assert.doesNotMatch(
      config,
      /serviceAccount:\s*['"]?\$\{_RELEASE_SERVICE_ACCOUNT\}/,
      `${configPath} must receive the Terraform-owned build identity from the submit command`,
    );
  }
  assert.match(source, /not pushed\/reachable from \$upstream/);
  assert.match(source, /release-run\.json/);
  assert.match(source, /dns-handoff\.json/);
  assert.match(source, /certificate-status-proof\.json/);
  assert.match(source, /dns-tls-proof\.json/);
  assert.match(source, /ingest-no-client-probe\.json/);
  assert.match(source, /ingest-no-client-proof\.json/);
  assert.match(source, /verify-greenfield-dns-tls\.mjs/);
  assert.match(source, /-not \$certificateEvidence\.complete/);
  assert.match(source, /\$certificateEvidence\.runId -ne \$RunId/);
  assert.match(source, /\$certificateEvidence\.sourceCommit -ne \$script:sourceProvenance\.commit/);
  assert.match(source, /\$dnsTlsEvidence\.records\.app\.hostname -ne \$appDomain/);
  assert.match(source, /--run-id', \$RunId/);
  assert.match(source, /--source-commit', \$script:sourceProvenance\.commit/);
  assert.match(source, /--config-digest', \$script:releaseConfigSnapshot\.digest/);
  assert.match(source, /jsonPayload\.statusDetails=client_cert_not_provided/);
  assert.match(source, /resource\.labels\.forwarding_rule_name/);
  assert.doesNotMatch(
    source,
    /timestamp>=`?"?\$\(\$noClientProbe\.startedAt\)/,
    'Windows gcloud.cmd must not receive an RFC3339 timestamp inside the positional filter',
  );
  assert.match(source, /foreach \(\$providerLogEntry in \$providerLogEntries\)/);
  assert.match(source, /\$noClientProviderEarliestAt = \$noClientProbeStartedAt\.AddSeconds\(-5\)/);
  assert.match(
    source,
    /\[DateTimeOffset\]::Parse\(\[string\]\$providerLogEntry\.timestamp\) -ge \$noClientProviderEarliestAt/,
  );
  assert.match(source, /--no-client-proof', \$noClientProofPath/);
  assert.match(source, /--ingest-forwarding-rule', \$ingestForwardingRule/);
  assert.match(
    source,
    /if \(\$nameServers\) \{\s*\$dnsTlsArguments \+= @\('--name-servers', \$nameServers\)\s*\}/,
    'external DNS handoffs must omit the optional empty native-process argument on Windows',
  );
  assert.match(source, /\$dnsTlsEvidence\.runId -ne \$RunId/);
  assert.match(source, /\$dnsTlsEvidence\.records\.app\.expectedIp/);
  assert.match(source, /\$dnsTlsEvidence\.tls\.app\.authorized/);
  assert.match(source, /\$dnsTlsEvidence\.tls\.ingest\.serverCertificate\.authorized/);
  assert.match(source, /\$dnsTlsEvidence\.tls\.ingest\.noClientCertificate\.rejected/);
  assert.match(source, /\$dnsTlsEvidence\.validClientProven/);
  assert.match(source, /\$dnsTlsEvidence\.applicationRouteProven/);
  assert.match(source, /\$dnsTlsEvidence\.tls\.ingest\.validClientCertificate\.proven/);
  assert.match(source, /\$dnsTlsEvidence\.health\.url/);
  assert.match(source, /AddHours\(-2\)/);
  assert.equal(source.includes("ToLowerInvariant().TrimEnd([char]'.')"), true);
  assert.match(source, /Sort-Object -Unique/);
  assert.match(
    source,
    /foreach \(\$group in @\('browser_admin', 'ingest'\)\)[\s\S]*?foreach \(\$certificateName in @\(\$certificateNames\.\$group\)\)/,
    'certificate proof must poll every Terraform-configured certificate generation',
  );
  assert.match(
    source,
    /\$states\["\$\(\$entry\[0\]\)\/\$\(\$entry\[1\]\)"\]/,
    'certificate proof must retain each generation as a separate state entry',
  );
  assert.match(
    source,
    /\$groupReady\[\$group\][\s\S]*?\$states\["\$group\/\$_"\]\s*-eq\s*'ACTIVE'/,
    'certificate rotation is ready when at least one attached certificate per hostname group is active',
  );
  assert.match(
    source,
    /\$active\s*=\s*@\(\$groupReady\.Values\s*\|\s*Where-Object\s*\{\s*-not\s*\$_\s*\}\)\.Count\s*-eq\s*0/,
    'a failed superseded certificate must not block an active replacement generation',
  );
  assert.match(source, /helm-release-status\.json/);
  for (const configPath of [
    'cloudbuild.images.yaml',
    'cloudbuild.external-images.yaml',
    'cloudbuild.sign-image.yaml',
  ]) {
    const config = readFileSync(configPath, 'utf8');
    assert.match(config, /serviceAccount: '\$\{_RELEASE_SERVICE_ACCOUNT\}'/);
    assert.match(config, /logging: CLOUD_LOGGING_ONLY/);
    assert.match(config, /\$\{_SOURCE_REVISION\}/);
    assert.match(config, /\$\{_RELEASE_CONFIG_DIGEST\}/);
  }
});
test('runbook documents guarded execution, resume artifacts, DNS handoff, and rollback', () => {
  assert.match(runbook, /-Execute/);
  assert.match(runbook, /-DryRun/);
  assert.match(
    runbook,
    /BootstrapState.*Foundation.*Builds.*Runtime.*Edge.*Dns.*Certificates.*Proof/s,
  );
  assert.match(runbook, /`-Phase All` is preview-only/);
  assert.doesNotMatch(runbook, /-Phase All `[\s\S]{0,100}-Execute/);
  assert.doesNotMatch(runbook, /-Phase Runtime,Edge,Dns `/);
  assert.match(runbook, /-Phase Certificates/);
  assert.match(runbook, /-Phase Proof/);
  assert.match(runbook, /helm-release-status\.json/);
  assert.match(runbook, /certificate-status-proof\.json/);
  assert.match(runbook, /versioned release-evidence bucket with a one-year retention policy/);
  assert.match(runbook, /create_global_edge=false/);
  assert.match(runbook, /create_global_edge=true/);
  assert.match(runbook, /mongodb\.auth\.phase=bootstrap/);
  assert.match(runbook, /mongodb\.auth\.phase=enforced/);
  assert.match(runbook, /mongodb\.networkPolicy\.mode=closed/);
  assert.match(runbook, /cloudbuild\.images\.yaml/);
  assert.match(runbook, /cloudbuild\.external-images\.yaml/);
  assert.match(runbook, /digest-pinned/i);
  assert.match(runbook, /outside the repository/i);
  assert.match(runbook, /Do not print/i);
  assert.match(runbook, /hub\.veyviz\.com/);
  assert.match(runbook, /hubingest\.veyviz\.com/);
  assert.match(runbook, /helm rollback/i);
  assert.match(runbook, /same `RunId`/);
  assert.match(runbook, /No `kubectl` mutation/i);
  assert.match(runbook, /No local Docker/i);
});

function stagingPrivateConfig() {
  const secretPrefix = 'veyviz-staging-premium-cell';
  return {
    _tailscaleOAuthClientId: 'ts-client-value-must-not-print',
    _tailscaleOAuthClientSecret: 'ts-secret-value-must-not-print',
    ...Object.fromEntries(
      requiredRuntimeSecrets
        .map((name) => name.replace('veyviz-product-premium-cell', secretPrefix))
        .map((name) => [name, `${name}-value-must-not-print`]),
    ),
  };
}

test('the MongoDB backup mode must be confirmed by an operator, and never assumed', () => {
  const environmentArgs = (runId, extra = []) => [
    '-Phase',
    'All',
    '-DryRun',
    '-RunId',
    runId,
    '-EnvironmentName',
    'veyviz-staging',
    '-PrivateConfigPath',
    '<PRIVATE_CONFIG>',
    ...extra,
  ];

  // A DryRun must SHOW the notice and never block: a preview that waits on stdin
  // hangs forever in every automated context that runs one.
  const preview = runScript(environmentArgs('backup-mode-preview'), stagingPrivateConfig());
  const previewOutput = `${preview.stdout}
${preview.stderr}`;
  assert.equal(preview.status, 0, previewOutput);
  assert.match(previewOutput, /MongoDB backup mode: snapshot/);
  assert.match(previewOutput, /Preview only\./);
  // The notice is read from the target's own tfvars, so it can never disagree
  // with what Terraform is about to apply.
  assert.match(
    previewOutput,
    /veyviz-staging\.premium-shared-cost\.tfvars\.json \(mongodb_backup_mode\)/,
  );
  // Adopting the Terraform-owned disk is the setting that can bring an
  // environment up empty, so the preview has to say so out loud.
  assert.match(previewOutput, /come up EMPTY/);

  // A stated confirmation that disagrees with the configured mode is refused, and
  // the message names BOTH values so the operator can see which one is wrong.
  const mismatch = runScript(
    environmentArgs('backup-mode-mismatch', ['-ConfirmBackupMode', 'gke-backup']),
    stagingPrivateConfig(),
  );
  assert.notEqual(mismatch.status, 0);
  const mismatchOutput = `${mismatch.stdout}
${mismatch.stderr}`;
  assert.match(mismatchOutput, /-ConfirmBackupMode says 'gke-backup'/);
  assert.match(mismatchOutput, /configured for\s+'snapshot'/);
  assert.match(mismatchOutput, /Nothing was applied/);

  // Fail closed. An unattended run (CI, scheduler) has nobody to prompt, so it
  // refuses rather than defaulting to yes. spawnSync redirects stdin, which is
  // exactly the shape being tested.
  const unattended = runScript(
    [
      '-Phase',
      'Foundation',
      '-Execute',
      '-RunId',
      'backup-mode-unattended',
      '-EnvironmentName',
      'veyviz-staging',
      '-PrivateConfigPath',
      '<PRIVATE_CONFIG>',
    ],
    stagingPrivateConfig(),
  );
  assert.notEqual(unattended.status, 0);
  const unattendedOutput = `${unattended.stdout}
${unattended.stderr}`;
  assert.match(
    unattendedOutput,
    /needs an operator confirmation and this run\s+has no interactive console/,
  );
  assert.match(unattendedOutput, /-ConfirmBackupMode snapshot/);
  // It must refuse BEFORE anything reaches the cloud.
  assert.doesNotMatch(unattendedOutput, /terraform .*plan/);

  // The interactive branch cannot be exercised without a real console, so pin its
  // shape in source: prompt, compare, refuse.
  assert.match(source, /\$backupModeAnswer = Read-Host/);
  assert.match(source, /Backup mode confirmation did not match/);

  // The operator has to be able to find out what they are confirming.
  assert.match(runbook, /-ConfirmBackupMode/);
  assert.match(runbook, /mongodb_backup_mode/);
  assert.match(runbook, /snapshot-and-restore\s+migration/);
});

test('the whole orchestrator parses, including Execute-only branches a dry run never reaches', () => {
  // A dry run exercises only the preview branch, so a syntax error inside the Execute
  // branch ships green: two Get-NativeValue calls were once written on one line with no
  // separator, which PowerShell parses as the second call being arguments to the first.
  // Only the parser itself proves the whole file, so ask PowerShell for its parse errors.
  const probe = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      '$errors = $null; ' +
        '[void][System.Management.Automation.Language.Parser]::ParseFile(' +
        `'${scriptPath}', [ref]$null, [ref]$errors); ` +
        'if ($errors) { $errors | ForEach-Object { Write-Output "$($_.Extent.StartLineNumber): $($_.Message)" } } ' +
        "else { Write-Output 'PARSE_OK' }",
    ],
    { encoding: 'utf8' },
  );
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /PARSE_OK/, probe.stdout);

  // The parser alone is not enough: `) $evidenceBucket = Get-NativeValue ...` PARSES,
  // because PowerShell reads the second command as positional arguments to the first.
  // It is only wrong at run time, in Execute mode, after Builds has already started.
  // A closing paren followed by a variable assignment on the same line is always a
  // missing statement separator, never a continuation.
  const joined = source
    .split(/\r?\n/)
    .map((line, index) => [index + 1, line])
    .filter(([, line]) => /^\s*\)\s+\$[A-Za-z_]\w*\s*=/.test(line));
  assert.deepEqual(
    joined,
    [],
    `statements share a line with no separator: ${joined.map(([n]) => n).join(', ')}`,
  );
});

test('the infrastructure-only resume guard follows the target tfvars file', () => {
  // AllowInfrastructureOnlyResume both permits and excludes the tenant tfvars file. Those
  // two lists named veyviz-product outright, so a staging resume would have allowed
  // production's file to change and skipped checking staging's own.
  assert.doesNotMatch(
    source,
    /\$allowedChanges \+= @\(\s*\n\s*'deploy\/config\/tenants\/veyviz-product/,
  );
  assert.match(source, /\$allowedChanges \+= @\(\s*\n\s*\$tfvarsRepoPath,/);
  assert.match(
    source,
    /\$excludedReleaseInputs \+= @\([\s\S]*\$tfvarsRepoPath,[\s\S]*\$targetProfileRepoPath,/u,
  );
  // And the repo-relative form is derived from the resolved path, not a literal.
  assert.match(source, /\$tfvarsRepoPath = if \(\$tfvarsPath\.StartsWith/);
  assert.equal(
    source.split('deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json').length - 1,
    0,
  );
});

test('the Tailscale runtime overlay is generated for the target this run declared', () => {
  // The generator used to compare Terraform output against production literals and threw
  // before writing anything, so no staging overlay could ever exist.
  assert.match(
    source,
    /generate-tailscale-runtime-values\.mjs'\),\s*\n\s*'--input', \$tailscaleRuntimePath, '--out', \$tailscaleRuntimeOverlayPath,\s*\n\s*'--project', \$project, '--secret-prefix', \$secretPrefix/,
  );
});

test('the default Builds source is still the worktree, so the shipped path is unchanged', () => {
  // -UseGitArchiveSource exists because gcloud's own archiver is broken on
  // Windows. It must stay OPT-IN: the default has to submit exactly what it
  // always did, or every environment inherits an untested source shape.
  assert.match(source, /\$firstPartySource = \$repoRoot/);
  assert.match(source, /'builds', 'submit', \$firstPartySource,/);
  // The literal $repoRoot must no longer be passed straight to submit.
  assert.equal(source.includes("'builds', 'submit', $repoRoot,"), false);
});

test('the git archive source is the verified commit, not a second read of HEAD', () => {
  // SourceProvenance resolves and verifies the commit (clean worktree, pushed,
  // reachable from the declared origin). Archiving a bare 'HEAD' here would
  // re-read the ref and could disagree with the commit the release claims.
  assert.match(source, /'archive', '--format=tar\.gz', '-o', \$gitArchivePath, \$sourceRevision/);
  assert.equal(source.includes("'-o', $gitArchivePath, 'HEAD'"), false);
});

test('an empty or missing git archive is refused rather than submitted', () => {
  // Submitting a zero-byte tarball would produce a Cloud Build that succeeds
  // against no source at all - this repo's signature defect, applied to a
  // release image.
  assert.match(source, /if \(-not \(Test-Path -LiteralPath \$gitArchivePath\)\) \{\s*\n\s*throw/);
  assert.match(source, /if \(\$archiveBytes -le 0\) \{\s*\n\s*throw/);
});

test('cluster credentials are fetched by cluster location, not by region', () => {
  const script = readFileSync(scriptPath, 'utf8');

  // A zonal cluster cannot be found by region. Staging is zonal in
  // asia-south1-b, and asking for it by asia-south1 failed the Runtime phase
  // with "Could not find [...] in [asia-south1]. Did you mean [...] in
  // [asia-south1-b]?" - after every image had already been built and signed.
  assert.match(
    script,
    /['"]get-credentials['"]\s*,\s*\$cluster,\s*"--location=\$clusterLocation"/u,
    'get-credentials must address the cluster by its own location',
  );
  assert.doesNotMatch(
    script,
    /get-credentials.*\n\s*"--region=\$region"/u,
    'region is the wrong location for a zonal cluster',
  );
  assert.match(
    script,
    /\$clusterLocation = if \(\(& \$environmentField 'zonalCluster'\)/u,
    'the zonal case must read the location from the environment input',
  );
});

test('a zonal environment without a zone is refused rather than guessed', () => {
  const script = readFileSync(scriptPath, 'utf8');

  assert.match(
    script,
    /sets zonalCluster but no zone/u,
    'defaulting a missing zone to the region would reintroduce the same failure',
  );
});

test('the staging wrapper forwards switches by NAME, not positionally', (t) => {
  // Splatting a [string[]] binds positionally: '-Execute' becomes the value of the next
  // positional parameter and the switch itself is dropped, so an operator asking for a real
  // deploy silently gets a dry run. Proven behaviourally against a stub orchestrator rather
  // than by reading the wrapper, because that failure mode is invisible in the source.
  const powershell = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'],
    {
      encoding: 'utf8',
    },
  );
  if (powershell.status !== 0) {
    t.skip('powershell.exe unavailable on this host');
    return;
  }

  const directory = mkdtempSync(path.join(tmpdir(), 'veyviz-staging-wrapper-'));
  try {
    writeFileSync(
      path.join(directory, 'invoke-veyviz-product-greenfield-deploy.ps1'),
      [
        'param([string]$EnvironmentName,[string]$Phase,[string]$TerraformAction,[switch]$Execute)',
        'Write-Output "env=$EnvironmentName phase=$Phase action=$TerraformAction execute=$Execute"',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      path.join(directory, 'invoke-veyviz-staging-deploy.ps1'),
      readFileSync('tools/deploy/invoke-veyviz-staging-deploy.ps1', 'utf8'),
      'utf8',
    );

    const run = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        path.join(directory, 'invoke-veyviz-staging-deploy.ps1'),
        '-Phase',
        'Foundation',
        '-TerraformAction',
        'Plan',
        '-Execute',
      ],
      { encoding: 'utf8' },
    );

    assert.equal(run.status, 0, run.stderr);
    assert.match(
      run.stdout,
      /env=veyviz-staging phase=Foundation action=Plan execute=True/u,
      'every option must arrive bound to the parameter it names, switches included',
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the staging wrapper refuses a positional argument instead of mis-binding it', (t) => {
  const powershell = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'],
    {
      encoding: 'utf8',
    },
  );
  if (powershell.status !== 0) {
    t.skip('powershell.exe unavailable on this host');
    return;
  }

  const run = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      'tools/deploy/invoke-veyviz-staging-deploy.ps1',
      'Foundation',
    ],
    { encoding: 'utf8' },
  );

  assert.notEqual(run.status, 0, 'a bare positional argument must not be forwarded silently');
  assert.match(run.stderr, /Unexpected positional argument/u);
});

test('operator-assertion rotation runs through the canonical path, and refuses what it cannot deliver', () => {
  // The rotation procedure in the runbook needs four Runtime runs that each change one
  // cell value. It cannot get them by editing the cell's values file -- for an
  // -EnvironmentName target that file is generated and Preflight re-renders it in --check
  // mode so a hand edit fails the deploy -- and editing chart source moves the source
  // commit and costs a rebuild per step. Without these parameters the only ways to run the
  // documented procedure are to bypass the canonical path or to rebuild four times, so the
  // procedure was correct on paper and not executable through the route this programme
  // permits. Everything below is asserted from an actual PowerShell run, not from source.
  const rotationArgs = (extra) => [
    '-Phase',
    'Runtime',
    '-DryRun',
    '-RunId',
    'rotation-canonical-path',
    '-EnvironmentName',
    'veyviz-staging',
    '-PrivateConfigPath',
    '<PRIVATE_CONFIG>',
    ...extra,
  ];

  const nonce = runScript(
    rotationArgs(['-TenancyRolloutNonce', 'rotate-20260811-deliver']),
    stagingPrivateConfig(),
  );
  const nonceOutput = `${nonce.stdout}\n${nonce.stderr}`;
  assert.equal(nonce.status, 0, nonceOutput);
  // Reaching `helm upgrade` is the whole point; reaching the VALIDATOR with the same
  // override is what makes --reject-placeholders see the operator's typed input, so a
  // `<newkid>` copied literally out of the runbook fails here instead of on the cluster.
  assert.match(
    nonceOutput,
    /helm upgrade[^\r\n]*--set-string tenancy\.rolloutNonce=rotate-20260811-deliver/u,
  );
  assert.match(
    nonceOutput,
    /validate-helm-runtime-chart\.mjs[^\r\n]*--set-string tenancy\.rolloutNonce=rotate-20260811-deliver/u,
  );

  const kid = runScript(
    rotationArgs(['-OperatorAssertionActiveKid', 'rotated-2026w33']),
    stagingPrivateConfig(),
  );
  const kidOutput = `${kid.stdout}\n${kid.stderr}`;
  assert.equal(kid.status, 0, kidOutput);
  // Both Mongo-phase upgrades have to carry it. The rotation override lives inside the
  // shared value arguments for exactly that reason: appended to one call it would rotate
  // the kid on the enforced upgrade and leave the bootstrap one signing the retired key.
  assert.equal(
    kidOutput.match(
      /helm upgrade[^\r\n]*--set-string tenancy\.operatorAssertionActiveKid=rotated-2026w33/gu,
    )?.length,
    2,
    'every helm upgrade in the Runtime phase must carry the rotated kid, not just the last one',
  );

  // THE OPERATOR REALM BOOTSTRAP HAD NO SUPPORTED INVOCATION AT ALL, and this is the test that
  // says so. The runbook told an operator to edit the staging values; those are GENERATED, and
  // Preflight re-renders them in --check mode so a hand edit fails before anything deploys.
  // Committing the enablement instead fails `deploy:config:test`, because the chart gate requires
  // every committed profile to keep this Job off. Both gates are correct and neither should be
  // weakened, so activation has to be run-scoped â€” the same shape the rotation overrides above use.
  //
  // Driven through the CANONICAL path with -DryRun, not asserted against the script text: the
  // question is whether the invocation survives Preflight and reaches helm, and only running it
  // answers that.
  const bootstrap = runScript(
    rotationArgs(['-OperatorRealmBootstrapAdminEmail', 'ops@veyviz.com']),
    stagingPrivateConfig(),
  );
  const bootstrapOutput = `${bootstrap.stdout}
${bootstrap.stderr}`;
  assert.equal(bootstrap.status, 0, bootstrapOutput);
  // BOTH halves, because either alone is useless: enabled with no address refuses at runtime with
  // operator_bootstrap_admin_email_unconfigured, and an address with the Job off renders nothing.
  assert.match(bootstrapOutput, /helm upgrade[^\r\n]*--set operatorRealmBootstrap\.enabled=true/u);
  assert.match(
    bootstrapOutput,
    /helm upgrade[^\r\n]*--set-string operatorRealmBootstrap\.adminEmail=ops@veyviz\.com/u,
  );
  // The validator sees the operator's typed input too, so a placeholder address copied literally
  // out of the runbook is refused here rather than mailing an invitation to nobody.
  assert.match(
    bootstrapOutput,
    /validate-helm-runtime-chart\.mjs[^\r\n]*--set-string operatorRealmBootstrap\.adminEmail=ops@veyviz\.com/u,
  );

  // Omitting it must change nothing. This is what keeps the committed profiles authoritative: a
  // normal deploy renders no Job, so the realm is never stood up as a side effect of an upgrade.
  const withoutBootstrap = runScript(rotationArgs([]), stagingPrivateConfig());
  const withoutOutput = `${withoutBootstrap.stdout}
${withoutBootstrap.stderr}`;
  assert.equal(withoutBootstrap.status, 0, withoutOutput);
  assert.ok(
    !/operatorRealmBootstrap/u.test(withoutOutput),
    'a run that does not ask for the bootstrap must not mention it at all',
  );

  // An empty address is refused rather than ignored, matching the rotation overrides: supplying
  // the flag is asking for something, and an empty value asks for a Job that refuses itself.
  const emptyEmail = runScript(
    rotationArgs(['-OperatorRealmBootstrapAdminEmail', '  ']),
    stagingPrivateConfig(),
  );
  assert.notEqual(emptyEmail.status, 0);

  // A `,` or `=` in the address would split the single --set-string into two overrides, and the
  // second would be silently discarded or land on an unrelated path.
  for (const hostile of ['a,b@veyviz.com', 'a=b@veyviz.com', 'ops@veyviz.com{x}']) {
    const refused = runScript(
      rotationArgs(['-OperatorRealmBootstrapAdminEmail', hostile]),
      stagingPrivateConfig(),
    );
    assert.notEqual(refused.status, 0, `hostile address accepted: ${hostile}`);
  }

  const gatewayNonce = runScript(
    rotationArgs(['-ApiGatewayRolloutNonce', 'rotate-20260811-clear']),
    stagingPrivateConfig(),
  );
  assert.equal(gatewayNonce.status, 0, `${gatewayNonce.stdout}\n${gatewayNonce.stderr}`);
  assert.match(
    `${gatewayNonce.stdout}\n${gatewayNonce.stderr}`,
    /helm upgrade[^\r\n]*--set-string apiGateway\.rolloutNonce=rotate-20260811-clear/u,
  );

  // A `,` or an `=` is not cosmetic: helm --set-string splits on both, so `a,b` would
  // quietly set a second value path and `a=b` would truncate. For a kid it additionally
  // cannot name a ring entry at all, whatever Secret Manager holds.
  //
  // `{a}` and `<newkid>` are here for a sharper reason. Helm REWRITES its own
  // metacharacters inside a --set-string value -- `{a}` arrives as `[a]` -- and tenancy
  // accepts `[a]` as a ring kid, so that pair deploys green while the gateway signs a kid
  // no ring holds and every approval fails closed. `<newkid>` copied literally out of the
  // runbook used to be caught only by the chart validator's --reject-placeholders rule,
  // which runs AFTER the Tailscale operator upgrade has already mutated the cluster; the
  // grammar refuses it before any phase runs.
  for (const bad of ['bad,nonce', 'bad=nonce', 'bad nonce', '{a}', '<newkid>', 'a$b']) {
    const refused = runScript(rotationArgs(['-TenancyRolloutNonce', bad]), stagingPrivateConfig());
    assert.notEqual(refused.status, 0, `'${bad}' must not reach helm`);
    assert.match(`${refused.stdout}\n${refused.stderr}`, /is not usable/u);
  }

  // Supplied-empty is refused rather than ignored. An empty nonce leaves the pod template
  // unmoved, so the restart the rotation step depends on never happens: the step silently
  // does not occur and reports a clean deploy. That is the defect the whole five-step
  // procedure exists to avoid, arriving through a typo instead of through the sequence.
  const empty = runScript(rotationArgs(['-TenancyRolloutNonce', '']), stagingPrivateConfig());
  assert.notEqual(empty.status, 0);
  assert.match(`${empty.stdout}\n${empty.stderr}`, /was supplied empty/u);

  // Only Runtime runs `helm upgrade`, so anywhere else the override is accepted and
  // discarded -- an operator would watch a rotation step "succeed" having changed nothing.
  const wrongPhase = runScript(
    [
      '-Phase',
      'All',
      '-DryRun',
      '-RunId',
      'rotation-wrong-phase',
      '-EnvironmentName',
      'veyviz-staging',
      '-PrivateConfigPath',
      '<PRIVATE_CONFIG>',
      '-OperatorAssertionActiveKid',
      'rotated-2026w33',
    ],
    stagingPrivateConfig(),
  );
  assert.notEqual(wrongPhase.status, 0);
  assert.match(
    `${wrongPhase.stdout}\n${wrongPhase.stderr}`,
    // The message names both families now that the operator-realm bootstrap shares this guard.
    // Widened deliberately rather than left saying "rotation": an operator who passed
    // -OperatorRealmBootstrapAdminEmail on the wrong phase would otherwise be told their
    // assertion rotation was the problem.
    /Run-scoped Helm overrides[^\r\n]*apply only to the Runtime phase/u,
  );

  // The kid is STICKY across runs and the nonces are not, because an override lives for one
  // run. That is fine for a nonce, whose job is to be different once. For the kid it would
  // be an outage: the first Runtime run after the switchover that omitted the flag would
  // render the values-file default and send the gateway back to signing the RETIRED kid,
  // after the retirement step had already deleted it from the ring.
  //
  // Asserted from the PLAN, not from source strings. The previous version of this checked
  // that the function and two literals exist, which a function returning a constant wrong
  // kid passes. The plan is where the defect shows: a rehearsal that omits a --set-string
  // the real run adds is not a rehearsal of that run, and this particular override outranks
  // every -f value file, so its absence changes the rendered kid.
  const sticky = runScript(rotationArgs([]), stagingPrivateConfig());
  const stickyOutput = `${sticky.stdout}\n${sticky.stderr}`;
  assert.equal(sticky.status, 0, stickyOutput);
  assert.match(
    stickyOutput,
    /helm history \$?veyviz-staging|helm[^\r\n]*history[^\r\n]*--output json/u,
    'the plan must show the release read the real run performs',
  );
  assert.match(
    stickyOutput,
    /helm[^\r\n]*get values[^\r\n]*--revision <last-deployed>/u,
    'the plan must show that the read is pinned to the last DEPLOYED revision, not the newest one',
  );
  assert.equal(
    stickyOutput.match(
      /helm upgrade[^\r\n]*--set-string tenancy\.operatorAssertionActiveKid=<carried-forward-from-release>/gu,
    )?.length,
    2,
    'a run that does not name a kid still ships a carried-forward --set-string, so both Mongo-phase upgrades must show it in the plan',
  );

  // The runbook must name the exact invocations. "Edit the values file" is the instruction
  // that could not be carried out, so its absence is part of the fix.
  for (const parameter of [
    '-TenancyRolloutNonce',
    '-OperatorAssertionActiveKid',
    '-ApiGatewayRolloutNonce',
  ]) {
    assert.ok(
      runbook.includes(`${parameter} '`),
      `the rotation procedure must show the exact ${parameter} invocation, not describe a values edit`,
    );
  }

  // And it must state the grammar the helper ENFORCES, read out of the helper rather than
  // typed beside it. The two drifted once already: the helper moved to a `\z` anchor and the
  // runbook kept documenting `$`, which is the anchor that accepts the trailing newline the
  // move exists to refuse -- so the page told an operator a rule the deploy does not apply.
  const helperPattern = readFileSync('tools/deploy/operator-assertion-rotation.ps1', 'utf8').match(
    /^\$RotationOverrideValuePattern = '(.+)'$/mu,
  )?.[1];
  assert.ok(helperPattern, 'the rotation grammar must stay a single named pattern in the helper');
  assert.ok(
    runbook.includes(`\`${helperPattern}\``),
    `the runbook must state the grammar the helper enforces (${helperPattern}), not a stale copy`,
  );
});

/**
 * Runs one expression against the dot-sourced rotation helpers. Inputs are handed over as a
 * file rather than as arguments so nothing under test has to survive Windows argv quoting --
 * the values being probed are exactly the metacharacters that quoting mangles.
 */
function runRotationHelper(expression, input) {
  const dir = mkdtempSync(path.join(tmpdir(), 'veyviz-rotation-helper-'));
  const inputPath = path.join(dir, 'input.json').replace(/\\/gu, '/');
  writeFileSync(inputPath, JSON.stringify(input), 'utf8');
  try {
    const run = spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `$ErrorActionPreference = 'Stop'; Set-StrictMode -Version 2.0; ` +
          `. './tools/deploy/operator-assertion-rotation.ps1'; ` +
          `$fixture = Get-Content -Raw '${inputPath}' | ConvertFrom-Json; ` +
          expression,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    return run.stdout.trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the sticky kid is read off the last DEPLOYED revision, not the newest one', () => {
  // This is the finding that made the whole helper file exist. `helm get values` with no
  // --revision returns Helm's LAST revision, and Helm writes a failed upgrade as a revision
  // before it attempts any rollback. So a step 3 that fails after its revision is recorded
  // leaves the new kid on the newest revision while the pods still sign the old one. Step 4
  // would then read the new kid back, carry it forward, and publish a Secret Manager version
  // holding only it -- retiring the only key the running pods accept. Every operator
  // approval fails closed, from a rotation whose deploy output said the step failed.
  //
  // Nothing here needs a cell. The selection is a function of `helm history` output, so it
  // is tested against that output. "Cannot be tested here" was not true; it was untested,
  // and a function returning a constant wrong kid passed every gate this suite had.
  const history = (entries) => JSON.stringify(entries);

  // Ordinary cell: newest revision is the deployed one, so nothing changes.
  assert.equal(
    runRotationHelper('Select-LastDeployedRevision -HistoryJson $fixture.json', {
      json: history([
        { revision: 1, status: 'superseded' },
        { revision: 2, status: 'deployed' },
      ]),
    }),
    '2',
  );

  // Step 3 failed and nothing rolled back. Selecting 3 is the outage -- it carries a kid the
  // pods never took. But selecting 2 is ALSO a guess: helm never left this release deployed,
  // so nothing here knows whether the pods are on the old kid, the new one, or a mixture, and
  // step 4 retires a key on the strength of the answer. So it REFUSES. An operator on a
  // broken release pays one explicit -OperatorAssertionActiveKid; the alternative is a
  // confident wrong answer that retires the only key the pods accept.
  const selectionFailure = (entries) =>
    runRotationHelper(
      "try { 'revision=' + (Select-LastDeployedRevision -HistoryJson $fixture.json) } catch { 'refused: ' + $_.Exception.Message }",
      { json: history(entries) },
    );
  assert.match(
    selectionFailure([
      { revision: 1, status: 'superseded' },
      { revision: 2, status: 'deployed' },
      { revision: 3, status: 'failed' },
    ]),
    /^refused: Helm history for this release is not settled: revision 2 .*3 \(failed\)/u,
  );
  // Mid-convergence is the same refusal for the same reason: an upgrade helm has not
  // finished has already begun replacing pods, so neither revision describes all of them.
  assert.match(
    selectionFailure([
      { revision: 1, status: 'superseded' },
      { revision: 2, status: 'deployed' },
      { revision: 3, status: 'pending-upgrade' },
    ]),
    /^refused: .*3 \(pending-upgrade\)/u,
  );
  // And a settled release is not refused, so the guard cannot pass by refusing everything.
  assert.equal(
    selectionFailure([
      { revision: 1, status: 'superseded' },
      { revision: 2, status: 'deployed' },
    ]),
    'revision=2',
  );

  // Step 3 failed and --atomic rolled back. Helm records BOTH the failed revision and a new
  // rollback revision, and the rollback one is the running state, so it is the right answer
  // even though it is not the highest-numbered non-failed entry by content.
  assert.equal(
    runRotationHelper('Select-LastDeployedRevision -HistoryJson $fixture.json', {
      json: history([
        { revision: 1, status: 'superseded' },
        { revision: 2, status: 'superseded' },
        { revision: 3, status: 'failed' },
        { revision: 4, status: 'deployed' },
      ]),
    }),
    '4',
  );

  // A release whose every revision failed has nothing the pods took. 0 means "carry nothing
  // forward and let the values files decide", which is also the first-install answer.
  assert.equal(
    runRotationHelper('Select-LastDeployedRevision -HistoryJson $fixture.json', {
      json: history([
        { revision: 1, status: 'failed' },
        { revision: 2, status: 'pending-upgrade' },
      ]),
    }),
    '0',
  );
  assert.equal(
    runRotationHelper('Select-LastDeployedRevision -HistoryJson $fixture.json', { json: '' }),
    '0',
  );

  // BUT "no deployed revision" is two releases, not one, and the round before this answered 0
  // for both. `helm rollback` marks the deployed revision `superseded` BEFORE it attempts the
  // rollback, so a MANUAL rollback that then fails leaves a cell that has rotated with no
  // deployed revision at all. Answering 0 there drops the sticky kid, the next upgrade renders
  // the values-file default, and the rotation is reverted by a run that reports success --
  // the retirement-that-was-a-no-op shape this lane already fixed once. The discriminator is
  // "has this release EVER been deployed", not "is there a deployed revision now".
  assert.match(
    selectionFailure([
      { revision: 1, status: 'superseded' },
      { revision: 2, status: 'superseded' },
      { revision: 3, status: 'failed' },
    ]),
    /^refused: Helm history for this release is not settled: no revision is in status deployed.*1 \(superseded\), 2 \(superseded\)/u,
  );
  // An uninstall counts as evidence for the same reason: `uninstalled` and `uninstalling` are
  // only reached by moving a revision out of `deployed`. A status this list has never heard of
  // counts too, so a Helm that grows one fails closed instead of rejoining the 0 path.
  assert.match(
    selectionFailure([{ revision: 1, status: 'uninstalled' }]),
    /^refused: .*1 \(uninstalled\)/u,
  );
  assert.match(
    selectionFailure([{ revision: 1, status: 'some-future-helm-status' }]),
    /^refused: .*1 \(some-future-helm-status\)/u,
  );
  // And the first install this exception exists for is still not refused, so the guard cannot
  // pass by refusing every history without a deployed revision.
  assert.equal(selectionFailure([{ revision: 1, status: 'pending-install' }]), 'revision=0');

  // Reading the kid out of a revision's values: absent at any level means carry nothing.
  const kidOf = (values) =>
    runRotationHelper('Get-OperatorAssertionActiveKidFromValues -ValuesJson $fixture.json', {
      json: JSON.stringify(values),
    });
  assert.equal(kidOf({ tenancy: { operatorAssertionActiveKid: 'newkid' } }), 'newkid');
  assert.equal(kidOf({ tenancy: { rolloutNonce: 'x' } }), '');
  assert.equal(kidOf({}), '');
  // The read-back is returned EXACTLY as the release holds it. This used to be `.Trim()`ed,
  // which normalised away the one value the `\z` anchor exists to catch before the grammar
  // ever saw it -- so the anchor was only exercised on values typed on the command line and
  // bypassed on the one path where the value comes from outside this repository. Compared
  // through ConvertTo-Json because the surrounding harness trims stdout.
  assert.equal(
    runRotationHelper(
      'ConvertTo-Json -Compress (Get-OperatorAssertionActiveKidFromValues -ValuesJson $fixture.json)',
      { json: JSON.stringify({ tenancy: { operatorAssertionActiveKid: '  padded  ' } }) },
    ),
    '"  padded  "',
  );
});

/**
 * Runs the full sticky-kid wrapper against a FAKE helm and reports what it did.
 *
 * The selector and the values parser were behaviour-tested one round before this and the
 * composition of the two was not, which is not a smaller hole than the one it replaced: a
 * wrapper that dropped `--revision`, read a revision other than the one it selected, or
 * returned a constant, kept every gate green. The fake records the exact argument vector it
 * is handed, so those are all visible rather than argued about.
 */
function runStickyKidWrapper(fixture) {
  return JSON.parse(
    runRotationHelper(
      [
        '$global:helmCalls = @()',
        '$fakeHelm = {',
        '  param($helmArguments)',
        "  $global:helmCalls += (@($helmArguments) -join ' ')",
        "  if ($helmArguments[0] -eq 'history') {",
        '    return [pscustomobject]@{',
        '      ExitCode = [int]$fixture.historyExitCode; Output = [string]$fixture.historyJson',
        '    }',
        '  }',
        '  return [pscustomobject]@{',
        '    ExitCode = [int]$fixture.valuesExitCode; Output = [string]$fixture.valuesJson',
        '  }',
        '}',
        "$kid = ''",
        "$failure = ''",
        'try {',
        '  $kid = Resolve-DeployedOperatorAssertionKid -Release $fixture.release -Namespace $fixture.namespace -InvokeHelm $fakeHelm',
        '} catch {',
        '  $failure = [string]$_.Exception.Message',
        '}',
        'ConvertTo-Json -Compress ([ordered]@{',
        '  kid = [string]$kid',
        '  failure = $failure',
        "  calls = (@($global:helmCalls) -join '|')",
        '})',
      ].join('\n'),
      fixture,
    ),
  );
}

test('the sticky-kid wrapper reads the revision it selected, and the rehearsal plans that exact read', () => {
  // Release and namespace are taken from the rehearsal's own plan rather than hardcoded, so
  // the plan and the run can be compared as strings at the end of this test.
  const rehearsal = runScript(
    [
      '-Phase',
      'Runtime',
      '-DryRun',
      '-RunId',
      'sticky-kid-plan-equivalence',
      '-EnvironmentName',
      'veyviz-staging',
      '-PrivateConfigPath',
      '<PRIVATE_CONFIG>',
    ],
    stagingPrivateConfig(),
  );
  const rehearsalOutput = `${rehearsal.stdout}\n${rehearsal.stderr}`;
  assert.equal(rehearsal.status, 0, rehearsalOutput);
  const plannedHistory = rehearsalOutput.match(
    /\[DRY-RUN\]\[Runtime\] helm history [^\r\n]+/u,
  )?.[0];
  const plannedValues = rehearsalOutput.match(
    /\[DRY-RUN\]\[Runtime\] helm get values [^\r\n]+/u,
  )?.[0];
  assert.ok(plannedHistory, 'the rehearsal must plan the history read the real run performs');
  assert.ok(plannedValues, 'the rehearsal must plan the values read the real run performs');
  const plannedHistoryArguments = plannedHistory.replace('[DRY-RUN][Runtime] helm ', '');
  const plannedValuesArguments = plannedValues.replace('[DRY-RUN][Runtime] helm ', '');
  const release = plannedHistoryArguments.split(' ')[1];
  const namespace = plannedHistoryArguments.split(' ')[3];

  const wrapper = (overrides) =>
    runStickyKidWrapper({
      release,
      namespace,
      historyExitCode: 0,
      historyJson: JSON.stringify([
        { revision: 1, status: 'superseded' },
        { revision: 2, status: 'deployed' },
      ]),
      valuesExitCode: 0,
      valuesJson: JSON.stringify({ tenancy: { operatorAssertionActiveKid: 'newkid' } }),
      ...overrides,
    });

  const ordinary = wrapper({});
  assert.equal(ordinary.failure, '', ordinary.failure);
  assert.equal(ordinary.kid, 'newkid');
  assert.deepEqual(ordinary.calls.split('|'), [
    `history ${release} --namespace ${namespace} --output json`,
    `get values ${release} --namespace ${namespace} --revision 2 --output json`,
  ]);

  // The values read is pinned to the revision the SELECTOR chose, not to the newest one and
  // not to a fixed number that happens to match the ordinary case. Here the newest revision
  // is 4 and the two are only distinguishable because the failed 3 sits between them.
  const afterRollback = wrapper({
    historyJson: JSON.stringify([
      { revision: 1, status: 'superseded' },
      { revision: 2, status: 'superseded' },
      { revision: 3, status: 'failed' },
      { revision: 4, status: 'deployed' },
    ]),
    valuesJson: JSON.stringify({ tenancy: { operatorAssertionActiveKid: 'rolled-back' } }),
  });
  assert.equal(afterRollback.failure, '', afterRollback.failure);
  assert.equal(afterRollback.kid, 'rolled-back');
  assert.match(afterRollback.calls, /--revision 4 --output json$/u);

  // THE PLAN EQUIVALENCE. The rehearsal cannot know a revision number without a cluster, so
  // that one token is a shared placeholder; everything else must be the same argument vector,
  // in the same order. A rehearsal that prints a command the run does not issue is a
  // rehearsal of a different run, and this override outranks every -f value file.
  assert.equal(plannedHistoryArguments, ordinary.calls.split('|')[0]);
  assert.equal(
    plannedValuesArguments,
    ordinary.calls.split('|')[1].replace('--revision 2', '--revision <last-deployed>'),
  );

  // No release at all: carry nothing forward, and do not go on to read values off a release
  // whose history could not be read. One call, not two.
  const firstInstall = wrapper({ historyExitCode: 1, historyJson: '' });
  assert.equal(firstInstall.kid, '');
  assert.equal(firstInstall.failure, '');
  assert.equal(firstInstall.calls.split('|').length, 1);

  // Nothing ever reached deployed: same answer, and the values read is still skipped.
  const neverDeployed = wrapper({
    historyJson: JSON.stringify([{ revision: 1, status: 'failed' }]),
  });
  assert.equal(neverDeployed.kid, '');
  assert.equal(neverDeployed.calls.split('|').length, 1);

  // A cell that HAS been live and has no deployed revision left -- a manual rollback that
  // failed -- is NOT that case, and refuses THROUGH the wrapper. Answering '' here is what
  // silently reverts a rotation: the next upgrade renders the values-file default and the
  // gateway signs the retired kid on a run that reports success.
  const failedRollback = wrapper({
    historyJson: JSON.stringify([
      { revision: 1, status: 'superseded' },
      { revision: 2, status: 'superseded' },
      { revision: 3, status: 'failed' },
    ]),
  });
  assert.equal(failedRollback.kid, '');
  assert.match(failedRollback.failure, /no revision is in status deployed/u);
  assert.equal(failedRollback.calls.split('|').length, 1);

  // An unsettled history refuses THROUGH the wrapper, not only inside the selector, and it
  // refuses before reading any values -- the point is that no kid is carried forward.
  const unsettled = wrapper({
    historyJson: JSON.stringify([
      { revision: 1, status: 'deployed' },
      { revision: 2, status: 'pending-upgrade' },
    ]),
  });
  assert.equal(unsettled.kid, '');
  assert.match(unsettled.failure, /not settled/u);
  assert.equal(unsettled.calls.split('|').length, 1);

  // A values read that fails is not a silent ''. Carrying nothing forward here would render
  // the values-file default and send the gateway back to the retired kid.
  const unreadableValues = wrapper({ valuesExitCode: 1, valuesJson: '' });
  assert.equal(unreadableValues.kid, '');
  assert.match(unreadableValues.failure, /could not read the deployed operator-assertion/u);

  // A deployed kid outside the override grammar cannot be re-asserted through --set-string
  // as itself, so it is refused rather than mangled back onto the release.
  const unrepeatableKid = wrapper({
    valuesJson: JSON.stringify({ tenancy: { operatorAssertionActiveKid: '{a}' } }),
  });
  assert.equal(unrepeatableKid.kid, '');
  assert.match(unrepeatableKid.failure, /'\{a\}', cannot be carried forward/u);

  // The grammar is applied to the read-back AS RECEIVED. A trailing newline used to be
  // trimmed off before the check, so the `\z` anchor -- whose entire purpose is that value --
  // was never exercised on the one path where the value comes from outside this repository.
  const paddedKidOnRelease = wrapper({
    valuesJson: JSON.stringify({ tenancy: { operatorAssertionActiveKid: 'newkid\n' } }),
  });
  assert.equal(paddedKidOnRelease.kid, '');
  assert.match(paddedKidOnRelease.failure, /cannot be carried forward/u);
});

test('the rotation override grammar refuses every value Helm would silently rewrite', () => {
  // Measured against a read-only Helm render, not reasoned about: `{a}` arrives as `[a]` and
  // `a"b` arrives as `ab`. Tenancy accepts `[a]` as a ring kid, so the gateway would sign a
  // kid the operator never typed and no ring holds, on a deploy that reported success.
  // The old rule was `^[^,=\s]+$`, which admits every value in the first list below.
  const refused = [
    '{a}',
    '[a]',
    'a"b',
    "a'b",
    'a\\b',
    'a`b',
    'a$b',
    '<newkid>',
    'a,b',
    'a=b',
    'a b',
    '',
    '   ',
    // A single trailing newline, which is the case an anchor of `$` lets through:
    // PowerShell/.NET `$` matches BEFORE one final newline, so `^[A-Za-z0-9._-]+$` returns
    // true for "a\n" and the grammar's own allowed-character sentence was false. Every
    // consumer trims, so this one could not have caused a wrong-kid outage -- it is here
    // because a rule that does not do what it says is the thing that gets relied on next.
    'a\n',
    '\na',
  ];
  const accepted = ['primary', 'newkid', 'rotated-2026w33', 'rotate-20260811-deliver', 'k.1_2-3'];
  const verdicts = JSON.parse(
    runRotationHelper(
      'ConvertTo-Json -Compress @($fixture.cases | ForEach-Object { [bool](Test-RotationOverrideValue $_) })',
      { cases: [...refused, ...accepted] },
    ),
  );
  assert.deepEqual(
    verdicts,
    [...refused.map(() => false), ...accepted.map(() => true)],
    'a value outside this grammar reaches Helm as a different value, and the rotation reports success while every approval fails closed',
  );
});

/**
 * Runs one expression against the dot-sourced Foundation edge-selection helpers, with the
 * fixture handed over as a file for the same reason `runRotationHelper` does it: the strings
 * being probed are terraform resource addresses full of quotes and brackets, which is exactly
 * what Windows argv quoting mangles.
 */
function runEdgeSelectionHelper(expression, input) {
  const dir = mkdtempSync(path.join(tmpdir(), 'veyviz-edge-selection-'));
  const inputPath = path.join(dir, 'input.json').replace(/\\/gu, '/');
  writeFileSync(inputPath, JSON.stringify(input), 'utf8');
  try {
    const run = spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `$ErrorActionPreference = 'Stop'; Set-StrictMode -Version 2.0; ` +
          `. './tools/deploy/foundation-edge-selection.ps1'; ` +
          `$fixture = Get-Content -Raw '${inputPath}' | ConvertFrom-Json; ` +
          expression,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    return run.stdout.trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Drives the whole Foundation edge decision against a FAKE terraform and reports what it did.
 *
 * The parser alone is not the property that matters. A wrapper that read a different
 * directory, ignored the exit code, or returned a constant `false` would keep the parser's
 * own tests green while planning the destruction of the public edge -- so the fake records
 * the exact argument vector it was handed, and that vector is asserted rather than argued
 * about.
 */
function runFoundationEdgeDecision(fixture) {
  return JSON.parse(
    runEdgeSelectionHelper(
      [
        '$global:terraformCalls = @()',
        '$fakeTerraform = {',
        '  param($terraformArguments)',
        "  $global:terraformCalls += (@($terraformArguments) -join ' ')",
        '  return [pscustomobject]@{',
        '    ExitCode = [int]$fixture.exitCode; Output = [string]$fixture.stateList',
        '  }',
        '}',
        '$edge = $null',
        "$failure = ''",
        'try {',
        '  $edge = Resolve-FoundationCreateGlobalEdge -TerraformDir $fixture.terraformDir -InvokeTerraform $fakeTerraform',
        '} catch {',
        '  $failure = [string]$_.Exception.Message',
        '}',
        'ConvertTo-Json -Compress ([ordered]@{',
        '  edge = if ($null -eq $edge) { "" } else { [string]$edge }',
        '  failure = $failure',
        "  calls = (@($global:terraformCalls) -join '|')",
        '})',
      ].join('\n'),
      fixture,
    ),
  );
}

test('Foundation reads create_global_edge off the state instead of forcing it false', () => {
  // THE DEFECT THIS CLOSES, measured on the real staging cell and never applied. The tfvars
  // set create_global_edge=true; the Foundation phase overrode it with `false`; the module is
  // gated on `count = var.create_global_edge ? 1 : 0`. Planning Foundation against a state
  // that already holds `module.global_edge` therefore put that module at count 0 and landed
  // every edge resource in the destroy set -- `Plan: 8 to add, 0 to change, 34 to destroy`,
  // which is both global addresses, the forwarding rules, the certificates, the trust config
  // and all ten backend services. The entire public front door, from a phase that reports
  // success.
  const populated = runFoundationEdgeDecision({
    terraformDir: 'D:/repo/deploy/terraform/envs/prod',
    exitCode: 0,
    stateList: [
      'data.google_client_config.default',
      'google_project_service.services["container.googleapis.com"]',
      'module.tenant_cell.google_secret_manager_secret.iam_internal_service_token',
      'module.global_edge[0].google_compute_global_address.ingest[0]',
      'module.global_edge[0].google_compute_global_forwarding_rule.ingest[0]',
    ].join('\n'),
  });
  assert.equal(populated.failure, '');
  assert.equal(populated.edge, 'True');

  // AND THE GREENFIELD BEHAVIOUR MUST NOT MOVE, which is why the override is not simply
  // deleted. The phase split exists because Foundation has to land before the DNS records and
  // certificates the Edge phase needs, and on a fresh project there is nothing to destroy.
  // An empty state is not an error and not an unknown -- terraform succeeded and found
  // nothing -- so it answers false, exactly as the hardcoded value used to.
  const greenfield = runFoundationEdgeDecision({
    terraformDir: 'D:/repo/deploy/terraform/envs/prod',
    exitCode: 0,
    stateList: '',
  });
  assert.equal(greenfield.failure, '');
  assert.equal(greenfield.edge, 'False');

  // A cell that has been built but has no edge yet is the same answer for the same reason.
  const noEdgeYet = runFoundationEdgeDecision({
    terraformDir: 'D:/repo/deploy/terraform/envs/prod',
    exitCode: 0,
    stateList: [
      'module.gke_foundation.google_container_cluster.primary',
      'module.tenant_cell.google_secret_manager_secret.iam_internal_service_token',
    ].join('\n'),
  });
  assert.equal(noEdgeYet.failure, '');
  assert.equal(noEdgeYet.edge, 'False');

  // The read is `state list` in the directory it was given, and it is asked once. A wrapper
  // that read some other directory would answer about some other cell.
  assert.equal(
    populated.calls,
    '-chdir=D:/repo/deploy/terraform/envs/prod state list',
    'the decision must be taken from the state of the directory the plan is built in',
  );
});

test('an unreadable or unrecognised Terraform state refuses instead of answering false', () => {
  // THE DIRECTION IS THE POINT. Both of these could be made to "work" by treating anything
  // unreadable as "no edge here", and that single fallback reproduces the 34-destroy plan
  // from a run whose output looks clean. The cost of refusing is one explicit re-run against
  // a state the operator can read; the cost of guessing is the public front door.

  // Non-zero exit. `terraform state list` fails when the working directory is initialised
  // against another backend, when credentials are missing, and when the state is locked --
  // all states this cannot see into, and the first is not hypothetical in this repository:
  // `deploy/terraform/envs/prod` is ONE directory shared by every target and remembers
  // whichever backend was configured last.
  const unreadable = runFoundationEdgeDecision({
    terraformDir: 'D:/repo/deploy/terraform/envs/prod',
    exitCode: 1,
    stateList: '',
  });
  assert.equal(unreadable.edge, '');
  assert.match(
    unreadable.failure,
    /terraform state list failed \(exit 1\).*Refusing to plan create_global_edge=false on an unknown state/su,
  );

  // Exit 0 with output that is not a list of resource addresses. Every line terraform prints
  // here is an address; prose is a shape this does not understand, and reading it as "zero
  // edge resources" is the same wrong answer arrived at more quietly.
  for (const stateList of [
    'Error: Backend initialization required, please run "terraform init"',
    'No state file was found!',
    'Acquiring state lock. This may take a few moments...',
  ]) {
    const garbage = runFoundationEdgeDecision({
      terraformDir: 'D:/repo/deploy/terraform/envs/prod',
      exitCode: 0,
      stateList,
    });
    assert.equal(garbage.edge, '', `must not answer from unrecognised output: ${stateList}`);
    assert.match(garbage.failure, /is not a resource address/u);
  }

  // The refusal is not reachable by refusing everything: a real address list still parses,
  // and a line that merely resembles the edge module is correctly NOT the edge module.
  const verdicts = JSON.parse(
    runEdgeSelectionHelper(
      'ConvertTo-Json -Compress @($fixture.cases | ForEach-Object { [bool](Test-TerraformStateHoldsGlobalEdge -StateListOutput $_) })',
      {
        cases: [
          'module.global_edge[0].google_compute_target_https_proxy.ingest[0]',
          'module.global_edge.google_compute_url_map.ingest',
          'module.global_edge',
          // Not the edge: the character after the module name has to end the name, or a
          // module called `global_edge_extra` would keep an unrelated cell's Foundation plan
          // from ever building its own edge.
          'module.global_edge_extra.google_compute_url_map.ingest',
          'module.tenant_cell.my_global_edge_thing.ingest',
          'google_project_service.services["compute.googleapis.com"]',
        ],
      },
    ),
  );
  assert.deepEqual(verdicts, [true, true, true, false, false, false]);
});

test('the Foundation rehearsal plans the state read and never rehearses a constant edge value', () => {
  // A -DryRun initialises no backend and issues no terraform command, so it has NO state to
  // read. Printing `false` there would rehearse the destructive plan and printing `true`
  // would rehearse a plan a greenfield run never builds, so the rehearsal names where the
  // value comes from instead -- and it must still show the read it stands in for, or the
  // rehearsal is of a different run.
  const rehearsal = runScript(
    [
      '-Phase',
      'Foundation',
      '-DryRun',
      '-RunId',
      'foundation-edge-plan-equivalence',
      '-EnvironmentName',
      'veyviz-staging',
      '-PrivateConfigPath',
      '<PRIVATE_CONFIG>',
    ],
    stagingPrivateConfig(),
  );
  const output = `${rehearsal.stdout}\n${rehearsal.stderr}`;
  assert.equal(rehearsal.status, 0, output);

  const plannedRead = output.match(/\[DRY-RUN\]\[Foundation\] terraform [^\r\n]*state list/u)?.[0];
  assert.ok(plannedRead, `the rehearsal must plan the state read:\n${output}`);

  // The directory it plans to read is the directory it plans to build the plan in. Two
  // independent literals is how a rehearsal starts rehearsing a different working directory.
  const plannedPlan = output.match(
    /\[DRY-RUN\]\[Foundation\] terraform ([^\r\n]*?) plan [^\r\n]*/u,
  );
  assert.ok(plannedPlan, `the rehearsal must plan the Foundation plan:\n${output}`);
  assert.ok(
    plannedRead.includes(plannedPlan[1]),
    `state read ${plannedRead} must target the same -chdir as ${plannedPlan[0]}`,
  );

  assert.match(plannedPlan[0], /-var=create_global_edge=<from-terraform-state>/u);
  assert.doesNotMatch(output, /create_global_edge=(true|false)/u);

  // And a rehearsal executes nothing. The state read is printed, never issued -- if it had
  // been, this run would have needed a backend, credentials and a cell.
  assert.doesNotMatch(output, /Terraform Foundation approval digest/u);
});

test('Builds can submit from the connected repository without uploading local source', () => {
  // The whole point of the mode: no bytes leave this machine. If a future edit
  // re-introduces a staging-dir upload on this path, the deploy silently starts
  // depending on the operator's uplink again, which is what cost a session on
  // 2026-08-12. So the two source arguments must be mutually exclusive by
  // construction, not by convention.
  assert.match(
    source,
    /\$firstPartySourceArguments = @\("--gcs-source-staging-dir=\$sourceStagingDir"\)/u,
  );
  assert.match(source, /\$firstPartySourceArguments = @\("--revision=\$sourceRevision"\)/u);
  assert.match(
    source,
    /'builds', 'submit', \$firstPartySource, "--project=\$project", "--region=\$region",\s*\r?\n\s*"--service-account=\$releaseServiceAccount"\s*\r?\n\s*\) \+ \$firstPartySourceArguments/u,
    'the first-party submit must take its source arguments from $firstPartySourceArguments, not a hardcoded staging dir',
  );

  // Refusing the combination is what keeps "nothing is uploaded" true. Both
  // together would tar the worktree AND name a repository, and gcloud would
  // pick one of them silently.
  assert.match(
    source,
    /if \(\$SourceRepositoryResource -and \$UseGitArchiveSource\) \{\s*\r?\n\s*throw /u,
  );

  // The revision is the provenance commit by SHA. A branch name here would let a
  // push landing mid-deploy move what gets built out from under the RunId, while
  // every evidence file still recorded the old commit.
  assert.match(source, /--revision=\$sourceRevision/u);
  assert.doesNotMatch(source, /--revision=\$\(?buildSource\.branch/u);

  // And the resource must belong to this deploy's own project and region. A
  // repository resource is a plain string; without this check a stale copy of a
  // command could build another project's repository under this RunId's name.
  assert.match(
    source,
    /\^projects\/\{0\}\/locations\/\{1\}\/connections\/\[\^\/\]\+\/repositories\/\[\^\/\]\+\$/u,
  );
  assert.match(source, /\[regex\]::Escape\(\$project\), \[regex\]::Escape\(\$region\)/u);
});

test('remote manifest preflight binds current pushed staging source before release initialization', () => {
  const preflight = source.slice(source.indexOf("if ($project -ceq 'veyviz-staging') {", source.indexOf("Assert-Tool 'node'")), source.indexOf('Initialize-ReleaseRun', source.indexOf("Assert-Tool 'node'")));
  assert(preflight.indexOf('Get-SourceProvenance -RequirePushed') < preflight.indexOf('Invoke-RemoteManifestPreflight'));
  assert(preflight.indexOf('Get-ReleaseConfigSnapshot') < preflight.indexOf('Invoke-RemoteManifestPreflight'));
  assert.match(preflight, /-SourceRevision \$manifestPreflightSource\.commit -ConfigDigest \$manifestPreflightConfig\.digest/u);
  assert.match(source, /if \(\$project -ceq 'veyviz-staging' -and -not \$SourceRepositoryResource\)\s*\{\s*throw/u);
  assert.match(source.slice(source.indexOf('function Get-ReleaseConfigSnapshot'), source.indexOf('function Assert-RemoteWebPreflightReceipt')), /cloudbuild\.manifest-preflight\.yaml/u);
  const configText = readFileSync('cloudbuild.manifest-preflight.yaml', 'utf8');
  const config = yaml.load(configText);
  const referenced = [...new Set([...configText.matchAll(/\$\{(_[A-Z0-9_]+)\}/gu)].map((match) => match[1]))].sort();
  assert.deepEqual(Object.keys(config.substitutions).sort(), referenced);
  assert.match(config.steps[0].args[1], /test '\$\{PROJECT_ID\}' = 'veyviz-staging'/u);
  assert.match(config.steps[0].args[1], /sha256sum -c -/u);
  assert.match(config.steps[1].args[1], /command -v kubectl/u);
  assert.match(config.steps[2].args[1], /--ignore-scripts js-yaml@4\.1\.1 prettier@3\.6\.2/u);
  assert.deepEqual(config.steps.slice(3).map(({ entrypoint, args }) => ({ entrypoint, args })), [
    { entrypoint: 'node', args: ['tools/deploy/render-greenfield-target-profile.mjs', '--environments', '--check', '--env', 'veyviz-staging'] },
    { entrypoint: 'node', args: ['tools/k8s/validate-production-day-one-parity.mjs'] },
    { entrypoint: 'node', args: ['tools/k8s/validate-all-kustomize.mjs'] },
    { entrypoint: 'node', args: ['tools/deploy/audit-helm-runtime-bundle-parity.mjs', '--enforce'] },
  ]);
  assert(config.steps.every(({ name }) => /@sha256:[a-f0-9]{64}$/u.test(name)));
  assert.equal(config.images, undefined);
});

test('held Reports controller resource withdrawal refuses the next transaction and preserves the bounded atomic transaction', (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'runtime-resource-admission-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  const script = path.join(directory, 'check.ps1');
  const stop = path.join(directory, 'resource-stop.json');
  writeFileSync(script, [
    "$ErrorActionPreference='Stop';Set-StrictMode -Version Latest",
    `$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile(${quote(path.resolve(scriptPath))},[ref]$tokens,[ref]$errors);if($errors.Count){throw 'source syntax error'}`,
    "$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq Assert-RuntimeControllerResourceAdmission);if($fn.Count-ne1){throw 'exact function required'};Set-Item -LiteralPath Function:Assert-RuntimeControllerResourceAdmission -Value $fn[0].Body.GetScriptBlock()",
    "Remove-Item Env:ROOT_RUNTIME_RESOURCE_STOP_PATH -ErrorAction SilentlyContinue;Assert-RuntimeControllerResourceAdmission",
    `$env:ROOT_RUNTIME_RESOURCE_STOP_PATH=${quote(stop)};Assert-RuntimeControllerResourceAdmission`,
    `[IO.File]::WriteAllText(${quote(stop)},'{}');try{Assert-RuntimeControllerResourceAdmission;throw 'withdrawn admission accepted'}catch{if($_.Exception.Message-cne'Runtime controller resource admission was withdrawn before Helm; transaction not started.'){throw}}`,
    "'resource-admission-PASS'",
  ].join('\n'));
  const result = spawnSync('pwsh', ['-NoProfile', '-File', script], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /resource-admission-PASS/u);
  const budget = source.indexOf('        $hubRuntimeTimeout = Assert-HeldReportsRuntimeOperationBudget');
  const gate = source.indexOf('        Assert-RuntimeControllerResourceAdmission', budget);
  const transaction = source.indexOf("            'upgrade', $release, $chartPath", gate);
  const readback = source.indexOf('        Assert-HelmReleaseHealthy -Release $release', transaction);
  assert.ok(budget >= 0 && gate > budget && transaction > gate && readback > transaction);
  assert.doesNotMatch(source.slice(transaction, readback), /Assert-RuntimeControllerResourceAdmission/u);
});

for(const budgetOwner of ['reportsContainmentHold','identityComponentReuse'])test((budgetOwner==='identityComponentReuse'?'identity':'held Reports')+' operation budget preserves pinned per-attempt lease strings and refuses changed custody', (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'held-reports-budget-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  const budget = {
    ...HELD_OPERATION_BUDGET,
    kind:budgetOwner==='identityComponentReuse'?'identity-runtime-operation-budget-v1':HELD_OPERATION_BUDGET.kind,
    attempt: 'stg133-20261010-' + crypto.randomUUID(), executorCommit: 'a'.repeat(40),
    issuedAtUtc: new Date(Date.now() - 60000).toISOString(),
    hardDeadlineUtc: new Date(Date.now() + 3540000).toISOString(),
  };
  // Freeze both endpoints from the same instant, independently of the calendar date.
  budget.hardDeadlineUtc = new Date(Date.parse(budget.issuedAtUtc) + 3600000).toISOString();
  const custodyPath = path.join(directory, 'custody.json');
  const iterationPath = path.join(directory, 'iteration.json');
  writeFileSync(iterationPath, JSON.stringify({ attempt: budget.attempt, executorCommit: budget.executorCommit, [budgetOwner]: { operationBudget: budget } }));
  writeFileSync(custodyPath, JSON.stringify({ selectedImages: { sourceControl: { executorCommit: budget.executorCommit }, unsignedIteration: { path: iterationPath, sha256: crypto.createHash('sha256').update(readFileSync(iterationPath)).digest('hex') }, [budgetOwner]: { operationBudget: budget } } }));
  const script = path.join(directory, 'check.ps1');
  writeFileSync(script, [
    "$ErrorActionPreference='Stop';Set-StrictMode -Version Latest",
    `$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile(${quote(path.resolve(scriptPath))},[ref]$tokens,[ref]$errors);if($errors.Count){throw 'source syntax error'}`,
    "foreach($name in @('ConvertTo-SigningContinuationCanonicalJson','Assert-HeldReportsRuntimeOperationBudget')){$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $name);if($fn.Count-ne1){throw 'exact function required'};Set-Item -LiteralPath ('Function:'+$name) -Value $fn[0].Body.GetScriptBlock()}",
    `$ReviewedRuntimeCustodyPath=${quote(custodyPath)};$DisableAtomicRollback=$false`,
    "function Bind-CustodyHash {$script:ReviewedRuntimeCustodySha256=(Get-FileHash -LiteralPath $ReviewedRuntimeCustodyPath -Algorithm SHA256).Hash.ToLowerInvariant()};Bind-CustodyHash",
    "if((Assert-HeldReportsRuntimeOperationBudget)-cne'10m'){throw 'exact original budget rejected'}",
    "$original=[IO.File]::ReadAllText($ReviewedRuntimeCustodyPath);$case=$original|ConvertFrom-Json -DateKind String;$case.selectedImages.reportsContainmentHold.operationBudget.rollbackTimeoutSeconds=599;$case|ConvertTo-Json -Depth 10|Set-Content -LiteralPath $ReviewedRuntimeCustodyPath;Bind-CustodyHash;try{Assert-HeldReportsRuntimeOperationBudget;throw 'changed budget accepted'}catch{if($_.Exception.Message-cne'Held Reports exact upgrade rollback readback budget refused'){throw}}",
    "[IO.File]::WriteAllText($ReviewedRuntimeCustodyPath,$original);Bind-CustodyHash;$DisableAtomicRollback=$true;try{Assert-HeldReportsRuntimeOperationBudget;throw 'rollback disable accepted'}catch{if($_.Exception.Message-cne'Held Reports exact upgrade rollback readback budget refused'){throw}};$DisableAtomicRollback=$false",
    `$iterationOriginal=[IO.File]::ReadAllText(${quote(iterationPath)});[IO.File]::AppendAllText(${quote(iterationPath)},' ');try{Assert-HeldReportsRuntimeOperationBudget;throw 'changed iteration bytes accepted'}catch{if($_.Exception.Message-cne'Held Reports operation iteration bytes changed'){throw}};[IO.File]::WriteAllText(${quote(iterationPath)},$iterationOriginal)`,
    `function Set-LeaseCase($Field,$Value){$case=$original|ConvertFrom-Json -DateKind String;$case.selectedImages.reportsContainmentHold.operationBudget.$Field=$Value;$i=$iterationOriginal|ConvertFrom-Json -DateKind String;$i.reportsContainmentHold.operationBudget=$case.selectedImages.reportsContainmentHold.operationBudget;$i|ConvertTo-Json -Depth 20|Set-Content -LiteralPath ${quote(iterationPath)};$case.selectedImages.unsignedIteration.sha256=(Get-FileHash -LiteralPath ${quote(iterationPath)} -Algorithm SHA256).Hash.ToLowerInvariant();$case|ConvertTo-Json -Depth 20|Set-Content -LiteralPath $ReviewedRuntimeCustodyPath;Bind-CustodyHash}`,
    "foreach($caseName in @('future','expired','overlong','crossAttempt','crossExecutor','short')){$field='hardDeadlineUtc';$value=[DateTimeOffset]::UtcNow.AddSeconds(1888).ToString('yyyy-MM-ddTHH:mm:ss.fffZ');$expected='Held Reports actual remaining operation budget is too short';if($caseName-eq'future'){$field='issuedAtUtc';$value=[DateTimeOffset]::UtcNow.AddMinutes(1).ToString('yyyy-MM-ddTHH:mm:ss.fffZ');$expected='Held Reports finite operation lease invalid expired future or overlong'};if($caseName-eq'expired'){$value=[DateTimeOffset]::UtcNow.AddSeconds(-1).ToString('yyyy-MM-ddTHH:mm:ss.fffZ');$expected='Held Reports finite operation lease invalid expired future or overlong'};if($caseName-eq'overlong'){$value=[DateTimeOffset]::UtcNow.AddHours(2).ToString('yyyy-MM-ddTHH:mm:ss.fffZ');$expected='Held Reports finite operation lease invalid expired future or overlong'};if($caseName-eq'crossAttempt'){$field='attempt';$value='stg133-20261010-'+[Guid]::NewGuid().ToString();$expected='Held Reports operation lease attempt or executor changed'};if($caseName-eq'crossExecutor'){$field='executorCommit';$value='bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';$expected='Held Reports operation lease attempt or executor changed'};Set-LeaseCase $field $value;try{Assert-HeldReportsRuntimeOperationBudget;throw ('invalid lease accepted '+$caseName)}catch{if($_.Exception.Message-cne$expected){throw}}}",
    `[IO.File]::WriteAllText(${quote(iterationPath)},$iterationOriginal);[IO.File]::WriteAllText($ReviewedRuntimeCustodyPath,$original);Bind-CustodyHash`,
    "[IO.File]::AppendAllText($ReviewedRuntimeCustodyPath,' ');try{Assert-HeldReportsRuntimeOperationBudget;throw 'changed bytes accepted'}catch{if($_.Exception.Message-cne'Actual runtime custody changed before first effect'){throw}}",
    "'exact-json-budget-and-rollback-PASS'",
  ].join('\n').replaceAll('reportsContainmentHold',budgetOwner));
  const result = spawnSync('pwsh', ['-NoProfile', '-File', script], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /exact-json-budget-and-rollback-PASS/u);
});

test('held Reports operation budget rejects stale future overlong and cross-attempt leases with exact reserve', () => {
  const now = Date.UTC(2030, 0, 1);
  const attempt = 'stg133-20261010-' + crypto.randomUUID();
  const executorCommit = 'a'.repeat(40);
  const budget = { ...HELD_OPERATION_BUDGET, attempt, executorCommit,
    issuedAtUtc: new Date(now - 1000).toISOString(), hardDeadlineUtc: new Date(now + 3599000).toISOString() };
  const iteration = { attempt, executorCommit, reportsContainmentHold: { operationBudget: budget } };
  const selection = { sourceControl: { executorCommit }, reportsContainmentHold: { operationBudget: budget } };
  assert.equal(assertHeldReportsOperationBudget(selection, { iteration, now, atFirstEffect: true }), budget);
  for (const delta of [
    { rollbackTimeoutSeconds: 599 }, { maximumLeaseSeconds: 3601 }, { rootReviewed: false },
    { attempt: 'stg133-20261010-' + crypto.randomUUID() }, { executorCommit: 'b'.repeat(40) },
    { issuedAtUtc: new Date(now + 1).toISOString() },
    { hardDeadlineUtc: new Date(now - 1).toISOString() },
    { hardDeadlineUtc: new Date(now + 3600000).toISOString() },
    { issuedAtUtc: 'not-a-time' }, { extraAuthority: true },
  ]) {
    const changed = { ...budget, ...delta };
    assert.throws(() => assertHeldReportsOperationBudget({ ...selection, reportsContainmentHold: { operationBudget: changed } }, { iteration: { ...iteration, reportsContainmentHold: { operationBudget: changed } }, now, atFirstEffect: true }));
  }
  assert.throws(() => assertHeldReportsOperationBudget(selection, { iteration: { ...iteration, reportsContainmentHold: { operationBudget: { ...budget, hardDeadlineUtc: new Date(now + 3500000).toISOString() } } }, now }), /iteration operation lease changed/);
  const exact = { ...budget, hardDeadlineUtc: new Date(now + 1890000).toISOString() };
  assert.doesNotThrow(() => assertHeldReportsOperationBudget({ ...selection, reportsContainmentHold: { operationBudget: exact } }, { iteration: { ...iteration, reportsContainmentHold: { operationBudget: exact } }, now, atFirstEffect: true }));
  const short = { ...exact, hardDeadlineUtc: new Date(now + 1889000).toISOString() };
  assert.throws(() => assertHeldReportsOperationBudget({ ...selection, reportsContainmentHold: { operationBudget: short } }, { iteration: { ...iteration, reportsContainmentHold: { operationBudget: short } }, now, atFirstEffect: true }), /remaining upgrade rollback/);
});

test('Reports isolated native sandbox phase admits only exact Cloud source and refuses unrelated effects', (t) => {
  if (process.platform !== 'linux') return t.skip('Cloud Linux source check only');
  const root = '/workspace';
  const filenames = ['admission.json', 'source-effects-capsule.prepared.json', 'run-diagnostic.mjs', 'sandbox-unit-1', 'sandbox-unit-2', 'sandbox-unit-3', 'sandbox-unit-4', 'sandbox-unit-5', 'sandbox-unit-marker'];
  for (const name of filenames) assert(!existsSync(path.join(root, name)), 'unit fixture would replace existing file');
  t.after(() => { for (const name of filenames) rmSync(path.join(root, name), { force: true }); });
  const hash = (file) => crypto.createHash('sha256').update(readFileSync(file)).digest('hex');
  writeFileSync(path.join(root, 'run-diagnostic.mjs'), 'import fs from "node:fs";fs.writeFileSync("/workspace/sandbox-unit-marker",process.env.R18_ADMISSION_SHA);');
  for (const name of filenames.slice(3, 8)) writeFileSync(path.join(root, name), 'source-check-only');
  const packet = { kind: 'reports-native-userns-diagnostic-source-and-effects-v1', sourcePins: ['run-diagnostic.mjs', ...filenames.slice(3, 8)].map((name) => ({ path: name, sha256: hash(path.join(root, name)) })) };
  writeFileSync(path.join(root, 'source-effects-capsule.prepared.json'), JSON.stringify(packet));
  const admission = {
    kind: 'reports-native-userns-diagnostic-v1', rootReviewed: true, executionAuthorized: true,
    project: 'veyviz-staging', namespace: 'veyviz-staging', canonicalEntryPoint: 'tools/deploy/invoke-veyviz-staging-deploy.ps1',
    expiresAt: new Date(Date.now() + 11 * 60000).toISOString(),
    sourcePacket: { path: '/workspace/source-effects-capsule.prepared.json', sha256: hash(path.join(root, 'source-effects-capsule.prepared.json')) },
    nativeNode: { path: process.execPath, sha256: hash(process.execPath) },
  };
  const run = (value = admission, extras = []) => {
    writeFileSync('/workspace/admission.json', JSON.stringify(value));
    const pin = hash('/workspace/admission.json');
    const result = spawnSync('pwsh', ['-NoProfile', '-File', stagingWrapperPath, '-Phase', 'ReportsSandboxDiagnostic', '-ReportsSandboxAdmissionPath', '/workspace/admission.json', '-ReportsSandboxAdmissionSha256', pin, '-Execute', ...extras], { encoding: 'utf8', timeout: 30000, env: { ...process.env, BUILD_ID: 'unit-source-check-no-product-effects' } });
    return { ...result, pin };
  };
  const valid = run();
  assert.equal(valid.status, 0, valid.stdout + valid.stderr);
  assert.equal(readFileSync('/workspace/sandbox-unit-marker', 'utf8'), valid.pin);
  rmSync('/workspace/sandbox-unit-marker');
  for (const change of [
    (a) => { a.executionAuthorized = false; },
    (a) => { a.namespace = 'other'; },
    (a) => { a.expiresAt = new Date(Date.now() + 60000).toISOString(); },
    (a) => { a.sourcePacket.sha256 = '0'.repeat(64); },
    (a) => { a.nativeNode.sha256 = '0'.repeat(64); },
  ]) {
    const altered = structuredClone(admission); change(altered);
    const result = run(altered); assert.notEqual(result.status, 0);
    assert(!existsSync('/workspace/sandbox-unit-marker'), 'rejected admission launched a command');
  }
  const extra = run(admission, ['-PrivateConfigPath', '/workspace/unrelated']);
  assert.notEqual(extra.status, 0);
  assert.match(extra.stderr, /refuses unrelated deployment parameters/u);
  assert(!existsSync('/workspace/sandbox-unit-marker'));
  assert(!valid.stdout.includes('PHASE Runtime'));
});

test('unsigned retained selection uses original native paths and isolates current executor outputs', (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'unsigned-retained-selection-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  const runId = 'retained-native-run';
  const original = path.join(directory, 'original', 'veyviz-staging-greenfield', runId);
  const executor = path.join(directory, 'executor');
  mkdirSync(original, { recursive: true });
  mkdirSync(executor);
  const hash = (filename) => crypto.createHash('sha256').update(readFileSync(filename)).digest('hex');
  const pin = (name, value) => {
    const filename = path.join(original, name);
    writeFileSync(filename, JSON.stringify(value));
    return { path: filename, sha256: hash(filename) };
  };
  const firstPartyBuild = pin('cloudbuild-first-party.json', { scope: 'unit-fixture' });
  const externalBuild = pin('cloudbuild-external.json', { scope: 'unit-fixture' });
  const mirroredEvidence = pin('external-image-evidence.json', { scope: 'unit-fixture' });
  const effectiveEvidence = pin('external-image-evidence-derived.json', { scope: 'unit-fixture' });
  const selection = pin('external-image-evidence-selection.json', {
    runId, project: 'veyviz-staging', region: 'asia-south1', registry: 'registry',
    sourceRevision: 'a'.repeat(40), releaseConfigDigest: 'sha256:' + 'b'.repeat(64),
    firstPartyBuild, externalBuild, mirroredEvidence, effectiveEvidence,
  });
  const anchor = { path: 'external-image-evidence-selection.json', sha256: 'sha256:' + selection.sha256 };
  const originalRun = pin('release-run.json', {
    source: { commit: 'a'.repeat(40) }, config: { digest: 'sha256:' + 'b'.repeat(64) },
    externalEvidenceSelection: anchor, artifacts: [anchor],
  });
  const currentRun = path.join(executor, 'release-run.json');
  writeFileSync(currentRun, readFileSync(originalRun.path));
  const admission = { attempt: 'fresh-attempt', originalRun, runtimeInputs: { firstPartyBuild, externalBuild, externalEvidence: effectiveEvidence } };
  const script = path.join(directory, 'check.ps1');
  writeFileSync(script, [
    "$ErrorActionPreference='Stop';Set-StrictMode -Version Latest",
    `$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile(${quote(path.resolve(scriptPath))},[ref]$tokens,[ref]$errors);if($errors.Count){throw 'source syntax error'}`,
    "foreach($name in @('Restore-RetainedDerivedSelection','Start-UnsignedRuntimeAttempt')){$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $name);if($fn.Count -ne 1){throw 'exact function required'};Set-Item -LiteralPath ('Function:'+$name) -Value $fn[0].Body.GetScriptBlock()}",
    `$script:admission=${quote(JSON.stringify(admission))}|ConvertFrom-Json;$existing=Get-Content -LiteralPath ${quote(currentRun)} -Raw|ConvertFrom-Json`,
    `$preview=$false;$SkipImageSigning=$true;$RuntimeIterationPath='admitted-unsigned-iteration';$RuntimeIterationSha256='fixture';$RetainedDerivedSupportPath='';$RunId=${quote(runId)};$project='veyviz-staging';$region='asia-south1';$registry='registry';$repoRoot=(Get-Location).Path;$artifactDir=${quote(executor)};$runManifestPath=${quote(currentRun)};$retainedDerivedSelectionPath=Join-Path $artifactDir 'external-image-evidence-selection.json'`,
    "function Read-RuntimeIteration {$script:admission};function Get-SigningContinuationHash($Path){(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()};function Get-Sha256Digest($Path){'sha256:'+(Get-SigningContinuationHash $Path)}",
    `function Invoke-NativeCommand {param($Stage,$FilePath,$Arguments);if($Arguments[3] -cne ${quote(selection.path)}){throw 'rebased native selection'};$script:validated=$true};function Write-SigningContinuationImmutable {param($Path,$Document)[IO.File]::WriteAllText($Path,'unit-attempt')}`,
    "$script:validated=$false;Restore-RetainedDerivedSelection $existing;if(-not $script:validated -or $script:externalEvidencePath -cne $admission.runtimeInputs.externalEvidence.path){throw 'native selection not restored'}",
    "foreach($name in @('terraformRuntimePath','terraformMediaRuntimePath','tailscaleRuntimePath','runtimeOverlayPath','tailscaleRuntimeOverlayPath','helmStatusPath','workloadsLivePath','tailscaleHelmStatusPath','tailscaleWorkloadsLivePath')){Set-Variable -Scope Script -Name $name -Value (Join-Path $artifactDir ($name+'.json'))};$script:executorProvenance=@{};$script:releaseConfigSnapshot=@{};Start-UnsignedRuntimeAttempt",
    "if($script:firstPartyBuildPath -cne $admission.runtimeInputs.firstPartyBuild.path -or $script:externalBuildPath -cne $admission.runtimeInputs.externalBuild.path -or $script:externalEvidencePath -cne $admission.runtimeInputs.externalEvidence.path){throw 'Runtime pre-entry native paths not bound'};if($script:runtimeArtifactDir -cne (Join-Path $artifactDir 'unsigned-iterations/fresh-attempt')){throw 'attempt outputs left executor'}",
    "[IO.File]::AppendAllText($runManifestPath,' ');try{Restore-RetainedDerivedSelection $existing;throw 'changed copied run accepted'}catch{if($_.Exception.Message -cne 'Unsigned retained selection original RunId custody changed.'){throw}};[IO.File]::WriteAllBytes($runManifestPath,[IO.File]::ReadAllBytes($admission.originalRun.path))",
    `$selectionBytes=[IO.File]::ReadAllBytes(${quote(selection.path)});[IO.File]::AppendAllText(${quote(selection.path)},' ');try{Restore-RetainedDerivedSelection $existing;throw 'changed native selection accepted'}catch{if($_.Exception.Message -cne 'Retained derived selection custody changed or signing skipped.'){throw}};[IO.File]::WriteAllBytes(${quote(selection.path)},$selectionBytes)`,
    "$saved=$admission.originalRun.path;$admission.originalRun.path=Join-Path $artifactDir 'release-run.json';try{Restore-RetainedDerivedSelection $existing;throw 'foreign run directory accepted'}catch{if($_.Exception.Message -cne 'Unsigned retained selection original RunId custody changed.'){throw}};$admission.originalRun.path=$saved",
    "'original-selection-and-isolated-attempt-PASS'",
  ].join('\n'));
  const result = spawnSync('pwsh', ['-NoProfile', '-File', script], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /original-selection-and-isolated-attempt-PASS/u);
  assert.equal(hash(originalRun.path), originalRun.sha256);
  assert.equal(hash(selection.path), selection.sha256);
  assert.equal(readFileSync(currentRun, 'utf8'), readFileSync(originalRun.path, 'utf8'));
  assert(!existsSync(path.join(original, 'unsigned-iterations')));
});

test('remote manifest preflight rejects changed native source, config, validators and published images', (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'remote-manifest-receipt-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  const configPath = path.resolve('cloudbuild.manifest-preflight.yaml');
  const configSha = crypto.createHash('sha256').update(readFileSync(configPath)).digest('hex');
  const config = yaml.load(readFileSync(configPath, 'utf8'));
  const revision = 'a'.repeat(40), digest = `sha256:${'b'.repeat(64)}`;
  const repository = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2';
  const serviceAccount = 'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com';
  const build = {
    id: '11111111-2222-3333-4444-555555555555', projectId: 'veyviz-staging', status: 'SUCCESS',
    name: 'projects/687844045024/locations/asia-south1/builds/11111111-2222-3333-4444-555555555555',
    serviceAccount, source: { connectedRepository: { repository, revision } }, sourceProvenance: {},
    substitutions: { _SOURCE_REVISION: revision, _RELEASE_SERVICE_ACCOUNT: serviceAccount, _RELEASE_CONFIG_DIGEST: digest, _MANIFEST_PREFLIGHT_CONFIG_SHA: configSha },
    steps: config.steps.map((step) => ({ ...step, status: 'SUCCESS', args: step.args.map((argument) => argument.replaceAll('${PROJECT_ID}', 'veyviz-staging').replaceAll('${_SOURCE_REVISION}', revision).replaceAll('${_RELEASE_CONFIG_DIGEST}', digest).replaceAll('${_RELEASE_SERVICE_ACCOUNT}', serviceAccount).replaceAll('${_MANIFEST_PREFLIGHT_CONFIG_SHA}', configSha).replaceAll('$$', '$')) })),
  };
  const changes = {
    valid: '', validResolved: '$b.sourceProvenance|Add-Member resolvedConnectedRepository $b.source.connectedRepository',
    failed: "$b.status='FAILURE'", source: "$b.source.connectedRepository.revision='other'",
    repository: "$b.source.connectedRepository.repository='other'", project: "$b.projectId='other'",
    region: "$b.name=$b.name.Replace('asia-south1','other')", identity: "$b.serviceAccount='other'",
    digest: "$b.substitutions._RELEASE_CONFIG_DIGEST='other'", config: "$b.substitutions._MANIFEST_PREFLIGHT_CONFIG_SHA='other'",
    resolved: '$b.sourceProvenance|Add-Member resolvedConnectedRepository ([pscustomobject]@{repository="other";revision="other"})',
    missingValidator: '$b.steps=@($b.steps|Select-Object -First 6)', command: "$b.steps[3].args[2]='--write'",
    provenanceCommand: "$b.steps[0].args[1]='true'", dependencyCommand: "$b.steps[2].args[1]='true'",
    unresolvedSource: "$b.steps[0].args[1]=$b.steps[0].args[1].Replace('" + revision + "','${_SOURCE_REVISION}')",
    kustomizeCommand: "$b.steps[1].args[1]='true'", kustomizePath: "$b.steps[5].env=@('PATH=/elsewhere')",
    injectedEnvironment: "$b.steps[3]|Add-Member env @('NODE_OPTIONS=--require=/elsewhere')",
    profile: "$b.steps[3].args[4]='other'", parity: "$b.steps[6].args[1]='--json'",
    queuedStep: "$b.steps[4].status='QUEUED'", exit: '$b.steps[4]|Add-Member exitCode 1',
    builder: "$b.steps[5].name='untrusted'", images: "$b|Add-Member images @('runtime-image')",
    resultImages: "$b|Add-Member results ([pscustomobject]@{images=@('runtime-image')})",
  };
  const script = path.join(directory, 'check.ps1');
  writeFileSync(script, [
    "$ErrorActionPreference='Stop';Set-StrictMode -Version Latest",
    `$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile(${quote(path.resolve(scriptPath))},[ref]$tokens,[ref]$errors);if($errors.Count){throw 'source syntax error'}`,
    "foreach($name in @('Get-Sha256Digest','Assert-RemoteManifestPreflightReceipt')){$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $name);if($fn.Count -ne 1){throw 'exact gate required'};Set-Item -LiteralPath ('Function:'+$name) -Value $fn[0].Body.GetScriptBlock()}",
    `$project='veyviz-staging';$region='asia-south1';$SourceRepositoryResource=${quote(repository)};$manifestPreflightCloudBuildConfigPath=${quote(configPath)};$script:releaseConfigSnapshot=@{digest='held-config-must-not-be-used'}`,
    `$original=${quote(JSON.stringify(build))};$rows=@()`,
    ...Object.entries(changes).map(([name, mutation]) => `$b=$original|ConvertFrom-Json;${mutation};$admitted=$false;$failure=$null;try{Assert-RemoteManifestPreflightReceipt $b ${quote(revision)} ${quote(serviceAccount)} ${quote(digest)} ${quote(configSha)};$admitted=$true}catch{$failure=$_.Exception.Message};$rows+=@{name=${quote(name)};admitted=$admitted;failure=$failure}`),
    '$rows|ConvertTo-Json -Compress',
  ].join('\n'));
  const result = spawnSync('pwsh', ['-NoProfile', '-File', script], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  for (const row of JSON.parse(result.stdout)) assert.equal(row.admitted, ['valid', 'validResolved'].includes(row.name), `${row.name}: ${row.failure}`);
});

test('remote manifest preflight submits exact current pins and preserves failed Cloud output', (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'remote-manifest-submit-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  const configPath = path.resolve('cloudbuild.manifest-preflight.yaml');
  const configSha = crypto.createHash('sha256').update(readFileSync(configPath)).digest('hex');
  const revision = 'a'.repeat(40), digest = `sha256:${'b'.repeat(64)}`;
  const repository = 'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2';
  const script = path.join(directory, 'check.ps1');
  writeFileSync(script, [
    "$ErrorActionPreference='Stop';Set-StrictMode -Version Latest",
    `$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile(${quote(path.resolve(scriptPath))},[ref]$tokens,[ref]$errors);if($errors.Count){throw 'source syntax error'}`,
    "foreach($name in @('Get-Sha256Digest','Invoke-RemoteManifestPreflight')){$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $name);Set-Item -LiteralPath ('Function:'+$name) -Value $fn[0].Body.GetScriptBlock()}",
    `$project='veyviz-staging';$region='asia-south1';$EnvironmentName='veyviz-staging';$targetProfile=$null;$SourceRepositoryResource=${quote(repository)};$UseGitArchiveSource=$false;$releaseServiceAccountId='veyviz-staging-release-build';$manifestPreflightCloudBuildConfigPath=${quote(configPath)};$artifactDir=${quote(path.join(directory, 'evidence'))};$gcloudCommand='gcloud';$preview=$false`,
    "function Invoke-NativeProcess { param($FilePath,[string[]]$Arguments) $script:captured=@{command=$FilePath;arguments=$Arguments};Write-Error -ErrorAction Continue 'Cloud failure native-id retained';return [pscustomobject]@{Output=@('Cloud failure original stdout');ExitCode=1} }",
    `try{Invoke-RemoteManifestPreflight -SourceRevision ${quote(revision)} -ConfigDigest ${quote(digest)};throw 'failed build admitted'}catch{if($_.Exception.Message -notmatch 'Remote manifest preflight failed'){throw};$script:captured.failure=$_.Exception.Message}`,
    "$script:captured.stdout=Get-Content -LiteralPath (Join-Path $artifactDir 'cloudbuild-manifest-preflight.json') -Raw;$script:captured.stderr=Get-Content -LiteralPath (Join-Path $artifactDir 'cloudbuild-manifest-preflight.stderr.log') -Raw",
    `$SourceRepositoryResource='';try{Invoke-RemoteManifestPreflight -SourceRevision ${quote(revision)} -ConfigDigest ${quote(digest)};throw 'missing repository admitted'}catch{if($_.Exception.Message -notmatch 'connected repository source'){throw}}`,
    '$script:captured|ConvertTo-Json -Compress -Depth 5',
  ].join('\n'));
  const result = spawnSync('pwsh', ['-NoProfile', '-File', script], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.deepEqual(receipt.arguments.slice(0, 3), ['builds', 'submit', repository]);
  for (const argument of ['--project=veyviz-staging', '--region=asia-south1', `--revision=${revision}`, `--config=${configPath}`]) assert(receipt.arguments.includes(argument), argument);
  assert.equal(receipt.arguments.find((argument) => argument.startsWith('--substitutions=')), `--substitutions=_RELEASE_SERVICE_ACCOUNT=projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com,_SOURCE_REVISION=${revision},_RELEASE_CONFIG_DIGEST=${digest},_MANIFEST_PREFLIGHT_CONFIG_SHA=${configSha}`);
  assert.match(receipt.stdout, /Cloud failure original stdout/u);
  assert.match(receipt.stderr, /Cloud failure native-id retained/u);
});

test('remote Web compile preflight preserves the local default and runs before image submissions', () => {
  assert.match(
    source,
    /if \(\$selectedPhases -contains 'Builds' -and -not \$DerivedSupportImages -and -not \$SourceRepositoryResource\)/u,
  );
  assert.match(source, /if \(-not \$SourceRepositoryResource\) \{ Assert-Tool 'npx' \}/u);
  const builds = source.slice(source.indexOf("    'Builds' {"));
  assert(
    builds.indexOf('Get-SourceProvenance -RequirePushed') <
      builds.indexOf('Invoke-RemoteWebPreflight -SourceRevision'),
  );
  assert(
    builds.indexOf('Invoke-RemoteWebPreflight -SourceRevision') <
      builds.indexOf('"--config=$submittedConfigPath"'),
  );
  assert.match(
    source,
    /\$firstPartyCloudBuildConfigPath, \$webPreflightCloudBuildConfigPath, \$externalCloudBuildConfigPath/u,
  );
  const config = readFileSync('cloudbuild.web-preflight.yaml', 'utf8');
  assert.match(config, /test '\$\{PROJECT_ID\}' = 'veyviz-staging'/u);
  assert.match(config, /sha256sum -c -/u);
  assert.match(config, /'--target',\s*'builder'/u);
  assert.doesNotMatch(config, /^images:|--push|'push'/mu);
  const dockerfile = readFileSync('apps/web/Dockerfile', 'utf8');
  const builder = dockerfile.slice(
    dockerfile.indexOf('FROM deps AS builder'),
    dockerfile.indexOf('AS runtime-prep'),
  );
  assert(builder.indexOf('@veyviz/contracts build') < builder.indexOf('@veyviz/shared build'));
  assert(builder.indexOf('@veyviz/shared build') < builder.indexOf('@veyviz/web build'));
});

test('remote Web compile preflight submits exactly the referenced template substitutions', (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'remote-web-substitutions-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  const configPath = path.resolve('cloudbuild.web-preflight.yaml');
  const config = readFileSync(configPath, 'utf8');
  const configSha = crypto.createHash('sha256').update(config).digest('hex');
  const referenced = [
    ...new Set([...config.matchAll(/\$\{(_[A-Z0-9_]+)\}/gu)].map((match) => match[1])),
  ].sort();
  const declared = [
    ...config.slice(0, config.indexOf('\nserviceAccount:')).matchAll(/^  (_[A-Z0-9_]+):/gmu),
  ]
    .map((match) => match[1])
    .sort();
  assert.deepEqual(
    declared,
    referenced,
    'declared user substitutions must be used by the template',
  );
  const sourceRevision = 'a'.repeat(40);
  const registry = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz';
  const serviceAccount =
    'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com';
  const repository =
    'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2';
  const digest = `sha256:${'b'.repeat(64)}`;
  const expected = {
    _REGISTRY: registry,
    _RELEASE_SERVICE_ACCOUNT: serviceAccount,
    _SOURCE_REVISION: sourceRevision,
    _RELEASE_CONFIG_DIGEST: digest,
    _WEB_PREFLIGHT_CONFIG_SHA: configSha,
  };
  const inherited = Object.entries({
    ...expected,
    _TAG: 'image-tag-only',
    _KEYCLOAK_BASE_IMAGE: 'image-build-only',
  })
    .filter(([key]) => key !== '_WEB_PREFLIGHT_CONFIG_SHA')
    .map(([key, value]) => `${key}=${value}`)
    .join(',');
  const script = path.join(directory, 'check.ps1');
  writeFileSync(
    script,
    [
      "$ErrorActionPreference='Stop';Set-StrictMode -Version Latest",
      `$sourcePath=${quote(path.resolve(scriptPath))};$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($sourcePath,[ref]$tokens,[ref]$errors);if($errors.Count){throw 'source syntax error'}`,
      "$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq 'Invoke-RemoteWebPreflight');if($fn.Count -ne 1){throw 'exact preflight required'};Set-Item -LiteralPath Function:Invoke-RemoteWebPreflight -Value $fn[0].Body.GetScriptBlock()",
      `$project='veyviz-staging';$region='asia-south1';$registry=${quote(registry)};$SourceRepositoryResource=${quote(repository)};$webPreflightCloudBuildConfigPath=${quote(configPath)};$artifactDir=${quote(directory)};$gcloudCommand='gcloud';$preview=$true;$script:releaseConfigSnapshot=@{digest=${quote(digest)}};$firstPartySubstitutions=${quote(inherited)}`,
      `function Get-Sha256Digest { param([string]$Path) if($Path -cne ${quote(configPath)}){throw 'wrong config pin'};return ${quote(`sha256:${configSha}`)} }`,
      'function Invoke-NativeCapture { param($Stage,$FilePath,[string[]]$Arguments,$OutputPath) $script:captured=@{stage=$Stage;command=$FilePath;arguments=$Arguments;outputPath=$OutputPath} }',
      "function Assert-RemoteWebPreflightReceipt { throw 'preview unexpectedly reached receipt evaluation' }",
      `Invoke-RemoteWebPreflight -SourceRevision ${quote(sourceRevision)} -ReleaseServiceAccount ${quote(serviceAccount)} -SourceArguments @(${quote(`--revision=${sourceRevision}`)})`,
      '$script:captured.parameterNames=@($fn[0].Body.ParamBlock.Parameters|ForEach-Object{$_.Name.VariablePath.UserPath})',
      '$script:captured|ConvertTo-Json -Depth 4 -Compress',
    ].join('\n'),
  );
  const result = spawnSync('pwsh', ['-NoProfile', '-File', script], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
  });
  assert.equal(result.status, 0, result.stderr);
  const captured = JSON.parse(result.stdout);
  assert(
    !captured.parameterNames.includes('Substitutions'),
    'preflight must not accept the image substitution bag',
  );
  assert.equal(captured.stage, 'Preflight');
  assert.equal(captured.command, 'gcloud');
  assert.deepEqual(captured.arguments.slice(0, 3), ['builds', 'submit', repository]);
  for (const argument of [
    `--project=veyviz-staging`,
    '--region=asia-south1',
    `--service-account=${serviceAccount}`,
    `--revision=${sourceRevision}`,
    `--config=${configPath}`,
  ]) {
    assert(captured.arguments.includes(argument), argument);
  }
  const substitutionArguments = captured.arguments.filter((argument) =>
    argument.startsWith('--substitutions='),
  );
  assert.equal(substitutionArguments.length, 1);
  const entries = substitutionArguments[0]
    .slice('--substitutions='.length)
    .split(',')
    .map((entry) => {
      const separator = entry.indexOf('=');
      assert(separator > 0);
      return [entry.slice(0, separator), entry.slice(separator + 1)];
    });
  assert.equal(
    new Set(entries.map(([key]) => key)).size,
    entries.length,
    'no duplicate substitutions',
  );
  assert.deepEqual(
    entries.map(([key]) => key).sort(),
    referenced,
    'submitted keys match referenced template keys',
  );
  assert.deepEqual(
    Object.fromEntries(entries),
    expected,
    'source, service account and both config pins remain exact',
  );
});

test('remote Web compile preflight rejects incomplete or mismatched native receipts', (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'remote-web-preflight-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  const sourceRevision = 'a'.repeat(40),
    digest = `sha256:${'b'.repeat(64)}`;
  const configPath = path.resolve('cloudbuild.web-preflight.yaml');
  const configSha = crypto.createHash('sha256').update(readFileSync(configPath)).digest('hex');
  const repository =
    'projects/veyviz-staging/locations/asia-south1/connections/veyviz-staging-repo/repositories/veyviz-mobile-app-v2';
  const serviceAccount =
    'projects/veyviz-staging/serviceAccounts/veyviz-staging-release-build@veyviz-staging.iam.gserviceaccount.com';
  const pinnedBuilder =
    'gcr.io/cloud-builders/docker@sha256:6c9b879570fe1c63a78af0b575ca5ac52f6c2c7e25f76f91ae1f2d6cb2a872ee';
  const build = {
    id: '11111111-2222-3333-4444-555555555555',
    projectId: 'veyviz-staging',
    status: 'SUCCESS',
    name: 'projects/687844045024/locations/asia-south1/builds/11111111-2222-3333-4444-555555555555',
    serviceAccount,
    source: { connectedRepository: { repository, revision: sourceRevision } },
    // Actual authenticated SUCCESS origins expose this empty object for connected source.
    sourceProvenance: {},
    substitutions: {
      _SOURCE_REVISION: sourceRevision,
      _RELEASE_SERVICE_ACCOUNT: serviceAccount,
      _RELEASE_CONFIG_DIGEST: digest,
      _REGISTRY: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz',
      _WEB_PREFLIGHT_CONFIG_SHA: configSha,
    },
    steps: [
      { id: 'verify-web-preflight-provenance', name: pinnedBuilder, status: 'SUCCESS' },
      {
        id: 'compile-web-preflight',
        name: pinnedBuilder,
        status: 'SUCCESS',
        args: [
          'build',
          '--target',
          'builder',
          '--label',
          `org.opencontainers.image.revision=${sourceRevision}`,
          '-f',
          'apps/web/Dockerfile',
          '.',
        ],
      },
    ],
  };
  const checks = {
    valid: '',
    validResolved:
      '$b.sourceProvenance|Add-Member resolvedConnectedRepository $b.source.connectedRepository',
    queued: "$b.status='QUEUED'",
    source: "$b.source.connectedRepository.revision='other'",
    resolvedSource:
      '$b.sourceProvenance|Add-Member resolvedConnectedRepository ([pscustomobject]@{repository=$b.source.connectedRepository.repository;revision="other"})',
    repository: "$b.source.connectedRepository.repository='other'",
    resolvedRepository:
      '$b.sourceProvenance|Add-Member resolvedConnectedRepository ([pscustomobject]@{repository="other";revision=$b.source.connectedRepository.revision})',
    project: "$b.projectId='other'",
    region: "$b.name=$b.name.Replace('asia-south1','other')",
    identity: "$b.serviceAccount='other'",
    config: "$b.substitutions._RELEASE_CONFIG_DIGEST='other'",
    configBytes: "$b.substitutions._WEB_PREFLIGHT_CONFIG_SHA='other'",
    registry: "$b.substitutions._REGISTRY='other'",
    runtimeTarget: "$b.steps[1].args[2]='runner'",
    stepQueued: "$b.steps[1].status='QUEUED'",
    stepExit: '$b.steps[1]|Add-Member exitCode 1',
    builder: "$b.steps[1].name='untrusted'",
    images: "$b|Add-Member images @('runtime-image')",
    missingResolved: '$b.PSObject.Properties.Remove("sourceProvenance")',
  };
  const script = path.join(directory, 'check.ps1');
  writeFileSync(
    script,
    [
      "$ErrorActionPreference='Stop';Set-StrictMode -Version Latest",
      `$sourcePath=${quote(path.resolve(scriptPath))};$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile($sourcePath,[ref]$tokens,[ref]$errors);if($errors.Count){throw 'source syntax error'}`,
      "foreach($name in @('Get-Sha256Digest','Assert-RemoteWebPreflightReceipt')){$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $name);if($fn.Count -ne 1){throw 'exact gate required'};Set-Item -LiteralPath ('Function:'+$name) -Value $fn[0].Body.GetScriptBlock()}",
      `$project='veyviz-staging';$region='asia-south1';$registry='asia-south1-docker.pkg.dev/veyviz-staging/veyviz';$SourceRepositoryResource=${quote(repository)};$webPreflightCloudBuildConfigPath=${quote(configPath)};$script:releaseConfigSnapshot=@{digest=${quote(digest)}}`,
      `$original=${quote(JSON.stringify(build))};$rows=@()`,
      ...Object.entries(checks).map(
        ([name, mutation]) =>
          `$b=$original|ConvertFrom-Json;${mutation};$admitted=$false;$failure=$null;try{Assert-RemoteWebPreflightReceipt $b ${quote(sourceRevision)} ${quote(serviceAccount)} ${quote(configSha)};$admitted=$true}catch{$failure=$_.Exception.Message};$rows+=@{name=${quote(name)};admitted=$admitted;failure=$failure}`,
      ),
      '$rows|ConvertTo-Json -Compress',
    ].join('\n'),
  );
  const result = spawnSync('pwsh', ['-NoProfile', '-File', script], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
  });
  assert.equal(result.status, 0, result.stderr);
  for (const row of JSON.parse(result.stdout))
    assert.equal(
      row.admitted,
      ['valid', 'validResolved', 'missingResolved'].includes(row.name),
      `${row.name}: ${row.failure}`,
    );
});

test('the staging wrapper defaults the build source to the connected repository', () => {
  const wrapper = readFileSync('tools/deploy/invoke-veyviz-staging-deploy.ps1', 'utf8');
  // Defaulted, not documented: a flag an operator has to remember is a flag that
  // gets forgotten on the one run where the network is down.
  assert.match(wrapper, /if \(-not \$forwarded\.ContainsKey\('SourceRepositoryResource'\)\) \{/u);
  assert.match(
    wrapper,
    /'projects\/veyviz-staging\/locations\/asia-south1\/connections\/veyviz-staging-repo\/repositories\/veyviz-mobile-app-v2'/u,
  );
  // The resource names the same project and region the wrapper pins, so the
  // orchestrator's own check on it cannot be the thing that fails.
  assert.match(wrapper, /EnvironmentName = 'veyviz-staging'/u);
});

/**
 * Runs the deployed-image-baseline resolver against a FAKE helm and reports what it did.
 *
 * Same seam and the same reason as `runStickyKidWrapper`: the selector and the values reader
 * are covered individually, and a wrapper that dropped `--revision`, read a revision other
 * than the one it selected, or answered a baseline on an unsettled release would keep every
 * gate green while producing exactly the wrong skip this feature must not make.
 */
function runImageBaselineWrapper(fixture) {
  return JSON.parse(
    runRotationHelper(
      [
        '$global:helmCalls = @()',
        '$fakeHelm = {',
        '  param($helmArguments)',
        "  $global:helmCalls += (@($helmArguments) -join ' ')",
        "  if ($helmArguments[0] -eq 'history') {",
        '    return [pscustomobject]@{',
        '      ExitCode = [int]$fixture.historyExitCode; Output = [string]$fixture.historyJson',
        '    }',
        '  }',
        '  return [pscustomobject]@{',
        '    ExitCode = [int]$fixture.valuesExitCode; Output = [string]$fixture.valuesJson',
        '  }',
        '}',
        "$baseline = ''",
        "$failure = ''",
        'try {',
        '  $baseline = Resolve-DeployedImageBaseline -Release $fixture.release -Namespace $fixture.namespace -InvokeHelm $fakeHelm',
        '} catch {',
        '  $failure = [string]$_.Exception.Message',
        '}',
        'ConvertTo-Json -Compress ([ordered]@{',
        '  baseline = [string]$baseline',
        '  failure = $failure',
        "  calls = (@($global:helmCalls) -join '|')",
        '})',
      ].join('\n'),
      fixture,
    ),
  );
}

test('the image baseline comes from the last DEPLOYED revision, and every doubt yields none', () => {
  const release = 'veyviz-staging';
  const namespace = 'veyviz-staging';
  const revision = 'a'.repeat(40);
  const digest = `sha256:${'b'.repeat(64)}`;
  const values = {
    images: {
      web: {
        repository: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/web',
        digest,
        sourceRevision: revision,
        originBuildId: 'older-build',
      },
    },
  };
  const wrapper = (overrides) =>
    runImageBaselineWrapper({
      release,
      namespace,
      historyExitCode: 0,
      historyJson: JSON.stringify([
        { revision: 1, status: 'superseded' },
        { revision: 2, status: 'deployed' },
      ]),
      valuesExitCode: 0,
      valuesJson: JSON.stringify(values),
      ...overrides,
    });

  const ordinary = wrapper({});
  assert.equal(ordinary.failure, '', ordinary.failure);
  assert.deepEqual(JSON.parse(ordinary.baseline), values);
  // Revision 2, not the newest revision helm happens to hold.
  assert.deepEqual(ordinary.calls.split('|'), [
    `history ${release} --namespace ${namespace} --output json`,
    `get values ${release} --namespace ${namespace} --revision 2 --output json`,
  ]);

  // An UNSETTLED release throws in the sticky-kid path, where guessing retires a live key.
  // Here it must degrade to "no baseline", because the caller's fallback is a full rebuild.
  const unsettled = wrapper({
    historyJson: JSON.stringify([
      { revision: 1, status: 'deployed' },
      { revision: 2, status: 'failed' },
    ]),
  });
  assert.equal(unsettled.failure, '');
  assert.deepEqual(JSON.parse(unsettled.baseline), { images: {} });

  for (const overrides of [
    { historyExitCode: 1 },
    { valuesExitCode: 1 },
    { historyJson: JSON.stringify([{ revision: 1, status: 'pending-install' }]) },
    { valuesJson: JSON.stringify({}) },
    { valuesJson: '' },
  ]) {
    const degraded = wrapper(overrides);
    assert.equal(degraded.failure, '', JSON.stringify(overrides));
    assert.deepEqual(
      JSON.parse(degraded.baseline),
      { images: {} },
      `expected no baseline for ${JSON.stringify(overrides)}`,
    );
  }
});

test('incremental builds are opt-in, and a rehearsal plans the full submission', () => {
  // A switch with no default value is off, and nothing may turn it on implicitly.
  assert.match(source, /\[switch\]\$IncrementalBuilds/u);
  assert.doesNotMatch(source, /\$IncrementalBuilds = \$true/u);
  assert.match(source, /if \(-not \$IncrementalBuilds\) \{ return \$null \}/u);

  // Write-Output inside a value-returning function APPENDS to what it returns. The first dry
  // run of this feature printed its preview message with Write-Output, `if ($imageBuildSet)`
  // saw that string, and the rehearsal planned a narrowed submission from a build set it had
  // never computed. Pinned here because nothing else in this file would ever notice.
  const builder = source
    .slice(
      source.indexOf('function Get-ImageBuildSet {'),
      source.indexOf('function Invoke-ReleaseImageSigning {'),
    )
    // Comment lines dropped first. The comment recording this trap says "Write-Output", and
    // a check that its own explanation satisfies is a check of nothing.
    .split(/\r?\n/u)
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');
  assert.ok(builder.includes('function Get-ImageBuildSet {'), 'Get-ImageBuildSet is missing');
  assert.doesNotMatch(builder, /Write-Output/u);
  assert.match(builder, /Write-Host/u);

  const rehearsal = runScript(
    [
      '-Phase',
      'Builds',
      '-DryRun',
      '-IncrementalBuilds',
      '-RunId',
      'incremental-builds-rehearsal',
      '-EnvironmentName',
      'veyviz-staging',
      '-PrivateConfigPath',
      '<PRIVATE_CONFIG>',
    ],
    stagingPrivateConfig(),
  );
  const output = `${rehearsal.stdout}\n${rehearsal.stderr}`;
  assert.equal(rehearsal.status, 0, output);
  // A rehearsal has no cluster to ask for a baseline, so it must plan the FULL submission
  // rather than a narrowed one it cannot compute - and say so instead of implying it skipped.
  assert.match(output, /a rehearsal has no cluster to ask, so it plans the full submission/u);
  assert.match(output, /--config=[^\r\n]*cloudbuild\.images\.yaml/u);
  assert.doesNotMatch(output, /cloudbuild\.images\.narrow\.yaml/u);
});

test('a narrow submission merges the carried digests before anything downstream reads them', () => {
  // The overlay generator, the signing manifest and Runtime's own regeneration all read
  // $firstPartyBuildPath. A merge that landed after any of them would ship an overlay missing
  // every reused image, so the ORDER is the assertion.
  const buildsPhase = source.slice(
    source.indexOf("    'Builds' {"),
    source.indexOf("    'Runtime' {"),
  );
  const offsets = {
    'narrow render': buildsPhase.indexOf("'--narrow-config', $imageBuildSetPath"),
    submit: buildsPhase.indexOf('-OutputPath $submittedBuildPath'),
    merge: buildsPhase.indexOf('merge-first-party-build-evidence.mjs'),
    overlay: buildsPhase.indexOf('generate-helm-image-values.mjs'),
    signing: buildsPhase.indexOf('Invoke-ReleaseImageSigning'),
  };
  for (const [label, offset] of Object.entries(offsets)) {
    assert.ok(offset > 0, `the Builds phase does not contain the ${label} step`);
  }
  assert.ok(
    offsets['narrow render'] < offsets.submit,
    'the narrowed config must exist before it is submitted',
  );
  assert.ok(offsets.submit < offsets.merge, 'the merge must read a build that already happened');
  assert.ok(
    offsets.merge < offsets.overlay,
    'the image overlay must be generated from the MERGED evidence',
  );
  assert.ok(
    offsets.merge < offsets.signing,
    'the signing manifest must be built from the MERGED evidence',
  );

  // DECLARED COVERAGE LIMIT: the narrow branch cannot be EXECUTED here. It only runs when a
  // baseline was read from a live release, and -DryRun has no cluster to ask, so a rehearsal
  // always takes the full path. What is pinned instead is that the narrow submission and the
  // merge are guarded by the SAME condition - disabling the merge alone would leave the image
  // overlay short every reused image, and offset assertions alone do not move when a guard is
  // turned off. A mutation to `if ($false)` on either block reddens this.
  assert.equal(source.match(/^\s*if \(\$imageBuildSet\) \{/gmu)?.length, 2);
  assert.doesNotMatch(buildsPhase, /if \(\$false\) \{/u);

  // The merge writes the file every downstream reader already uses, rather than a new one
  // each reader would have to be taught about.
  assert.match(source, /'--registry', \$registry, '--out', \$firstPartyBuildPath/u);
  // And the narrow submission's own evidence is kept separately, so the run record shows both
  // what was built and what was carried.
  assert.match(source, /\$narrowFirstPartyBuildPath = Join-Path \$artifactDir/u);
});

test('a carried-forward digest is signed against its own commit, not this run one', () => {
  // cloudbuild.sign-image.yaml attests whatever _SOURCE_REVISION it is handed. Signing a
  // reused digest under this run's commit would produce a VALID attestation of the wrong
  // source, which is the one way an incremental build could launder stale code.
  //
  // EXECUTED, not read. As four literal regexes over the script this reddened when the
  // literal moved rather than when the choice changed - the weakest test in the lane
  // guarding the mechanism with the worst failure in it.
  const runCommit = 'r'.repeat(40);
  const ownCommit = 'o'.repeat(40);
  const answers = JSON.parse(
    runRotationHelper(
      [
        'ConvertTo-Json -Compress ([ordered]@{',
        '  carried = Resolve-RecordSourceRevision -RunSourceRevision $fixture.run -Record $fixture.carried',
        '  mirrored = Resolve-RecordSourceRevision -RunSourceRevision $fixture.run -Record $fixture.mirrored',
        '  blank = Resolve-RecordSourceRevision -RunSourceRevision $fixture.run -Record $fixture.blank',
        '  absent = Resolve-RecordSourceRevision -RunSourceRevision $fixture.run -Record $null',
        '})',
      ].join('\n'),
      {
        run: runCommit,
        carried: { key: 'web', sourceRevision: ownCommit },
        // A mirrored support image has no commit of its own, and never had one.
        mirrored: { key: 'keycloak' },
        blank: { key: 'web', sourceRevision: '' },
      },
    ),
  );

  // A record that knows its own commit is attested to THAT, whatever this run is building.
  assert.equal(answers.carried, ownCommit);
  // Everything else falls back to the run's commit rather than to an empty attestation.
  assert.equal(answers.mirrored, runCommit);
  assert.equal(answers.blank, runCommit);
  assert.equal(answers.absent, runCommit);

  // The signing substitution carries the resolved value, and the summary records what was
  // actually attested per record rather than the run's commit for every one of them.
  assert.match(source, /"_SOURCE_REVISION=\$recordSourceRevision"/u);
  assert.match(source, /Resolve-RecordSourceRevision -RunSourceRevision \$SourceRevision/u);
  assert.match(source, /sourceRevision = \$item\.SourceRevision/u);
  assert.doesNotMatch(source, /sourceRevision = \$SourceRevision$/mu);
});

test('a baseline read that throws costs a full build rather than the deploy', () => {
  // DECLARED COVERAGE LIMIT: `Get-ImageBuildSet` cannot be EXECUTED here - it closes over the
  // orchestrator's whole parameter scope, and -DryRun returns before the branch. What is
  // pinned instead is that the resolver call is wrapped, because the resolver degrades only
  // on the failures it HANDLES: helm missing from PATH throws, and an unhandled throw under
  // $ErrorActionPreference = 'Stop' aborts the deploy. An optimisation must never be able to
  // do that, and the function's own contract already promises it cannot.
  const fromBuilder = source.slice(source.indexOf('function Get-ImageBuildSet'));
  const body = fromBuilder.slice(0, fromBuilder.indexOf('\nfunction '));
  assert.ok(
    body.includes('Resolve-DeployedImageBaseline'),
    'the builder no longer reads a baseline',
  );
  assert.match(body, /try \{\s*\$baselineJson = Resolve-DeployedImageBaseline/u);
  assert.match(body, /\} catch \{[^}]*return \$null/u);
});

test('reviewed runtime overlay reaches validators and every Helm phase with identical precedence', () => {
  const start = source.indexOf('        $helmValueArguments = @(');
  const end = source.indexOf('        $turnTcpOwnership = $null', start);
  assert.ok(start > 0 && end > start);
  const chunk = source.slice(start, end);
  const script = `
$ErrorActionPreference='Stop'
$repoRoot='repo';$chartPath='chart';$release='release';$namespace='namespace';$currentPhase='Runtime';$RunId='run';$tfvarsPath='tfvars';$temporaryRenderedManifestPath='rendered'
$baseValuesPath='base';$productValuesPath='staging';$runtimeOverlayPath='terraform';$imageOverlayPath='images';$runtimeRotationOverrides=@('--set-string','rotation=value')
$runtimeValuesArguments=@('--values','reviewed overlay.yaml')
$calls=[System.Collections.Generic.List[object]]::new()
function Invoke-NativeCommand { param($Stage,$FilePath,$Arguments) $calls.Add(@{tool=$FilePath;args=@($Arguments)}) }
function Invoke-NativeCapture { param($Stage,$FilePath,$Arguments,$OutputPath) $calls.Add(@{tool=$FilePath;args=@($Arguments)}) }
${chunk}
@{calls=@($calls.ToArray());bootstrap=$bootstrapHelmValueArguments;enforced=$enforcedHelmValueArguments} | ConvertTo-Json -Depth 8 -Compress
`;
  const result = spawnSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const parsed = JSON.parse(result.stdout);
  for (const args of [
    ...parsed.calls.map((call) => call.args),
    parsed.bootstrap,
    parsed.enforced,
  ]) {
    assert.equal(args.filter((value) => value === 'reviewed overlay.yaml').length, 1);
    assert.ok(args.indexOf('staging') < args.indexOf('reviewed overlay.yaml'));
    assert.ok(args.indexOf('reviewed overlay.yaml') < args.indexOf('terraform'));
    assert.ok(args.indexOf('terraform') < args.indexOf('images'));
  }
  assert.match(source, /\$turnTcpTransitionArguments = \$enforcedHelmValueArguments/);
  for (const gate of ['assert-required-secrets-exist.mjs', 'assert-smtp-relay-auth.mjs']) {
    const block = source.slice(source.indexOf(`'tools\\deploy\\${gate}'`));
    assert.match(block.slice(0, 1600), /\$runtimeValuesArguments/);
  }
});

test('Runtime required-secret call serializes probes without bypassing either chart or version checks', () => {
  const needle = "      Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments (@(\n          (Join-Path $repoRoot 'tools\\deploy\\assert-required-secrets-exist.mjs'),";
  const normalized = source.replaceAll('\r\n', '\n');
  const start = normalized.indexOf(needle);
  assert(start >= 0, 'required-secret gate remains an unconditional canonical Runtime invocation');
  assert.equal(normalized.split(needle).length - 1, 1);
  const call = normalized.slice(start, normalized.indexOf('\n\n', start));
  const result = spawnSync('pwsh', ['-NoProfile', '-Command', `
$ErrorActionPreference='Stop'
$repoRoot='repo';$currentPhase='Runtime';$project='project';$tfvarsPath='tfvars';$runtimeArtifactDir='artifacts'
$chartPath='hub';$release='release';$namespace='namespace';$baseValuesPath='base';$productValuesPath='target'
$runtimeOverlayPath='runtime';$imageOverlayPath='images';$tailscaleChartPath='tailscale-chart';$tailscaleValuesPath='tailscale-values';$tailscaleImageOverlayPath='tailscale-images';$tailscaleRuntimeOverlayPath='tailscale-runtime'
$runtimeValuesArguments=@('--values','reviewed');$script:reviewedSelectedImageArguments=@('--set-string','selected-image=value');$rotationHelmOverrides=@('--set','operatorRealmBootstrap.enabled=true');$script:reviewedSelectedTailImageArguments=@('--set-string','selected-tail-image=value')
$calls=[Collections.Generic.List[object]]::new()
function Invoke-NativeCommand { param($Stage,$FilePath,$Arguments) $calls.Add(@{stage=$Stage;tool=$FilePath;args=@($Arguments)}) }
${call}
@{calls=@($calls.ToArray())}|ConvertTo-Json -Depth 6 -Compress
`], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.equal(result.status, 0, result.stderr);
  const { calls } = JSON.parse(result.stdout);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].stage, 'Runtime');
  assert.equal(calls[0].tool, 'node');
  assert.deepEqual(calls[0].args.map((value) => value.replaceAll('\\', '/')), [
    'repo/tools/deploy/assert-required-secrets-exist.mjs', '--project', 'project', '--concurrency', '1',
    '--target-tfvars', 'tfvars', '--out', 'artifacts/required-secrets.json',
    '--chart', 'hub', '--release', 'release', '--namespace', 'namespace',
    '--values', 'base', '--values', 'target', '--values', 'reviewed',
    '--values', 'runtime', '--values', 'images', '--set-string', 'mongodb.auth.phase=enforced',
    '--set-string', 'mongodb.networkPolicy.mode=clients', '--set-string', 'selected-image=value',
    '--set', 'operatorRealmBootstrap.enabled=true', '--chart', 'tailscale-chart', '--release', 'tailscale-operator',
    '--namespace', 'tailscale', '--values', 'tailscale-values', '--values', 'tailscale-images',
    '--values', 'tailscale-runtime', '--set-string', 'selected-tail-image=value',
  ]);
  const helper = readFileSync('tools/deploy/assert-required-secrets-exist.mjs', 'utf8');
  assert.match(helper, /const DEFAULT_CONCURRENCY = 12;/);
  assert.match(helper, /versionStates = await readVersionStates\(args\.project, present, concurrency\)/);
  assert.match(helper, /VERIFIABLE_VERSION,/);
});

test('runtime overlay rejects a missing file before invoking deployment tools', () => {
  const result = runScript([
    '-RuntimeValuesPath',
    'Z:/nonexistent-veyviz-runtime-overlay.yaml',
    '-Phase',
    'Runtime',
    '-DryRun',
  ]);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /Runtime values overlay is not a readable file/);
});

test('runtime overlay selection and contents bind release provenance', () => {
  assert.match(source, /\$ProjectBootstrapTfvarsPath, \$RuntimeValuesPath/);
  assert.match(
    source,
    /\$selection = if \(\$RuntimeValuesPath\) \{ Get-Sha256Digest -Path \$RuntimeValuesPath \} else \{ 'none' \}/,
  );
  assert.match(
    source,
    /path = 'runtime-values-selection'; sha256 = Get-TextSha256Digest -Value \$selection/,
  );
});

test('reviewed build image set stops fallback or changed scope before any submission', () => {
  const start = source.indexOf(
    '      $imageBuildSet = Get-ImageBuildSet -SourceRevision $sourceRevision',
  );
  const end = source.indexOf(
    '      if ($imageBuildSet) {',
    source.indexOf(') -OutputPath $submittedBuildPath', start),
  );
  assert.ok(start >= 0 && end > start);
  const chunk = source.slice(start, end);
  for (const [expected, plan, submissions] of [
    [
      'iam-service,tenancy-service',
      { build: ['tenancy-service', 'iam-service'], fullRebuild: false },
      1,
    ],
    ['iam-service,tenancy-service', null, 0],
    [
      'iam-service,tenancy-service',
      { build: ['iam-service', 'tenancy-service'], fullRebuild: true },
      0,
    ],
    [
      'iam-service,tenancy-service',
      { build: ['iam-service', 'tenancy-service', 'web'], fullRebuild: false },
      0,
    ],
    ['iam-service,tenancy-service', { build: ['iam-service'], fullRebuild: false }, 0],
    ['iam-service,tenancy-service', { build: ['iam-service', 'web'], fullRebuild: false }, 0],
    ['', null, 1],
  ]) {
    const script = `
$ErrorActionPreference='Stop'
$ExpectedBuildImages='${expected}';$fixture='${JSON.stringify(plan)}' | ConvertFrom-Json
$sourceRevision='revision';$repoRoot='repo';$currentPhase='Builds';$firstPartyCloudBuildConfigPath='full';$firstPartyBuildPath='full-result';$narrowCloudBuildConfigPath='narrow';$narrowFirstPartyBuildPath='narrow-result';$imageBuildSetPath='plan';$firstPartySource='source';$project='project';$region='region';$releaseServiceAccount='account';$firstPartySourceArguments=@();$firstPartySubstitutions='';$gcloudCommand='gcloud';$script:submits=0
function Get-ImageBuildSet { param($SourceRevision) return $fixture }
function Invoke-NativeCommand { param($Stage,$FilePath,$Arguments) }
function Invoke-NativeCapture { param($Stage,$FilePath,$Arguments,$OutputPath) $script:submits++ }
function git { $global:LASTEXITCODE=0; return 'ARG KEYCLOAK_BASE_IMAGE=quay.io/keycloak/keycloak@sha256:${'d'.repeat(64)}' }
$failure=$null
try { ${chunk} } catch { $failure=$_.Exception.Message }
@{submissions=$script:submits;failure=$failure} | ConvertTo-Json -Compress
`;
    const result = spawnSync('powershell', ['-NoProfile', '-Command', script], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
    assert.equal(parsed.submissions, submissions, JSON.stringify({ expected, plan, parsed }));
    if (!submissions) assert.match(parsed.failure, /differs from reviewed set.*no build submitted/);
    else assert.equal(parsed.failure, null);
  }
});

test('reviewed runtime custody executes through PowerShell and refuses changed pinned inputs', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'veyviz-reviewed-runtime-'));
  const chart = path.join(dir, 'chart');
  mkdirSync(chart);
  writeFileSync(path.join(chart, 'Chart.yaml'), 'apiVersion: v2\nname: reviewed\nversion: 1.0.0\n');
  const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
  const pin = (name, text) => {
    const file = path.join(dir, name);
    writeFileSync(file, text);
    return { path: file, sha256: digest(readFileSync(file)) };
  };
  const packet = {
    schema: 1,
    runId: 'reviewed-test',
    project: 'veyviz-staging',
    region: 'asia-south1',
    cluster: 'veyviz-staging-gke-asia-south1',
    namespace: 'veyviz-staging',
    release: 'veyviz-staging',
    preserveAdminRuntime: true,
    turnReconcileNonce: 'retained-run',
    mongoRolloutNonce: 'retained-run-enforced',
    originalSourceCommit: 'a'.repeat(40),
    originalConfigDigest: `sha256:${'b'.repeat(64)}`,
    originalRun: pin(
      'original.json',
      JSON.stringify({
        runId: 'reviewed-test',
        source: { commit: 'a'.repeat(40) },
        config: { digest: `sha256:${'b'.repeat(64)}` },
      }),
    ),
    chart: { path: chart, files: chartFiles(chart) },
    runtimeValues: pin('values.yaml', 'tenancy: {}\n'),
    hub: {
      revision: 139,
      values: pin(
        'hub-values.json',
        JSON.stringify({
          mongodb: {
            auth: { phase: 'enforced', rolloutNonce: 'retained-run-enforced' },
            networkPolicy: { mode: 'clients' },
          },
        }),
      ),
      manifest: pin('hub.yaml', ''),
      hooks: pin('hub-hooks.yaml', ''),
      candidateResourcesSha256: digest('[]'),
    },
    tailscale: {
      revision: 98,
      values: pin('tailscale-values.json', '{}'),
      manifest: pin('tailscale.yaml', ''),
      hooks: pin('tailscale-hooks.yaml', ''),
    },
  };
  const custodyPath = path.join(dir, 'custody.json');
  const options = () => {
    writeFileSync(custodyPath, JSON.stringify(packet));
    return {
      custodyPath,
      custodySha256: digest(readFileSync(custodyPath)),
      runId: packet.runId,
      runtimeValuesPath: packet.runtimeValues.path,
      preserveAdminRuntime: true,
    };
  };
  try {
    const admitted = options();
    assert.equal(checkCustody(admitted).chart.path, chart);
    packet.mongoRolloutNonce = 'new-run-enforced';
    assert.throws(() => checkCustody(options()), /retained enforced\/clients Mongo nonce/);
    packet.mongoRolloutNonce = 'retained-run-enforced';
    options();
    const start = source.indexOf('function Assert-ReviewedRuntimeCustody {');
    const end = source.indexOf('\nfunction ', start + 1);
    const expression = `$ErrorActionPreference='Stop';$repoRoot=(Get-Location).Path;$ReviewedRuntimeCustodyPath='${custodyPath.replaceAll("'", "''")}';$ReviewedRuntimeCustodySha256='${admitted.custodySha256}';$RunId='reviewed-test';$RuntimeValuesPath='${packet.runtimeValues.path.replaceAll("'", "''")}';$PreserveAdminRuntime=$true
function Invoke-NativeProcess { param($FilePath,$Arguments) $output=& $FilePath @Arguments; return @{ExitCode=$LASTEXITCODE;Output=$output} }
${source.slice(start, end)}
(Assert-ReviewedRuntimeCustody).chartPath`;
    const result = spawnSync('powershell', ['-NoProfile', '-Command', expression], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), chart);
    writeFileSync(custodyPath, '{}');
    assert.throws(() => checkCustody(admitted), /input pin changed/);
    options();
    writeFileSync(path.join(chart, 'unexpected.tpl'), 'unexpected');
    assert.throws(() => checkCustody(options()), /inventory changed/);
    rmSync(path.join(chart, 'unexpected.tpl'));
    writeFileSync(path.join(chart, 'Chart.yaml'), 'tampered');
    assert.throws(() => checkCustody(options()), /inventory changed/);
    rmSync(path.join(chart, 'Chart.yaml'));
    assert.throws(() => checkCustody(options()), /chart is missing/);
    writeFileSync(
      path.join(chart, 'Chart.yaml'),
      'apiVersion: v2\nname: reviewed\nversion: 1.0.0\n',
    );
    mkdirSync(path.join(dir, 'link-target'));
    symlinkSync(path.join(dir, 'link-target'), path.join(chart, 'linked'), 'junction');
    assert.throws(() => checkCustody(options()), /contains a link/);
    rmSync(path.join(chart, 'linked'));
    packet.chart.files[0].relativePath = '../Chart.yaml';
    assert.throws(() => checkCustody(options()), /inventory path\/hash invalid/);
    packet.chart.files = chartFiles(chart);
    writeFileSync(packet.runtimeValues.path, 'unreviewed: true');
    assert.throws(() => checkCustody(options()), /input pin changed/);
    assert.throws(() => checkCustody({ ...options(), runId: 'other-run' }), /target mismatch/);
    assert.throws(
      () => checkCustody({ ...options(), preserveAdminRuntime: false }),
      /preservation selection changed/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('admin preservation checks real YAML resources, hooks, secrets and TURN configuration', () => {
  const tailscale =
    'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: operator\nspec:\n  template:\n    spec:\n      containers:\n      - name: operator\n        image: image@sha256:abc\n---\napiVersion: v1\nkind: Secret\nmetadata:\n  name: oauth\ndata:\n  client: private-must-not-print\n';
  const hub =
    'apiVersion: v1\nkind: Service\nmetadata:\n  name: machine-ingress-public\n  annotations:\n    reconcile: retained-run\nspec:\n  ports:\n  - port: 3478\n---\napiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: mongodb\nspec:\n  template:\n    metadata:\n      annotations:\n        authority-rollout: retained-mongo-enforced\n    spec:\n      containers:\n      - name: mongo\n        image: mongo@sha256:abc\n';
  const input = {
    tailscaleCandidate: tailscale,
    tailscaleDeployed: tailscale,
    hubCandidate: hub,
    hubDeployed: hub,
  };
  assert.doesNotThrow(() => assertAdminManifests(input));
  assert.equal(resourceHash(hub), resourceHash(`# different Helm source comment\n${hub}`));
  for (const changed of [
    tailscale.replace('sha256:abc', 'sha256:def'),
    tailscale.replace('private-must-not-print', 'other-private'),
    `${tailscale}---\napiVersion: batch/v1\nkind: Job\nmetadata:\n  name: new-hook\n  annotations:\n    helm.sh/hook: pre-upgrade\n`,
    '',
  ]) {
    assert.throws(
      () => assertAdminManifests({ ...input, tailscaleCandidate: changed }),
      /changed Tailscale resources or hooks/,
    );
  }
  for (const changed of [hub.replace('3478', '443'), hub.replace('retained-run', 'new-run'), '']) {
    assert.throws(
      () => assertAdminManifests({ ...input, hubCandidate: changed }),
      /changed TURN service/,
    );
  }
  for (const changed of [
    hub.replace('retained-mongo-enforced', 'new-mongo-enforced'),
    hub.replace('mongo@sha256:abc', 'mongo@sha256:def'),
  ]) {
    assert.throws(
      () => assertAdminManifests({ ...input, hubCandidate: changed }),
      /changed Mongo workload/,
    );
  }
  assert.throws(
    () => assertAdminManifests({ ...input, tailscaleCandidate: tailscale + '\n---\n' + tailscale }),
    /changed Tailscale resources or hooks/,
  );
  const duplicated = tailscale + '\n---\n' + tailscale;
  assert.equal(resources(duplicated).length, 4);
  const documents = duplicated.split('\n---\n');
  const reordered = documents.toReversed().join('\n---\n');
  assert.equal(resourceHash(reordered), resourceHash(duplicated));
  assert.doesNotThrow(() =>
    assertAdminManifests({
      ...input,
      tailscaleCandidate: reordered,
      tailscaleDeployed: duplicated,
    }),
  );
  for (const changed of [
    documents.slice(1).join('\n---\n'),
    duplicated + '\n---\n' + documents[0],
  ]) {
    assert.throws(
      () =>
        assertAdminManifests({
          ...input,
          tailscaleCandidate: changed,
          tailscaleDeployed: duplicated,
        }),
      /changed Tailscale resources or hooks/,
    );
  }
  const differingCopies = duplicated.replace('sha256:abc', 'sha256:historical-copy');
  assert.equal(resources(differingCopies).length, 4);
  assert.equal(
    resourceHash(differingCopies.split('\n---\n').toReversed().join('\n---\n')),
    resourceHash(differingCopies),
  );
  for (const changed of [duplicated, differingCopies.split('\n---\n').slice(1).join('\n---\n')]) {
    assert.throws(
      () =>
        assertAdminManifests({
          ...input,
          tailscaleCandidate: changed,
          tailscaleDeployed: differingCopies,
        }),
      /changed Tailscale resources or hooks/,
    );
  }
});

test('reviewed runtime target and signing exclusions refuse before deployment tools', () => {
  for (const args of [
    ['-Phase', 'Builds'],
    ['-EnvironmentName', 'veyviz-staging', '-Phase', 'Runtime', '-PreserveAdminRuntime'],
    ['-EnvironmentName', 'veyviz-staging', '-Phase', 'Runtime', '-SkipImageSigning'],
  ]) {
    const result = runScript([
      ...args,
      '-ReviewedRuntimeCustodyPath',
      'missing.json',
      '-ReviewedRuntimeCustodySha256',
      'a'.repeat(64),
      '-DryRun',
    ]);
    assert.notEqual(result.status, 0);
    assert.match(
      result.stdout + result.stderr,
      /Reviewed runtime custody requires staging Runtime alone/,
    );
    assert.doesNotMatch(result.stdout, /PHASE /);
  }
});

test('reviewed Runtime render arguments survive both native children and manifest cleanup', (t) => {
  const normalized = source.replaceAll('\r\n', '\n');
  const definition = (name) => {
    const start = normalized.indexOf(`function ${name} {`);
    const end = normalized.indexOf('\nfunction ', start + 1);
    assert(start >= 0 && end > start, name);
    return normalized.slice(start, end);
  };
  const firstStart = normalized.indexOf('          $reviewedRenderArguments = [ordered]@{');
  const firstEnd = normalized.indexOf(
    '\n        }\n        # The immutable launch policy',
    firstStart,
  );
  const finalStart = normalized.indexOf(
    '          $finalReviewedCheckArguments = $reviewedCheckArguments',
  );
  const finalInvoke = normalized.indexOf(
    "          Invoke-NativeCommand -Stage $currentPhase -FilePath 'node' -Arguments $finalReviewedCheckArguments",
    finalStart,
  );
  const finalEnd = normalized.indexOf(
    '\n          if ($RuntimeIterationPath -and $PreserveAdminRuntime)',
    finalInvoke,
  );
  const cleanupStart = normalized.indexOf(
    '        try {\n          if (Test-Path -LiteralPath $temporaryRenderedManifestPath)',
    finalEnd,
  );
  const cleanupEnd = normalized.indexOf('\n      }\n\n      # The drain', cleanupStart);
  assert(
    firstStart >= 0 &&
      firstEnd > firstStart &&
      finalInvoke > finalStart &&
      finalEnd > finalInvoke &&
      cleanupEnd > cleanupStart,
  );
  const directory = mkdtempSync(path.join(tmpdir(), 'reviewed-render-arguments-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const child = path.join(directory, 'child.mjs');
  writeFileSync(
    child,
    `import { readReviewedRuntimeRenderArguments } from ${JSON.stringify(new URL('./assert-reviewed-runtime-custody.mjs', import.meta.url).href)};
const pin={path:process.argv[2],sha256:process.argv[3]};
const document=readReviewedRuntimeRenderArguments(pin);
process.stdout.write(JSON.stringify({pin,document}));
if(process.argv[4]==='failure')process.exitCode=1;
`,
  );
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  const chart = path.resolve('deploy/helm/veyviz-hub');
  const tailChart = path.resolve('deploy/helm/tailscale-operator');
  for (const scenario of ['success', 'annotated-string', 'date-string', 'failure', 'duplicate', 'preview', 'changed-readback']) {
    const parent = path.join(directory, scenario);
    mkdirSync(parent);
    const custody = path.join(parent, 'custody.json');
    writeFileSync(custody, '{}');
    const guard = 'Assert-ReviewedRuntimePrivateParent -Directory $privateParent';
    const producer = definition('Write-ReviewedRuntimeRenderArguments');
    assert.equal(producer.split(guard).length - 1, 1);
    // The actual private-directory guard has its own Linux filesystem qualification.
    // This test isolates the immutable wire lifetime and readback contract.
    const portableProducer = producer.replace(guard, `if ($privateParent -cne ${quote(parent)}) { throw 'Unexpected private test parent.' }`);
    const script = `
$ErrorActionPreference='Stop';$preview=$${scenario === 'preview'};$scenario=${quote(scenario)}
$ReviewedRuntimeCustodyPath=${quote(custody)};$ReviewedRuntimeCustodySha256=('a'*64);$RuntimeIterationPath='synthetic-iteration';$SigningAttemptId='';$RunId='run'
$repoRoot=${quote(process.cwd())};$currentPhase='Runtime';$release='veyviz-staging';$namespace='veyviz-staging';$chartPath=${quote(chart)};$tailscaleChartPath=${quote(tailChart)}
$baseValuesPath='base';$productValuesPath='staging';$runtimeValuesArguments=@('--values','reviewed');$runtimeOverlayPath='regenerated-TF';$imageOverlayPath='regenerated-images';$reviewedRuntimeOverrides=@('--set-string','reviewed-override=true');$reviewedMongoNonce='retained-mongo'
$tailscaleValuesPath='tail-base';$tailscaleImageOverlayPath='tail-images';$tailscaleRuntimeOverlayPath='tail-runtime';$RuntimeValuesPath='reviewed';$PreserveAdminRuntime=$false
if($scenario -eq 'annotated-string'){$runtimeOverlayPath=$runtimeOverlayPath|Add-Member -NotePropertyName NativePathMetadata -NotePropertyValue 'retained' -PassThru}
if($scenario -eq 'date-string'){$runtimeOverlayPath='2026-10-10T10:00:00Z'}
$script:reviewedSelectedImageArguments=@('--values','selected-hub');$script:reviewedSelectedTailImageArguments=@('--values','selected-tail');$script:reviewedSelectionCheckArguments=@('--selection-overlay','selected-hub')
$reviewedRenderArgumentsPath='';$reviewedRenderArgumentsSha256='';$script:children=@();$script:childCount=0;$script:plans=0
$temporaryRenderedManifestPath=${quote(path.join(parent, 'render.yaml'))};$temporaryDeployedManifestPath=${quote(path.join(parent, 'deployed.yaml'))}
[IO.File]::WriteAllText($temporaryRenderedManifestPath,'dummy');[IO.File]::WriteAllText($temporaryDeployedManifestPath,'dummy')
function Read-RuntimeIteration { return @{attempt='lifetime'} }
function Write-PlannedCommand { param($Stage,$FilePath,$Arguments) $script:plans++ }
${['Get-SigningContinuationHash', 'ConvertTo-SigningContinuationCanonicalJson', 'Write-SigningContinuationImmutable', 'Invoke-NativeCommand'].map(definition).join('\n')}
${portableProducer}
if($scenario -eq 'duplicate'){New-Item -ItemType Directory -Path (Join-Path ${quote(parent)} 'runtime-render-arguments-lifetime')|Out-Null}
if($scenario -eq 'changed-readback'){
  $script:originalWriter=(Get-Item Function:Write-SigningContinuationImmutable).ScriptBlock
  function Write-SigningContinuationImmutable {param($Path,$Document);& $script:originalWriter $Path $Document;[IO.File]::WriteAllText($Path,'{"hub":[],"tailscale":[]}')}
}
function Invoke-NativeProcess { param($FilePath,[string[]]$Arguments)
  $script:childCount++
  $p=$Arguments[[Array]::IndexOf($Arguments,'--render-arguments')+1];$h=$Arguments[[Array]::IndexOf($Arguments,'--render-arguments-sha256')+1]
  $mode=if($scenario -eq 'failure' -and $script:childCount -eq 2){'failure'}else{'success'}
  $output=@(& ${quote(process.execPath)} ${quote(child)} $p $h $mode);$exit=$LASTEXITCODE
  if($output.Count){$script:children+=@(($output -join '')|ConvertFrom-Json)}
  return [pscustomobject]@{Output=$output;ExitCode=$exit}
}
$failure=$null
try {
${normalized.slice(firstStart, firstEnd)}
${normalized.slice(finalStart, finalEnd)}
}catch{$failure=$_.Exception.Message}finally{
${normalized.slice(cleanupStart, cleanupEnd)}
}
@{failure=$failure;childCount=$script:childCount;children=$script:children;plans=$script:plans;path=$reviewedRenderArgumentsPath;sha256=$reviewedRenderArgumentsSha256;directoryExists=(Test-Path -LiteralPath (Join-Path ${quote(parent)} 'runtime-render-arguments-lifetime'));renderExists=(Test-Path -LiteralPath $temporaryRenderedManifestPath);deployedExists=(Test-Path -LiteralPath $temporaryDeployedManifestPath)}|ConvertTo-Json -Depth 20 -Compress
`;
    const result = spawnSync('pwsh', ['-NoProfile', '-Command', script], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
    });
    assert.equal(result.status, 0, result.stderr);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.renderExists, false);
    assert.equal(receipt.deployedExists, false);
    if (['success', 'annotated-string', 'date-string', 'failure'].includes(scenario)) {
      assert.equal(receipt.childCount, 2);
      assert.deepEqual(receipt.children[0], receipt.children[1]);
      assert.deepEqual(receipt.children[0].pin, { path: receipt.path, sha256: receipt.sha256 });
      assert.equal(
        receipt.sha256,
        crypto.createHash('sha256').update(readFileSync(receipt.path)).digest('hex'),
      );
      assert.deepEqual(receipt.children[0].document, {
        hub: [
          'template',
          'veyviz-staging',
          chart,
          '--dry-run=server',
          '--is-upgrade',
          '--namespace',
          'veyviz-staging',
          '--values',
          'base',
          '--values',
          'staging',
          '--values',
          'reviewed',
          '--values',
          scenario === 'date-string' ? '2026-10-10T10:00:00Z' : 'regenerated-TF',
          '--values',
          'regenerated-images',
          '--values',
          'selected-hub',
          '--set-string',
          'reviewed-override=true',
          '--set-string',
          'mongodb.auth.phase=enforced',
          '--set-string',
          'mongodb.networkPolicy.mode=clients',
          '--set-string',
          'mongodb.auth.rolloutNonce=retained-mongo',
        ],
        tailscale: [
          'template',
          'tailscale-operator',
          tailChart,
          '--dry-run=server',
          '--is-upgrade',
          '--namespace',
          'tailscale',
          '--values',
          'tail-base',
          '--values',
          'tail-images',
          '--values',
          'tail-runtime',
          '--values',
          'selected-tail',
        ],
      });
      assert.equal(receipt.directoryExists, true);
      if (scenario === 'failure') assert.match(receipt.failure, /Runtime failed.*exit 1/);
      else assert.equal(receipt.failure, null);
    } else {
      assert.equal(receipt.childCount, 0);
      if (scenario === 'duplicate') assert.match(receipt.failure, /attempt already consumed/);
      if (scenario === 'changed-readback')
        assert.match(receipt.failure, /immediate readback changed/);
      if (scenario === 'preview') {
        assert.equal(receipt.failure, null);
        assert.equal(receipt.directoryExists, false);
        assert.equal(receipt.path, '');
        assert.equal(receipt.plans, 2);
      }
    }
  }
});

test('reviewed Runtime render arguments reject missing changed malformed pins before native reads', (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'reviewed-render-pins-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const target = path.join(directory, 'arguments.json');
  const document = { hub: ['template', 'dummy-hub'], tailscale: ['template', 'dummy-tail'] };
  const writePin = (text) => {
    writeFileSync(target, text);
    return {
      path: target,
      sha256: crypto.createHash('sha256').update(readFileSync(target)).digest('hex'),
    };
  };
  const valid = writePin(JSON.stringify(document));
  assert.deepEqual(readReviewedRuntimeRenderArguments(valid), document);
  const checker = readFileSync('tools/deploy/assert-reviewed-runtime-custody.mjs', 'utf8');
  const pinnedRead = checker.indexOf("    const templateArgs = args.includes('--check-render')");
  const custodyRead = checker.indexOf(
    '    const packet = postAdmission?.packet ?? checkCustody(custodyOptions);',
  );
  const renderBlock = checker.indexOf("    if (args.includes('--check-render')) {");
  assert(pinnedRead >= 0 && pinnedRead < custodyRead);
  assert(
    checker.indexOf('      checkRenderArguments(templateArgs.hub', renderBlock) <
      checker.indexOf('      const hub = liveRelease(', renderBlock),
  );
  const cases = [
    [
      'missing',
      () => {
        unlinkSync(target);
        return valid;
      },
      /ENOENT/,
    ],
    [
      'changed',
      () => {
        writePin(JSON.stringify({ ...document, hub: ['changed'] }));
        return valid;
      },
      /input pin changed/,
    ],
    ['malformed', () => writePin('{'), /Pinned custody JSON invalid/],
    [
      'wrong-arrays',
      () => writePin(JSON.stringify({ hub: [], tailscale: 'wrong' })),
      /exact Hub and Tail arrays/,
    ],
  ];
  for (const [name, arrange, refusal] of cases) {
    writePin(JSON.stringify(document));
    const pin = arrange();
    assert.throws(() => readReviewedRuntimeRenderArguments(pin), refusal, name);
    const missingCustody = path.join(directory, 'must-not-read-custody.json');
    const result = spawnSync(
      process.execPath,
      [
        'tools/deploy/assert-reviewed-runtime-custody.mjs',
        '--custody',
        missingCustody,
        '--sha256',
        'a'.repeat(64),
        '--run-id',
        'dummy',
        '--runtime-values',
        'dummy',
        '--check-render',
        '--render-arguments',
        pin.path,
        '--render-arguments-sha256',
        pin.sha256,
        '--tailscale-chart',
        'dummy',
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 30000 },
    );
    assert.notEqual(result.status, 0, name);
    assert.match(
      result.stderr,
      /Reviewed runtime custody or native admin preservation check refused/,
      name,
    );
    assert.equal(
      result.stderr.includes(missingCustody),
      false,
      'public failure retains private input details',
    );
    assert.equal(existsSync(target), name !== 'missing', 'refusal never recreates missing input');
  }
});

test('reviewed Runtime render arguments keep their original pin through strict selection', (t) => {
  const normalized = source.replaceAll('\r\n', '\n');
  const definition = (name) => {
    const start = normalized.indexOf(`function ${name} {`);
    const end = normalized.indexOf('\nfunction ', start + 1);
    assert(start >= 0 && end > start);
    return normalized.slice(start, end);
  };
  const directory = mkdtempSync(path.join(tmpdir(), 'reviewed-render-selection-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  for (const scenario of ['valid', 'missing', 'changed', 'preview']) {
    const parent = path.join(directory, scenario);
    mkdirSync(parent);
    const target = path.join(parent, 'arguments.json');
    writeFileSync(target, JSON.stringify({ hub: ['dummy'], tailscale: ['dummy'] }));
    const originalSha = crypto.createHash('sha256').update(readFileSync(target)).digest('hex');
    if (scenario === 'missing') unlinkSync(target);
    if (scenario === 'changed') writeFileSync(target, '{}');
    const result = spawnSync(
      'pwsh',
      [
        '-NoProfile',
        '-Command',
        `
$ErrorActionPreference='Stop';$preview=$${scenario === 'preview'};$repoRoot=${quote(process.cwd())}
$script:runtimeImageSelectionAuthorityPin=@{path='synthetic';sha256=('a'*64)};$script:retainedRuntimeOutputDirectory=${quote(parent)}
$SigningContinuationPath='synthetic';$SigningContinuationSha256=('a'*64);$script:retainedRuntimeCheckerReceiptPin=@{path='synthetic';sha256=('b'*64)}
$script:children=0;$script:request=$null
${['Get-SigningContinuationHash', 'Write-SigningContinuationImmutable', 'Invoke-StrictRuntimeImageSelection'].map(definition).join('\n')}
$selection=Join-Path ${quote(parent)} 'runtime-selection';New-Item -ItemType Directory -Path $selection|Out-Null
$receipt=Join-Path $selection 'selection.json';[IO.File]::WriteAllText($receipt,'{}')
$script:descriptor=@{receipt=$receipt;sha256=(Get-SigningContinuationHash $receipt);hubOverlay=(Join-Path $selection 'image-values.json');tailOverlay=(Join-Path $selection 'tailscale-image-values.json')}
function node {$script:children++;$script:request=Get-Content -LiteralPath $args[-1] -Raw|ConvertFrom-Json;$global:LASTEXITCODE=0;return ($script:descriptor|ConvertTo-Json -Compress)}
$failure=$null;try{Invoke-StrictRuntimeImageSelection -Mode before-helm -InvocationId pre-observer -RenderArgumentsPath ${quote(target)} -RenderArgumentsSha256 ${quote(originalSha)}}catch{$failure=$_.Exception.Message}
@{children=$script:children;request=$script:request;failure=$failure;requestExists=(Test-Path -LiteralPath (Join-Path ${quote(parent)} 'runtime-selection-pre-observer.request.json'))}|ConvertTo-Json -Depth 10 -Compress
`,
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 30000 },
    );
    assert.equal(result.status, 0, result.stderr);
    const receipt = JSON.parse(result.stdout);
    if (scenario === 'valid') {
      assert.equal(receipt.failure, null);
      assert.equal(receipt.children, 1);
      assert.deepEqual(receipt.request.renderArguments, { path: target, sha256: originalSha });
    } else {
      assert.equal(receipt.children, 0);
      assert.equal(receipt.requestExists, false);
      if (scenario === 'preview') assert.equal(receipt.failure, null);
      else assert(receipt.failure);
    }
  }
});

test('native preservation refusal stops before Helm effects and admitted preservation retains health', () => {
  const start = source.indexOf('        $atomicArguments = if ($DisableAtomicRollback)');
  const end = source.indexOf(
    "        if (-not $PSBoundParameters.ContainsKey('OperatorAssertionActiveKid')) {",
    source.indexOf('        $runtimeRotationOverrides = $rotationHelmOverrides', start),
  );
  assert(start > 0 && end > start);
  for (const [preserve, refuse, upgrades, health] of [
    [false, false, 1, 1],
    [true, false, 0, 1],
    [true, true, 0, 0],
  ]) {
    const expression = `$ErrorActionPreference='Stop';$preview=$false;$DisableAtomicRollback=$false;$PreserveAdminRuntime=$${preserve};$refuse=$${refuse};$ReviewedRuntimeCustodyPath=$(if($PreserveAdminRuntime){'custody'}else{''});$ReviewedRuntimeCustodySha256='hash';$RunId='new-run';$repoRoot='repo';$release='veyviz-staging';$namespace='veyviz-staging';$chartPath='reviewed-chart';$currentPhase='Runtime';$runtimeValuesArguments=@('--values','reviewed-values');$rotationHelmOverrides=@();$baseValuesPath='base';$productValuesPath='staging';$runtimeOverlayPath='regenerated-TF';$imageOverlayPath='regenerated-images';$tailscaleChartPath='tailscale-chart';$tailscaleValuesPath='base-tailscale';$tailscaleImageOverlayPath='tailscale-images';$tailscaleRuntimeOverlayPath='tailscale-runtime';$RuntimeValuesPath='reviewed-values';$reviewedRenderArgumentsPath='';$reviewedRenderArgumentsSha256='';$tailscaleHelmStatusPath='status';$tailscaleWorkloadsLivePath='live';$script:deferredRuntimeFailures=@();$script:upgrades=0;$script:health=0;$script:render=$null
function Assert-ReviewedRuntimeCustody { return @{chartPath='reviewed-chart';turnReconcileNonce='retained-run';mongoRolloutNonce='retained-run-enforced'} }
function Get-DeployedOperatorAssertionKid { return 'retained-kid' }
function Write-ReviewedRuntimeRenderArguments { param($Document) $script:render=$Document;return @{path='private-arguments';sha256=('a'*64)} }
function Read-PinnedRuntimeStageAdmission { return $null }
function Invoke-StrictRuntimeImageSelection { param($Mode,$InvocationId,$RenderArgumentsPath,$RenderArgumentsSha256) $script:guardCalls+=@('selection:'+$Mode+':'+$InvocationId) }
function Start-ReviewedRuntimeObserver { $script:guardCalls+=@('start-observer') }
function Assert-ReviewedRuntimeObserver { param($MinimumWaitSeconds) $script:guardCalls+=@("observer:$MinimumWaitSeconds") }
function Invoke-NativeCommand { param($Stage,$FilePath,$Arguments) if($FilePath -eq 'node' -and $refuse){throw 'native comparison refused'};if($FilePath -eq 'helm'){$script:upgrades++} }
function Assert-HelmReleaseHealthy { param($Release,$Namespace,$StatusPath,$WorkloadsPath,[switch]$DeferFailure) $script:health++ }
$script:guardCalls=@();$script:runtimeImageSelectionAuthorityPin=$null
$failure=$null;try { ${source.slice(start, end)} } catch { $failure=$_.Exception.Message }
@{upgrades=$script:upgrades;health=$script:health;failure=$failure;overrides=$runtimeRotationOverrides;render=$script:render;guardCalls=$script:guardCalls} | ConvertTo-Json -Depth 12 -Compress`;
    const result = spawnSync('powershell', ['-NoProfile', '-Command', expression], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.upgrades, upgrades);
    assert.equal(parsed.health, health);
    assert.deepEqual(
      parsed.guardCalls,
      refuse
        ? []
        : [
            'selection:before-helm:pre-observer',
            'start-observer',
            `observer:${preserve ? 1800 : 1200}`,
          ],
    );
    if (refuse) assert.match(parsed.failure, /native comparison refused/);
    else {
      assert.equal(parsed.failure, null);
      assert(
        parsed.overrides.includes(
          `machineIngress.turnTcpProxy.reconcileNonce=${preserve ? 'retained-run' : 'new-run'}`,
        ),
      );
      if (preserve) {
        assert(
          parsed.render.hub.includes('regenerated-TF') &&
            parsed.render.hub.includes('regenerated-images'),
        );
        assert(
          parsed.render.hub.includes('--dry-run=server') &&
            parsed.render.hub.includes('--is-upgrade'),
        );
        assert(parsed.render.hub.includes('mongodb.auth.rolloutNonce=retained-run-enforced'));
      }
    }
  }
});

test('Mongo preservation uses the live nonce and refuses bootstrap before any upgrade', () => {
  const argsStart = source.indexOf(
    '        $enforcedHelmValueArguments = $helmValueArguments + @(',
  );
  const argsEnd = source.indexOf('        Invoke-NativeCommand', argsStart);
  const stateStart = source.indexOf('        $mongoState = Get-HelmMongoState');
  const stateEnd = source.indexOf('        # Helm applies new/changed resources', stateStart);
  assert(argsStart > 0 && argsEnd > argsStart && stateStart > 0 && stateEnd > stateStart);
  for (const [preserve, exists, phase, mode, refused, upgrades] of [
    [true, true, 'enforced', 'clients', false, 0],
    [true, false, '', '', true, 0],
    [true, true, 'bootstrap', 'closed', true, 0],
    [true, true, 'enforced', 'closed', true, 0],
    [false, false, '', '', false, 1],
    [false, true, 'enforced', 'clients', false, 0],
  ]) {
    const expression = `$ErrorActionPreference='Stop';$PreserveAdminRuntime=$${preserve};$RunId='new-run';$reviewedRuntime=@{mongoRolloutNonce='live-enforced'};$helmValueArguments=@();$bootstrapHelmValueArguments=@();$currentPhase='Runtime';$release='veyviz-staging';$namespace='veyviz-staging';$chartPath='chart';$script:upgrades=0
function Get-HelmMongoState { return @{Exists=$${exists};Phase='${phase}';NetworkMode='${mode}'} }
function Assert-ReviewedRuntimeObserver { param($MinimumWaitSeconds) if($MinimumWaitSeconds -ne 1800){throw 'unexpected observer budget'};$script:observerGuards++ }
function Invoke-NativeCommand { param($Stage,$FilePath,$Arguments) if($FilePath -eq 'helm' -and $Arguments[0] -eq 'upgrade'){$script:upgrades++} }
$script:observerGuards=0
$failure=$null;try { ${source.slice(argsStart, argsEnd)} ${source.slice(stateStart, stateEnd)} } catch { $failure=$_.Exception.Message }
@{failure=$failure;upgrades=$script:upgrades;arguments=$enforcedHelmValueArguments;observerGuards=$script:observerGuards} | ConvertTo-Json -Compress`;
    const result = spawnSync('powershell', ['-NoProfile', '-Command', expression], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.upgrades, upgrades);
    assert.equal(parsed.observerGuards, upgrades);
    assert(
      parsed.arguments.includes(
        `mongodb.auth.rolloutNonce=${preserve ? 'live-enforced' : 'new-run-enforced'}`,
      ),
    );
    if (refused) assert.match(parsed.failure, /existing enforced\/clients Mongo/);
    else assert.equal(parsed.failure, null);
  }
});

test('signing record equality ignores object key order and preserves every value and JSON type', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'veyviz-signing-record-equality-'));
  const fixture = path.join(directory, 'records.json');
  const record = {
    key: 'image',
    imageRef: 'image@sha256:exact',
    originBuildId: 'origin',
    sourceRevision: 'source',
    classification: 'first-party',
    releaseConfigDigest: 'config',
    metadata: { enabled: true, value: 1, absent: null, nested: [[], [null], [{ a: 1, b: 2 }]] },
  };
  const reordered = {
    metadata: { nested: [[], [null], [{ b: 2, a: 1 }]], absent: null, value: 1, enabled: true },
    releaseConfigDigest: 'config',
    classification: 'first-party',
    sourceRevision: 'source',
    originBuildId: 'origin',
    imageRef: record.imageRef,
    key: 'image',
  };
  const cases = [{ name: 'reordered', record: reordered, equal: true }];
  for (const field of [
    'key',
    'imageRef',
    'originBuildId',
    'sourceRevision',
    'classification',
    'releaseConfigDigest',
  ])
    cases.push({ name: field, record: { ...record, [field]: 'changed' }, equal: false });
  for (const [name, change] of [
    [
      'added',
      (r) => {
        r.added = null;
      },
    ],
    [
      'missing',
      (r) => {
        delete r.metadata.absent;
      },
    ],
    [
      'booleanType',
      (r) => {
        r.metadata.enabled = 'true';
      },
    ],
    [
      'numberType',
      (r) => {
        r.metadata.value = '1';
      },
    ],
    [
      'nullType',
      (r) => {
        r.metadata.absent = '';
      },
    ],
    [
      'arrayOrder',
      (r) => {
        r.metadata.nested.reverse();
      },
    ],
    [
      'arrayShape',
      (r) => {
        r.metadata.nested[1] = null;
      },
    ],
    [
      'keyCase',
      (r) => {
        r.metadata.Enabled = r.metadata.enabled;
        delete r.metadata.enabled;
      },
    ],
  ]) {
    const changed = structuredClone(record);
    change(changed);
    cases.push({ name, record: changed, equal: false });
  }
  try {
    writeFileSync(fixture, JSON.stringify({ record, cases }));
    const before = readFileSync(fixture);
    const expression = `$ErrorActionPreference='Stop';Set-StrictMode -Version 2.0
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${path.resolve(scriptPath).replaceAll("'", "''")}',[ref]$tokens,[ref]$errors)
$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -CEQ 'ConvertTo-SigningContinuationCanonicalJson');Set-Item -LiteralPath Function:ConvertTo-SigningContinuationCanonicalJson -Value $fn[0].Body.GetScriptBlock()
$f=Get-Content -LiteralPath '${fixture.replaceAll("'", "''")}' -Raw|ConvertFrom-Json;$original=ConvertTo-SigningContinuationCanonicalJson $f.record
@($f.cases|ForEach-Object{@{name=$_.name;equal=((ConvertTo-SigningContinuationCanonicalJson $_.record) -ceq $original)}})|ConvertTo-Json -Compress`;
    const result = spawnSync('powershell', ['-NoProfile', '-Command', expression], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      JSON.parse(result.stdout),
      cases.map(({ name, equal }) => ({ name, equal })),
    );
    assert.deepEqual(readFileSync(fixture), before);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('ordinary signing packets permit absent retirement history under native StrictMode', () => {
  const result = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `
$ErrorActionPreference='Stop';Set-StrictMode -Version 2.0
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${path.resolve(scriptPath).replaceAll("'", "''")}',[ref]$tokens,[ref]$errors)
$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -CEQ 'Get-SigningContinuationRetiredSubmission')
Set-Item -LiteralPath Function:Get-SigningContinuationRetiredSubmission -Value $fn[0].Body.GetScriptBlock()
$ordinary='{"schema":1,"jobs":[],"effectiveRecords":[]}'|ConvertFrom-Json
if($null -ne (Get-SigningContinuationRetiredSubmission $ordinary ([pscustomobject]@{id='native-original'}))){throw 'ordinary job classified retired'}
$ordinary|Add-Member retiredSubmissions @()
if($null -ne (Get-SigningContinuationRetiredSubmission $ordinary ([pscustomobject]@{id='native-original'}))){throw 'empty retirement history classified retired'}
'accepted'
`,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'accepted');
});

test('signing resume diagnoses an actual runtime-values parameter configuration mismatch', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'veyviz-signing-config-'));
  const run = path.join(directory, 'run.json');
  const overlay = path.join(directory, 'values.yaml');
  writeFileSync(run, '{}\n');
  writeFileSync(overlay, 'runtimePlaceholders: {}\n');
  try {
    const result = spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `
$ErrorActionPreference='Stop';Set-StrictMode -Version 2.0
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${path.resolve(scriptPath).replaceAll("'", "''")}',[ref]$tokens,[ref]$errors)
$functions=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true))
foreach($name in @('Get-Sha256Digest','Get-TextSha256Digest','Get-SigningContinuationHash','Get-ReleaseConfigSnapshot')){$fn=@($functions|Where-Object Name -CEQ $name)[0];Set-Item -LiteralPath ('Function:'+$name) -Value $fn.Body.GetScriptBlock()}
$repoRoot=(Resolve-Path '.').Path;$terraformDir=Join-Path $repoRoot 'deploy/terraform/envs/prod';$tailscaleChartPath=Join-Path $repoRoot 'deploy/helm/tailscale-operator'
$firstPartyCloudBuildConfigPath=Join-Path $repoRoot 'cloudbuild.images.yaml';$externalCloudBuildConfigPath=Join-Path $repoRoot 'cloudbuild.external-images.yaml';$signingCloudBuildConfigPath=Join-Path $repoRoot 'cloudbuild.sign-image.yaml';$targetRendererPath=Join-Path $repoRoot 'tools/deploy/render-greenfield-target-profile.mjs'
$tfvarsPath=Join-Path $repoRoot 'deploy/config/tenants/veyviz-staging.premium-shared-cost.tfvars.json';$backendPath=Join-Path $terraformDir 'backend-veyviz-staging.hcl';$targetInputPath=Join-Path $repoRoot 'deploy/config/environments/veyviz-staging.json';$ProjectBootstrapTfvarsPath='';$RuntimeValuesPath='';$ReviewedRuntimeCustodyPath=''
$sealed=Get-ReleaseConfigSnapshot;$RuntimeValuesPath='${overlay.replaceAll("'", "''")}';$actual=Get-ReleaseConfigSnapshot
$runManifestPath='${run.replaceAll("'", "''")}';$c=[pscustomobject]@{original=@{run=@{sha256=(Get-SigningContinuationHash $runManifestPath)}};originalSourceCommit='old';originalConfigDigest='original';executorCommit='current';executorConfigDigest=$sealed.digest}
$fn=@($functions|Where-Object Name -CEQ 'Assert-SigningContinuationResume')[0];$guard=@($fn.Body.EndBlock.Statements|Where-Object{$_.Extent.Text.StartsWith('if ((Get-SigningContinuationHash $runManifestPath)')})[0].Extent.Text
$control=[scriptblock]::Create('param($Existing,$CurrentSource,$CurrentConfig)'+[Environment]::NewLine+$guard)
$failure='';try{& $control -Existing @{source=@{commit='old'};config=@{digest='original'}} -CurrentSource @{commit='current';clean=$true} -CurrentConfig $actual}catch{$failure=$_.Exception.Message}
@{failure=$failure;actual=$actual.digest;sealed=$sealed.digest;changed=($actual.digest -cne $sealed.digest)}|ConvertTo-Json -Compress
`,
      ],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stderr);
    const measured = JSON.parse(result.stdout);
    assert.equal(measured.changed, true);
    assert.match(measured.failure, /"executorConfig":false/);
    assert.match(measured.failure, /"executorSource":true/);
    assert(measured.failure.includes(`actualConfig=${measured.actual}`));
    assert(measured.failure.includes(`expectedConfig=${measured.sealed}`));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('retired signing terminal history requires exact custody and never provides effective coverage or retry', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'veyviz-retired-signing-'));
  const fixturePath = path.join(directory, 'fixture.json');
  const old = {
    key: 'analytics-service',
    imageRef: `registry/analytics-service@sha256:${'a'.repeat(64)}`,
    originBuildId: 'origin-old',
    classification: 'first-party',
    sourceRevision: 'b'.repeat(40),
    mirroredSource: 'NONE',
  };
  const replacement = {
    ...old,
    imageRef: `registry/analytics-service@sha256:${'c'.repeat(64)}`,
    originBuildId: 'origin-new',
    sourceRevision: '',
  };
  const id = '792ad2cc-e36a-4fc3-9a83-dc13b3269005',
    runId = 'retired-test';
  const substitutions = {
    _IMAGE_REF: old.imageRef,
    _KMS_KEY_REF: 'kms',
    _SOURCE_URI: 'source',
    _SOURCE_REVISION: old.sourceRevision,
    _ORIGIN_BUILD_ID: old.originBuildId,
    _IMAGE_CLASSIFICATION: old.classification,
    _MIRRORED_SOURCE: 'NONE',
    _RELEASE_SERVICE_ACCOUNT: 'service-account',
    _RELEASE_CONFIG_DIGEST: 'sha256:old-config',
    _EVIDENCE_BUCKET: 'bucket',
    _EVIDENCE_PREFIX: `release-evidence/${runId}/continuations/old/analytics-service`,
  };
  const job = {
    key: old.key,
    id,
    record: old,
    substitutions,
    signingConfigDigest: 'sha256:old-config',
  };
  const steps = [
    { id: 'scan-image-vulnerabilities', name: 'pinned-grype', args: ['--fail-on', 'critical'] },
  ];
  const native = {
    id,
    projectId: 'veyviz-staging',
    name: `projects/687844045024/locations/asia-south1/builds/${id}`,
    serviceAccount: 'service-account',
    substitutions,
    steps,
  };
  const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
  const save = (name, value) => {
    const file = path.join(directory, name);
    writeFileSync(file, JSON.stringify(value));
    return { path: file, sha256: digest(readFileSync(file)) };
  };
  const original = {
    run: { sha256: 'run-pin' },
    manifest: save('original.json', { records: [replacement] }),
  };
  const priorContinuation = save('prior.json', {
    schema: 1,
    runId,
    project: 'veyviz-staging',
    region: 'asia-south1',
    original,
    effectiveRecords: [old],
    executorConfigDigest: job.signingConfigDigest,
  });
  const retired = {
    key: old.key,
    id,
    priorContinuation,
    planned: save('planned.json', { ...job, id: '' }),
    nativeSubmit: save('native.json', native),
    submitted: save('submitted.json', job),
    job,
    replacement: { original: old, effective: replacement },
  };
  const continuation = {
    runId,
    project: 'veyviz-staging',
    region: 'asia-south1',
    original,
    originalSourceCommit: 'd'.repeat(40),
    kmsKey: 'kms',
    sourceUri: 'source',
    serviceAccount: 'service-account',
    evidenceBucket: 'bucket',
    acceptedSigningConfigDigests: [job.signingConfigDigest],
    effectiveRecords: [replacement],
    retiredSubmissions: [retired],
  };
  try {
    writeFileSync(
      fixturePath,
      JSON.stringify({ continuation, job, native: { ...native, status: 'FAILURE' } }),
    );
    const coverageStart = source.indexOf('  $proofs = @(); $pending = @(); $toSubmit = @()');
    const coverageEnd = source.indexOf('  # Resolve eligibility', coverageStart);
    const outputStart = source.indexOf('  $output = [pscustomobject]@{schema=1;', coverageEnd);
    const outputEnd = source.indexOf('\n  Write-SigningContinuationImmutable', outputStart);
    assert(coverageStart > 0 && coverageEnd > coverageStart && outputEnd > outputStart);
    const expression = `$ErrorActionPreference='Stop';$RunId='${runId}';$project='veyviz-staging';$region='asia-south1';$gcloudCommand='unused';$f=Get-Content -LiteralPath '${fixturePath.replaceAll("'", "''")}' -Raw|ConvertFrom-Json
. '${path.resolve('tools/deploy/operator-assertion-rotation.ps1').replaceAll("'", "''")}'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${path.resolve(scriptPath).replaceAll("'", "''")}',[ref]$tokens,[ref]$errors)
foreach($name in @('Get-SigningContinuationHash','ConvertTo-SigningContinuationCanonicalJson','Get-SigningContinuationRetiredSubmission','Assert-SigningContinuationJob','Get-SigningContinuationFinalCandidate','Get-SigningContinuationImportedSelection','Invoke-SigningContinuationReadback')){$fn=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $name);Set-Item -LiteralPath "Function:$name" -Value $fn[0].Body.GetScriptBlock()}
function Invoke-NativeCapture {param($Stage,$FilePath,$Arguments,$OutputPath) [IO.File]::WriteAllText($OutputPath,($script:native|ConvertTo-Json -Depth 30))}
$cases=@('valid','validExpired','validQueuedExpired','validSuccess','validSameDigestFailure','validSameDigestSuccess','id','duplicate','pin','priorPin','nativePin','submittedPin','source','origin','config','unknown','replacement','pending','queued','unknownStatus','effective','sameProvenance','steps','nativeSource','nativeOrigin','nativeConfig','successIncomplete','successExitCode','expiredEqualOnly','expiredShortQueue','expiredNoFinish','expiredStarted','expiredStatus','expiredUnknownStep','expiredTiming','expiredPullTiming','expiredExitCode','expiredOutputs','expiredResults','expiredBuildTiming');$results=@()
$cases+=@('validExpiredNoStart','validSameDigestSourceSuccess','metadataOnly','successMissingStatus','expiredZeroTtl','expiredInvalidTime')
foreach($case in $cases){$c=$f.continuation|ConvertTo-Json -Depth 40|ConvertFrom-Json;$j=$f.job|ConvertTo-Json -Depth 30|ConvertFrom-Json;$script:native=$f.native|ConvertTo-Json -Depth 30|ConvertFrom-Json
if($case -in @('validSuccess','validSameDigestSuccess','successIncomplete','successExitCode')){$script:native.status='SUCCESS';foreach($step in $script:native.steps){$step|Add-Member status 'SUCCESS'}}
if($case -in @('validExpired','validQueuedExpired') -or $case.StartsWith('expired')){$script:native.status='EXPIRED';$script:native|Add-Member queueTtl '3600s';$script:native|Add-Member createTime '2026-10-06T19:22:14.089988661Z';$script:native|Add-Member startTime '2026-10-06T20:24:43.492382478Z';$script:native|Add-Member finishTime '2026-10-06T20:24:43.492382478Z'}
if($case -in @('validSameDigestFailure','validSameDigestSuccess','sameProvenance')){$c.effectiveRecords[0].imageRef=$j.record.imageRef;$c.retiredSubmissions[0].replacement.effective.imageRef=$j.record.imageRef}
if($case -eq 'validExpiredNoStart'){$script:native.status='EXPIRED';$script:native|Add-Member queueTtl '3600s';$script:native|Add-Member createTime '2026-10-06T19:22:14.089988661Z';$script:native|Add-Member finishTime '2026-10-06T20:24:43.492382478Z'}
if($case -in @('validSameDigestSourceSuccess','metadataOnly')){$c.effectiveRecords[0].imageRef=$j.record.imageRef;$c.effectiveRecords[0].originBuildId=$j.record.originBuildId;if($case -eq 'metadataOnly'){$c.effectiveRecords[0].sourceRevision=$j.record.sourceRevision;$c.effectiveRecords[0]|Add-Member releaseConfigDigest 'metadata-only'};$c.retiredSubmissions[0].replacement.effective=$c.effectiveRecords[0];$script:native.status='SUCCESS';$script:native.steps[0]|Add-Member status 'SUCCESS'}
if($case -eq 'successMissingStatus'){$script:native.status='SUCCESS'}
if($case -eq 'expiredZeroTtl'){$script:native.queueTtl='0s'}
if($case -eq 'expiredInvalidTime'){$script:native.createTime='invalid'}
switch($case){'validQueuedExpired'{$script:native.steps[0]|Add-Member status 'QUEUED'} 'id'{$c.retiredSubmissions[0].id='different'} 'duplicate'{$c.retiredSubmissions+=@($c.retiredSubmissions[0])} 'pin'{$c.retiredSubmissions[0].planned.sha256='${'f'.repeat(64)}'} 'priorPin'{$c.retiredSubmissions[0].priorContinuation.sha256='${'f'.repeat(64)}'} 'nativePin'{$c.retiredSubmissions[0].nativeSubmit.sha256='${'f'.repeat(64)}'} 'submittedPin'{$c.retiredSubmissions[0].submitted.sha256='${'f'.repeat(64)}'} 'source'{$j.record.sourceRevision='${'e'.repeat(40)}'} 'origin'{$j.record.originBuildId='foreign'} 'config'{$j.signingConfigDigest='foreign'} 'unknown'{$j.id='unknown'} 'replacement'{$c.retiredSubmissions[0].replacement=$null} 'pending'{$script:native.status='WORKING'} 'queued'{$script:native.status='QUEUED'} 'unknownStatus'{$script:native.status='UNKNOWN'} 'effective'{$c.effectiveRecords=@($j.record)} 'sameProvenance'{$c.effectiveRecords[0].originBuildId=$j.record.originBuildId;$c.effectiveRecords[0].sourceRevision=$j.record.sourceRevision;$c.retiredSubmissions[0].replacement.effective=$c.effectiveRecords[0]} 'steps'{$script:native.steps[0].args=@('--fail-on','disabled')} 'nativeSource'{$script:native.substitutions._SOURCE_REVISION='foreign'} 'nativeOrigin'{$script:native.substitutions._ORIGIN_BUILD_ID='foreign'} 'nativeConfig'{$script:native.substitutions._RELEASE_CONFIG_DIGEST='foreign'} 'successIncomplete'{$script:native.steps[0].status='QUEUED'} 'successExitCode'{$script:native.steps[0]|Add-Member exitCode 1} 'expiredEqualOnly'{$script:native.PSObject.Properties.Remove('queueTtl')} 'expiredShortQueue'{$script:native.createTime=$script:native.finishTime} 'expiredNoFinish'{$script:native.PSObject.Properties.Remove('finishTime')} 'expiredStarted'{$script:native.startTime=$script:native.createTime} 'expiredStatus'{$script:native.steps[0]|Add-Member status 'SUCCESS'} 'expiredUnknownStep'{$script:native.steps[0]|Add-Member status 'UNKNOWN'} 'expiredTiming'{$script:native.steps[0]|Add-Member timing @{startTime=$script:native.createTime}} 'expiredPullTiming'{$script:native.steps[0]|Add-Member pullTiming @{startTime=$script:native.createTime}} 'expiredExitCode'{$script:native.steps[0]|Add-Member exitCode 0} 'expiredOutputs'{$script:native.steps[0]|Add-Member outputs @('output')} 'expiredResults'{$script:native|Add-Member results @{buildStepImages=@('image')}} 'expiredBuildTiming'{$script:native|Add-Member timing @{BUILD=@{startTime=$script:native.createTime}}}}
$failure=$null;$result=$null;try{Set-StrictMode -Version 2.0;$result=Invoke-SigningContinuationReadback $c $j '${directory.replaceAll("'", "''")}'}catch{$failure=$_.Exception.Message}finally{Set-StrictMode -Off};$results+=@{case=$case;failure=$failure;refused=($null -ne $failure);status=$result.status;nativeStatus=$result.nativeStatus;describePinned=($result.buildPath -and $result.buildSHA256 -ceq (Get-SigningContinuationHash $result.buildPath));proofEligible=$result.proofEligible;retryEligible=$result.retryEligible;proof=$result.proof}}
$coverage=@();$ReadOnly=$true
foreach($historicalStatus in @('RETIRED_FAILURE','RETIRED_EXPIRED','RETIRED_SUCCESS')){foreach($scenario in @('historyOnly','missingCurrent','completeSelected')){
$c=$f.continuation;$c.effectiveRecords=@($f.continuation.effectiveRecords[0]);$jobs=@($f.job);$readbacks=@(@{key=$f.job.key;buildId=$f.job.id;status=$historicalStatus;proof=$null})
for($i=1;$i -le 37;$i++){$record=[pscustomobject]@{key="ordinary-$i";imageRef="image-$i"};$c.effectiveRecords+=$record;$jobs+=@{id="id-$i";record=$record};$readbacks+=@{key=$record.key;buildId="id-$i";status=$(if($scenario -eq 'historyOnly'){$historicalStatus}else{'SUCCESS'})}}
if($scenario -eq 'completeSelected'){$jobs+=@{id='selected-current';record=$c.effectiveRecords[0]};$readbacks+=@{key=$f.job.key;buildId='selected-current';status='SUCCESS'}}
${source.slice(coverageStart, coverageEnd)}
${source.slice(outputStart, outputEnd)}
$coverage+=@{status=$historicalStatus;scenario=$scenario;effective=@($c.effectiveRecords).Count;proofs=@($output.proofs).Count;pending=@($output.pending);completed=$output.completed}}}
@{cases=$results;coverage=$coverage}|ConvertTo-Json -Depth 6 -Compress`;
    const result = spawnSync('powershell', ['-NoProfile', '-Command', expression], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const { cases: rows, coverage } = JSON.parse(result.stdout);
    assert.equal(rows[0].refused, false, rows[0].failure);
    assert.deepEqual(rows[0], {
      case: 'valid',
      failure: null,
      refused: false,
      status: 'RETIRED_FAILURE',
      nativeStatus: 'FAILURE',
      describePinned: true,
      proofEligible: false,
      retryEligible: false,
      proof: null,
    });
    for (const row of rows.filter((row) => row.case.startsWith('valid'))) {
      const nativeStatus = row.case.includes('Expired')
        ? 'EXPIRED'
        : row.case.includes('Success')
          ? 'SUCCESS'
          : 'FAILURE';
      assert.deepEqual(row, {
        case: row.case,
        failure: null,
        refused: false,
        status: `RETIRED_${nativeStatus}`,
        nativeStatus,
        describePinned: true,
        proofEligible: false,
        retryEligible: false,
        proof: null,
      });
    }
    assert(
      rows.filter((row) => !row.case.startsWith('valid')).every((row) => row.refused),
      JSON.stringify(rows),
    );
    for (const row of coverage) {
      assert.equal(row.effective, 38);
      assert.equal(
        row.proofs,
        row.scenario === 'historyOnly' ? 0 : row.scenario === 'missingCurrent' ? 37 : 38,
      );
      assert.equal(row.completed, row.scenario === 'completeSelected');
      if (row.scenario === 'missingCurrent') assert.deepEqual(row.pending, ['analytics-service']);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('selective signing retries defer incomplete records, cap effects and exhaust each expired admission once', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'veyviz-selective-signing-'));
  const runId = 'selective-test';
  const records = Array.from({ length: 38 }, (_, i) => ({
    key: `image-${i}`,
    imageRef: `registry/image-${i}@sha256:${'a'.repeat(64)}`,
    classification: 'first-party',
    originBuildId: `origin-${i}`,
    sourceRevision: 'b'.repeat(40),
    mirroredSource: 'NONE',
  }));
  const manifest = path.join(directory, 'manifest.json');
  writeFileSync(manifest, JSON.stringify({ records }));
  const jobs = records.map((record, i) => ({
    key: record.key,
    id: `native-${i}`,
    record,
    signingConfigDigest: 'sha256:config',
    substitutions: {
      _IMAGE_REF: record.imageRef,
      _KMS_KEY_REF: 'kms',
      _SOURCE_URI: 'source',
      _SOURCE_REVISION: record.sourceRevision,
      _ORIGIN_BUILD_ID: record.originBuildId,
      _IMAGE_CLASSIFICATION: record.classification,
      _MIRRORED_SOURCE: record.mirroredSource,
      _RELEASE_SERVICE_ACCOUNT: 'account',
      _RELEASE_CONFIG_DIGEST: 'sha256:config',
      _EVIDENCE_BUCKET: 'bucket',
      _EVIDENCE_PREFIX: `release-evidence/${runId}/continuations/prior/${record.key}`,
    },
  }));
  const continuation = {
    runId,
    original: { manifest: { path: manifest } },
    originalSourceCommit: 'c'.repeat(40),
    effectiveRecords: records,
    jobs,
    acceptedSigningConfigDigests: ['sha256:config'],
    executorConfigDigest: 'sha256:config',
    kmsKey: 'kms',
    sourceUri: 'source',
    serviceAccount: 'account',
    evidenceBucket: 'bucket',
    newEligibleKeys: ['image-0', 'image-1'],
    retryBuildIds: ['native-0', 'native-1'],
    deferredKeys: records.slice(2).map((r) => r.key),
    submissionBudget: 2,
  };
  const fixture = path.join(directory, 'fixture.json');
  const script = path.join(directory, 'control.ps1');
  try {
    writeFileSync(fixture, JSON.stringify(continuation));
    writeFileSync(
      script,
      `$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${path.resolve(scriptPath).replaceAll("'", "''")}',[ref]$tokens,[ref]$errors)
if(@($errors).Count){throw 'controller parse error'}
foreach($name in @('Get-SigningContinuationHash','ConvertTo-SigningContinuationCanonicalJson','Write-SigningContinuationImmutable','Assert-SigningContinuationBatch','Get-SigningContinuationRetiredSubmission','Assert-SigningContinuationJob','Get-SigningContinuationFinalCandidate','Get-SigningContinuationImportedSelection','Invoke-SigningContinuation','Assert-SigningContinuationRuntimeImages')){
$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $name);if($fn.Count -ne 1){throw 'function missing'};Set-Item -LiteralPath ('Function:'+$name) -Value $fn[0].Body.GetScriptBlock()}
. '${path.resolve('tools/deploy/operator-assertion-rotation.ps1').replaceAll("'", "''")}'
$RunId='${runId}';$project='veyviz-staging';$region='asia-south1';$gcloudCommand='gcloud';$signingCloudBuildConfigPath='signing.yaml';$SigningContinuationPath='sealed-test';$SigningContinuationSha256='sealed-sha';$SigningRetainedProofIndexPath=$null;$SigningRetainedProofIndexSha256=$null
function Read-SigningContinuation { param($Path,$Sha256) Assert-SigningContinuationBatch $script:c;foreach($j in $script:c.jobs){Assert-SigningContinuationJob $script:c $j};return $script:c }
function Invoke-SigningContinuationReadback { param($Continuation,$Job,$AttemptDirectory) return @{key=$Job.key;buildId=$Job.id;status=$(if($script:states.ContainsKey($Job.id)){$script:states[$Job.id]}else{'QUEUED'})} }
function Invoke-NativeCapture { param($Stage,$FilePath,$Arguments,$OutputPath) if($Arguments[0] -cne 'builds' -or $Arguments[1] -cne 'submit'){throw 'unexpected native effect'};$script:submits++;@{id="new-$script:submits"}|ConvertTo-Json|Set-Content -LiteralPath $OutputPath }
function Invoke-NativeCommand { $script:runtimeEffects++ }
$results=@()
foreach($case in @('deferred','historyInventory','exactDuplicate','overflow','partition','pending','ambiguous','exhausted','duplicateBindings','provenance','origin','budgetType','default','imported','importedMissingCoverage','importedRetry','importedRootPin','importedJobChanged')){
$script:c=Get-Content -LiteralPath '${fixture.replaceAll("'", "''")}' -Raw|ConvertFrom-Json;$script:states=@{};foreach($j in $script:c.jobs){$script:states[$j.id]='SUCCESS'};$script:states['native-0']='EXPIRED';$script:states['native-1']='EXPIRED';$script:states['native-2']='FAILURE';$script:states['native-3']='EXPIRED';$script:submits=0;$script:runtimeEffects=0;$SigningAttemptId="attempt-$case";$signingEvidenceDir=Join-Path '${directory.replaceAll("'", "''")}' $case
$originalInventory=$script:c.jobs|ConvertTo-Json -Depth 20 -Compress
if($case.StartsWith('imported')){
  $script:c.effectiveRecords=$script:c.effectiveRecords|ConvertTo-Json -Depth 20|ConvertFrom-Json
  $record=$script:c.effectiveRecords[0];$record.key='policy-audit-service';$record.imageRef='registry/policy-audit-service@sha256:${'a'.repeat(64)}'
  $imported=$script:c.jobs[0]|ConvertTo-Json -Depth 20|ConvertFrom-Json;$imported.key=$record.key;$imported.id='imported-audit';$imported.record=$record;$imported.substitutions._IMAGE_REF=$record.imageRef;$imported.substitutions._EVIDENCE_PREFIX='release-evidence/genuine-audit-run/continuations/signed/policy-audit-service'
  $rootPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-root.json";Write-SigningContinuationImmutable $rootPath @{rootExecutorAdmissionPending=$false;runId='genuine-audit-run';signingAttemptId='signed'}
  $script:c|Add-Member importedSelectedProofs @(@{schema=1;key=$record.key;job=$imported;admission=@{path=$rootPath;sha256=(Get-SigningContinuationHash $rootPath)}})
  $script:c.newEligibleKeys=@();$script:c.retryBuildIds=@();$script:c.submissionBudget=0;$script:c.deferredKeys=@($script:c.effectiveRecords.key)
  foreach($j in $script:c.jobs){$script:states[$j.id]='SUCCESS'};$script:states[$imported.id]='SUCCESS'
  if($case -eq 'importedMissingCoverage'){$script:states['native-37']='FAILURE'}
  if($case -eq 'importedRetry'){$script:c.retryBuildIds=@($imported.id)}
  if($case -eq 'importedRootPin'){$script:c.importedSelectedProofs[0].admission.sha256='${'f'.repeat(64)}'}
  if($case -eq 'importedJobChanged'){$imported.substitutions._ORIGIN_BUILD_ID='changed-origin'}
}
if($case -eq 'historyInventory'){
$script:c.effectiveRecords=$script:c.effectiveRecords|ConvertTo-Json -Depth 20|ConvertFrom-Json
$oldDir=Join-Path $signingEvidenceDir 'continuations/prior';New-Item -ItemType Directory -Path $oldDir -Force|Out-Null
foreach($i in @(0,1)){$record=$script:c.effectiveRecords[$i];$record.imageRef=$record.imageRef.Replace('${'a'.repeat(64)}','${'e'.repeat(64)}');$past=$script:c.jobs[$i]|ConvertTo-Json -Depth 20|ConvertFrom-Json;$past.record=$record;$past.substitutions._IMAGE_REF=$record.imageRef;$past.id='';Write-SigningContinuationImmutable (Join-Path $oldDir "$($record.key).planned.json") $past;Write-SigningContinuationImmutable (Join-Path $oldDir "$($record.key).native-submit.json") @{id="history-native-$i"};$script:states["history-native-$i"]='EXPIRED'}
$script:c.retryBuildIds=@('history-native-0','history-native-1')
}
if($case -eq 'overflow'){$script:c.submissionBudget=1}
if($case -eq 'partition'){$script:c.deferredKeys=@($script:c.deferredKeys|Where-Object {$_ -cne 'image-37'})}
if($case -eq 'pending'){$script:states['native-0']='WORKING'}
if($case -eq 'provenance'){$script:c.jobs[0].substitutions._SOURCE_REVISION='${'d'.repeat(40)}'}
if($case -eq 'origin'){$script:c.jobs[0].substitutions._ORIGIN_BUILD_ID='different-origin'}
if($case -eq 'budgetType'){$script:c.submissionBudget='2'}
if($case -eq 'default'){$script:c.PSObject.Properties.Remove('deferredKeys');$script:c.PSObject.Properties.Remove('submissionBudget')}
if($case -in @('ambiguous','exhausted','exactDuplicate','duplicateBindings')){
$oldDir=Join-Path $signingEvidenceDir 'continuations/prior';New-Item -ItemType Directory -Path $oldDir -Force|Out-Null
$past=$script:c.jobs[0]|ConvertTo-Json -Depth 20|ConvertFrom-Json;$past.id='';Write-SigningContinuationImmutable (Join-Path $oldDir 'image-0.planned.json') $past
if($case -eq 'exhausted'){Write-SigningContinuationImmutable (Join-Path $oldDir 'image-0.native-submit.json') @{id='spent-retry'};$script:states['spent-retry']='EXPIRED'}
if($case -in @('exactDuplicate','duplicateBindings')){if($case -eq 'duplicateBindings'){$past.substitutions._EVIDENCE_PREFIX='release-evidence/${runId}/continuations/different/image-0';$past|ConvertTo-Json -Depth 20|Set-Content -LiteralPath (Join-Path $oldDir 'image-0.planned.json')};Write-SigningContinuationImmutable (Join-Path $oldDir 'image-0.native-submit.json') @{id='native-0'}}
}
$failure=$null;try{Invoke-SigningContinuation -ReadOnly:($case -eq 'default' -or $case.StartsWith('imported'))|Out-Null}catch{$failure=$_.Exception.Message}
$resultPath=Join-Path $signingEvidenceDir "continuations/$SigningAttemptId/result.json";$proof=$null;$runtimeRefused=$null
if(Test-Path -LiteralPath $resultPath){$proof=Get-Content -LiteralPath $resultPath -Raw|ConvertFrom-Json;try{Assert-SigningContinuationRuntimeImages $script:c $proof;$runtimeRefused=$false}catch{$runtimeRefused=$true}}
$results+=@{case=$case;submits=$script:submits;failure=$failure;proofs=@($proof.proofs).Count;pending=@($proof.pending);completed=$proof.completed;runtimeRefused=$runtimeRefused;runtimeEffects=$script:runtimeEffects;originalInventoryUnchanged=(($script:c.jobs|ConvertTo-Json -Depth 20 -Compress) -ceq $originalInventory);originalInventoryCount=@($script:c.jobs).Count}
}
$results|ConvertTo-Json -Depth 5 -Compress
`,
    );
    const result = spawnSync('powershell', ['-NoProfile', '-File', script], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const rows = JSON.parse(result.stdout);
    const valid = rows.find((r) => r.case === 'deferred');
    assert.equal(valid.submits, 2);
    assert.equal(valid.proofs, 34);
    assert.deepEqual(valid.pending.sort(), ['image-0', 'image-1', 'image-2', 'image-3']);
    assert.equal(valid.completed, false);
    assert.equal(valid.runtimeRefused, true);
    assert.match(valid.failure, /incomplete; Runtime remains refused/);
    const history = rows.find((r) => r.case === 'historyInventory');
    assert.equal(history.submits, 2);
    assert.equal(history.originalInventoryUnchanged, true);
    assert.equal(history.originalInventoryCount, 38);
    assert.equal(history.proofs, 34);
    assert.equal(history.completed, false);
    assert.equal(history.runtimeRefused, true);
    for (const row of rows.filter(
      (r) =>
        !['deferred', 'historyInventory', 'exactDuplicate', 'default', 'imported'].includes(r.case),
    )) {
      assert.equal(row.submits, 0, row.case);
      assert(row.failure, row.case);
    }
    assert.match(rows.find((r) => r.case === 'ambiguous').failure, /outcome is ambiguous/);
    assert.match(
      rows.find((r) => r.case === 'exhausted').failure,
      /another attempt is exhausted or pending/,
    );
    assert.match(
      rows.find((r) => r.case === 'duplicateBindings').failure,
      /inconsistent prior submission bindings/,
    );
    assert.equal(rows.find((r) => r.case === 'exactDuplicate').submits, 2);
    assert.match(
      rows.find((r) => r.case === 'provenance').failure,
      /substitution mismatch: _SOURCE_REVISION/,
    );
    assert.match(
      rows.find((r) => r.case === 'origin').failure,
      /substitution mismatch: _ORIGIN_BUILD_ID/,
    );
    const normal = rows.find((r) => r.case === 'default');
    assert.equal(normal.submits, 0);
    assert.equal(normal.proofs, 34);
    assert.equal(normal.completed, false);
    assert.equal(normal.runtimeRefused, true);
    const imported = rows.find((r) => r.case === 'imported');
    assert.equal(imported.failure, null);
    assert.equal(imported.submits, 0);
    assert.equal(imported.originalInventoryCount, 38);
    assert.equal(imported.originalInventoryUnchanged, true);
    assert.equal(imported.proofs, 38);
    assert.equal(imported.completed, true);
    const missingImportedCoverage = rows.find((r) => r.case === 'importedMissingCoverage');
    assert.equal(missingImportedCoverage.proofs, 37);
    assert.equal(missingImportedCoverage.completed, false);
    assert.equal(missingImportedCoverage.submits, 0);
    assert(rows.every((r) => r.runtimeEffects === 0));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('legacy selected jobs retain exact historical records, source defaults and read-only coverage', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'signing-legacy-selector-'));
  try {
    const ids = {
      'analytics-service': '4e5bdc3a-e96d-46a4-b509-3c3de0cb7671',
      'api-gateway': 'a630d0e2-939b-418f-a449-49142d9d6e67',
      'device-identity-service': '09823090-ec6d-4f80-a2d3-9ef47e160928',
    };
    const runId = 'customer-native-44d8dfb14df7-20261004-prep01',
      oldSource = '44d8dfb14df7323319e93c528d8ca0af7bd1e4ae',
      imageSource = 'b275164d7d41117ce8c6681eca31cb682ec16dee';
    const records = Array.from({ length: 38 }, (_, i) => ({
      key: Object.keys(ids)[i] ?? 'other-' + i,
      imageRef: 'registry/image@sha256:' + 'a'.repeat(64),
      sourceRevision: imageSource,
      releaseConfigDigest: '',
      originBuildId: 'origin-' + i,
      classification: 'first-party',
      mirroredSource: 'NONE',
    }));
    const jobs = records.slice(0, 3).map((record) => ({
      key: record.key,
      id: ids[record.key],
      record,
      signingConfigDigest: 'sha256:config',
      substitutions: {
        _IMAGE_REF: record.imageRef,
        _KMS_KEY_REF: 'kms',
        _SOURCE_URI: 'source',
        _SOURCE_REVISION: imageSource,
        _ORIGIN_BUILD_ID: record.originBuildId,
        _IMAGE_CLASSIFICATION: record.classification,
        _MIRRORED_SOURCE: 'NONE',
        _RELEASE_SERVICE_ACCOUNT: 'account',
        _RELEASE_CONFIG_DIGEST: 'sha256:config',
        _EVIDENCE_BUCKET: 'bucket',
        _EVIDENCE_PREFIX: `release-evidence/${runId}/${record.key}`,
      },
    }));
    const fixture = path.join(directory, 'fixture.json'),
      script = path.join(directory, 'check.ps1'),
      manifest = path.join(directory, 'manifest.json');
    writeFileSync(manifest, JSON.stringify({ records }));
    writeFileSync(
      fixture,
      JSON.stringify({
        current: {
          runId: 'current-d16',
          originalSourceCommit: 'd'.repeat(40),
          effectiveRecords: records,
          original: { manifest: { path: manifest } },
          jobs: Array.from({ length: 38 }, (_, i) => ({ id: 'd16-' + i })),
          submissionBudget: 0,
          newEligibleKeys: [],
          retryBuildIds: [],
          acceptedSigningConfigDigests: ['sha256:config'],
          kmsKey: 'kms',
          sourceUri: 'source',
          serviceAccount: 'account',
          evidenceBucket: 'bucket',
        },
        old: {
          rootReviewed: true,
          submissionReady: true,
          runId,
          originalSourceCommit: oldSource,
          jobs,
        },
      }),
    );
    writeFileSync(
      script,
      `$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${path.resolve(scriptPath).replaceAll("'", "''")}',[ref]$tokens,[ref]$errors);if(@($errors).Count){throw 'parse failed'}
foreach($name in @('Get-SigningContinuationHash','ConvertTo-SigningContinuationCanonicalJson','Get-SigningContinuationFinalCandidate','Get-SigningContinuationImportedSelection','Assert-SigningContinuationJob')){$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $name);Set-Item -LiteralPath ('Function:'+$name) -Value $fn[0].Body.GetScriptBlock()}
function Get-SigningContinuationRetiredSubmission{return $null};function Resolve-RecordSourceRevision{param($RunSourceRevision,$Record);if($Record.sourceRevision){return $Record.sourceRevision};return $RunSourceRevision}
$RunId='current-d16';$rows=@()
foreach($case in @('valid','missingCoverage','rootPin','record','job','duplicate','collision','retry','budget','eligible','sourceRun','prefix','rootReview','sourceFallback')){
  $f=Get-Content -LiteralPath '${fixture.replaceAll("'", "''")}' -Raw|ConvertFrom-Json;$c=$f.current;$old=$f.old
  if($case -eq 'sourceFallback'){$old.jobs[0].record.sourceRevision='';$old.jobs[0].substitutions._SOURCE_REVISION='${oldSource}';$c.effectiveRecords[0].sourceRevision=''}
  if($case -eq 'sourceRun'){$old.originalSourceCommit='${'d'.repeat(40)}'};if($case -eq 'rootReview'){$old.rootReviewed=$false}
  $rootPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-root.json";$old|ConvertTo-Json -Depth 30|Set-Content -LiteralPath $rootPath
  $entries=@(foreach($j in $old.jobs){@{schema=2;key=$j.key;job=$j;admission=@{path=$rootPath;sha256=(Get-SigningContinuationHash $rootPath)}}});$c|Add-Member importedSelectedProofs $entries
  if($case -eq 'missingCoverage'){$c.effectiveRecords=@($c.effectiveRecords|Where-Object key -CNE 'analytics-service')};if($case -eq 'rootPin'){$entries[0].admission.sha256='${'f'.repeat(64)}'}
  if($case -eq 'record'){$entries[0].job.record.releaseConfigDigest='sha256:config'};if($case -eq 'job'){$entries[0].job.id='unknown'};if($case -eq 'duplicate'){$c.importedSelectedProofs+=@($entries[0])};if($case -eq 'collision'){$c.jobs[0].id=$entries[0].job.id}
  if($case -eq 'retry'){$c.retryBuildIds=@($entries[0].job.id)};if($case -eq 'budget'){$c.submissionBudget=1};if($case -eq 'eligible'){$c.newEligibleKeys=@($entries[0].key)};if($case -eq 'prefix'){$entries[0].job.substitutions._EVIDENCE_PREFIX='release-evidence/current-d16/analytics-service'}
  $failure=$null;$selected=@();try{foreach($entry in $entries){Assert-SigningContinuationJob $c $entry.job;$selected+=Get-SigningContinuationImportedSelection $c $entry.job}}catch{$failure=$_.Exception.Message}
  $rows+=@{case=$case;failure=$failure;selected=@($selected).Count;original38=@($c.jobs).Count;current38=@($c.effectiveRecords).Count}
};$rows|ConvertTo-Json -Depth 4 -Compress`,
    );
    const result = spawnSync('pwsh', ['-NoProfile', '-File', script], {
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(result.status, 0, result.stderr);
    const rows = JSON.parse(result.stdout);
    for (const row of rows) {
      assert.equal(row.original38, 38);
      if (['valid', 'sourceFallback'].includes(row.case)) {
        assert.equal(row.failure, null, row.case);
        assert.equal(row.selected, 3);
        assert.equal(row.current38, 38);
      } else assert(row.failure, row.case);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('LPR import changes only its selected record and keeps exact original jobs and current37', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'signing-lpr-selector-'));
  try {
    const sourceCommit = 'd148e5c8fd449c0a8f38e26d0b68541c28281135',
      configDigest = 'sha256:efdfa6c407e05ea7c1773ad3b5bc22b6c641f787f68945c5c9a7a473442fa68e';
    const record = {
      key: 'lpr-service',
      imageRef:
        'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/lpr-service@sha256:' + 'b'.repeat(64),
      sourceRevision: sourceCommit,
      releaseConfigDigest: configDigest,
      originBuildId: '1edca25d-16c4-4b8e-af1f-898adde0cc1b',
      classification: 'first-party',
      mirroredSource: 'NONE',
    };
    const continuation = {
      schema: 1,
      runId: 'original-run',
      rootReviewed: true,
      submissionReady: true,
      original: { manifest: { path: 'immutable-original' } },
      jobs: Array.from({ length: 38 }, (_, i) => ({
        id: 'original-' + i,
        metadata: { a: 1, b: 2 },
      })),
      effectiveRecords: [
        record,
        ...Array.from({ length: 37 }, (_, i) => ({
          key: 'other-' + i,
          metadata: { a: '', b: null },
          ordered: ['first', 'second'],
        })),
      ],
      importedSelectedProofs: [],
      acceptedSigningConfigDigests: [configDigest],
      submissionBudget: 0,
      newEligibleKeys: [],
      retryBuildIds: [],
    };
    const job = {
      key: record.key,
      id: 'new-LPR-signer',
      record,
      substitutions: {
        _EVIDENCE_PREFIX: 'release-evidence/lpr-run/continuations/lpr-attempt/lpr-service',
      },
    };
    const fixture = path.join(directory, 'fixture.json'),
      script = path.join(directory, 'check.ps1');
    writeFileSync(fixture, JSON.stringify({ continuation, job }));
    writeFileSync(
      script,
      `$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${path.resolve(scriptPath).replaceAll("'", "''")}',[ref]$tokens,[ref]$errors);if(@($errors).Count){throw 'parse failed'}
foreach($name in @('Get-SigningContinuationHash','ConvertTo-SigningContinuationCanonicalJson','Get-SigningContinuationFinalCandidate','Get-SigningContinuationImportedSelection')){$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $name);Set-Item -LiteralPath ('Function:'+$name) -Value $fn[0].Body.GetScriptBlock()}
$rows=@()
foreach($case in @('valid','semanticReorder','current37Value','current37Type','current37NullAbsence','current37ArrayOrder','originalJobs','originalAppend','originalManifest','priorPin','priorRootReview','source','config','origin','prefix','record','duplicate','unknownSchema','retry','budget','eligible','finalValid','finalNoManifest','finalRootPending','finalExtra','finalDuplicate','finalPredecessorPin','finalOriginal38','finalCurrent35','finalLprReplaced','finalRetainedImport','finalSource','finalConfig','finalRetry','finalBudget','finalIamValid','finalIamProofPin','finalIamIncomplete','finalIamReportPin','finalIamReportJob','finalIamCurrent37','finalIamOriginal38','finalIamRetained7','finalIamSource','finalIamConfig','finalIamExtra','finalIamRetry','finalIamBudget','finalIamNoFour','finalAuditValid','finalAuditNoFive','finalAuditProofPin','finalAuditIncomplete','finalAuditReportJob','finalAuditCurrent37','finalAuditOriginal38','finalAuditRetained7','finalAuditSource','finalAuditConfig','finalAuditOrigin','finalAuditDigest','finalAuditExtra','finalAuditDuplicate','finalAuditRetry','finalAuditBudget','finalAuditIamSuccessorValid','finalAuditIamSuccessorSource','finalAuditIamSuccessorConfig','finalAuditIamSuccessorOrigin','finalAuditIamSuccessorDigest','finalAuditIamSuccessorExtraAuthority','finalAuditIamSuccessorDuplicate','finalAuditIamSuccessorOldSelected','finalAuditIamSuccessorOldEffective','finalAuditIamSuccessorSchema5','finalAuditIamSuccessorMissingOld','finalAuditIamSuccessorIncomplete','finalAuditIamSuccessorAdmissionSource','finalAuditIamSuccessorAdmissionConfig','finalAuditIamSuccessorAudit','finalAuditIamSuccessorOtherRecord','finalAuditIamSuccessorOtherImport','finalAuditIamSuccessorOriginal38')){
 $f=Get-Content -LiteralPath '${fixture.replaceAll("'", "''")}' -Raw|ConvertFrom-Json;$c=$f.continuation;$job=$f.job
 $prior=$c|ConvertTo-Json -Depth 30|ConvertFrom-Json;$prior.effectiveRecords[0].imageRef='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/lpr-service@sha256:${'f'.repeat(64)}';$prior.effectiveRecords[0].sourceRevision='${'d'.repeat(40)}';$prior.effectiveRecords[0].originBuildId='previous-origin';if($case -eq 'priorRootReview'){$prior.rootReviewed=$false}
 $priorPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-prior.json";$prior|ConvertTo-Json -Depth 30|Set-Content -LiteralPath $priorPath
 $priorPin=@{path=$priorPath;sha256=(Get-SigningContinuationHash $priorPath)}|ConvertTo-Json|ConvertFrom-Json
 $admission=@{kind='one-native-LPR-signing-root-review';rootExecutorAdmissionPending=$false;runId='lpr-run';signingAttemptId='lpr-attempt';sourceCommit='${sourceCommit}';releaseConfigDigest='${configDigest}';priorSelection=$priorPin}
 if($case -eq 'source'){$admission.sourceCommit='wrong'};if($case -eq 'config'){$admission.releaseConfigDigest='wrong'}
 $rootPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-root.json";$admission|ConvertTo-Json -Depth 30|Set-Content -LiteralPath $rootPath
 $entry=@{schema=3;key=$job.key;job=$job;admission=@{path=$rootPath;sha256=(Get-SigningContinuationHash $rootPath)};priorSelection=$priorPin};$c.importedSelectedProofs=@($entry)
 if($case.StartsWith('final')){
  $keys=@('policy-audit-service','analytics-service','api-gateway','device-identity-service');$ids=@('retained-audit','4e5bdc3a-e96d-46a4-b509-3c3de0cb7671','a630d0e2-939b-418f-a449-49142d9d6e67','09823090-ec6d-4f80-a2d3-9ef47e160928')
  $retained=@(for($i=0;$i -lt 4;$i++){$c.effectiveRecords[$i+1].key=$keys[$i];@{schema=$(if($i){2}else{1});key=$keys[$i];job=@{key=$keys[$i];id=$ids[$i];record=$c.effectiveRecords[$i+1]};custody=@{blank='';nullable=$null}}})
  $c.effectiveRecords[5].key='web';$c.effectiveRecords[6].key='reports-service';if(($case.StartsWith('finalIam') -or $case.StartsWith('finalAudit'))){$c.effectiveRecords[7].key='iam-service'};$prior.effectiveRecords=@($c.effectiveRecords|ConvertTo-Json -Depth 30|ConvertFrom-Json);$prior.effectiveRecords[0].imageRef='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/lpr-service@sha256:${'f'.repeat(64)}';$prior.effectiveRecords[0].sourceRevision='${'d'.repeat(40)}';$prior.effectiveRecords[0].originBuildId='previous-origin';$prior.importedSelectedProofs=$retained
  $prior|ConvertTo-Json -Depth 30|Set-Content -LiteralPath $priorPath;$priorPin.sha256=Get-SigningContinuationHash $priorPath;$admission|ConvertTo-Json -Depth 30|Set-Content -LiteralPath $rootPath;$entry.admission.sha256=Get-SigningContinuationHash $rootPath
  $c.importedSelectedProofs=@($retained)+@($entry);$predecessorPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-predecessor.json";$c|ConvertTo-Json -Depth 40|Set-Content -LiteralPath $predecessorPath
  $new=@(foreach($key in @('web','reports-service')){
   $j=$job|ConvertTo-Json -Depth 30|ConvertFrom-Json;$j.key=$key;$j.id="$key-signer";$j.record.key=$key;$j.record.imageRef="asia-south1-docker.pkg.dev/veyviz-staging/veyviz/$key@sha256:${'b'.repeat(64)}";$j.record.sourceRevision='${'a'.repeat(40)}';$j.record.originBuildId='joint-origin';$j|Add-Member signingConfigDigest '${configDigest}';$j.substitutions._EVIDENCE_PREFIX="release-evidence/joint-run/continuations/signed/$key"
   $p=@{kind='one-native-selected-candidate-signing-root-review';schemaVersion=1;rootExecutorAdmissionPending=$false;runId='joint-run';signingAttemptId='signed';record=$j.record;sourceCommit=$j.record.sourceRevision;releaseConfigDigest=$j.signingConfigDigest}
   if($case -eq 'finalSource' -and $key -ceq 'web'){$p.sourceCommit='wrong'};if($case -eq 'finalConfig' -and $key -ceq 'web'){$p.releaseConfigDigest='wrong'}
   $path=Join-Path '${directory.replaceAll("'", "''")}' "$case-$key-root.json";$p|ConvertTo-Json -Depth 30|Set-Content -LiteralPath $path;$c.effectiveRecords=$(foreach($r in $c.effectiveRecords){if($r.key -ceq $key){$j.record}else{$r}})
   @{schema=4;key=$key;job=$j;admission=@{path=$path;sha256=(Get-SigningContinuationHash $path)}}
  });$c.importedSelectedProofs+=@($new)
  $manifest=@{schema=1;kind='three-native-selected-candidate-root-review';rootReviewed=$true;submissionBudget=0;predecessor=@{path=$predecessorPath;sha256=(Get-SigningContinuationHash $predecessorPath)};selected=@($entry)+@($new)}
  if($case -eq 'finalRootPending'){$manifest.rootReviewed=$false};if($case -eq 'finalExtra'){$manifest.selected+=@($entry)};if($case -eq 'finalPredecessorPin'){$manifest.predecessor.sha256='${'f'.repeat(64)}'}
  $manifestPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-candidate.json";$manifest|ConvertTo-Json -Depth 40|Set-Content -LiteralPath $manifestPath;$c|Add-Member finalCandidate @{path=$manifestPath;sha256=(Get-SigningContinuationHash $manifestPath)}
  if(($case.StartsWith('finalIam') -or $case.StartsWith('finalAudit'))){
   $completedPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-completed-prior.json";$c|ConvertTo-Json -Depth 50|Set-Content -LiteralPath $completedPath;$completedPin=@{path=$completedPath;sha256=(Get-SigningContinuationHash $completedPath)}
   $selectedJobs=@(foreach($r in $c.effectiveRecords){$j=@($c.importedSelectedProofs|Where-Object key -CEQ $r.key);@{key=$r.key;job=$(if($j.Count){$j[0].job}else{@{key=$r.key;id="qualified-$($r.key)";record=$r;signingConfigDigest='${configDigest}'}})}})
   $planPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-selected38.json";@{packet=$completedPin;selectedRecords=$c.effectiveRecords;selected=$selectedJobs}|ConvertTo-Json -Depth 50|Set-Content -LiteralPath $planPath
   $proofs=@(foreach($selected in $selectedJobs){$r=$selected.job.record;$reportPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-proof-$($selected.key).json";@{schema=1;mode='Proof';authenticatedReadOnly=$true;allAdmitted=$true;results=@(@{admitted=$true;nativeProofEligible=$true;id=$selected.job.id;proof=@{imageRef=$r.imageRef;originBuildId=$r.originBuildId;signingConfigDigest=$selected.job.signingConfigDigest}})}|ConvertTo-Json -Depth 50|Set-Content -LiteralPath $reportPath;@{key=$selected.key;jobId=$selected.job.id;passed=$true;report=@{path=$reportPath;sha256=(Get-SigningContinuationHash $reportPath)}}})
   $completed=@{kind='actual-current-canonical-authenticated-admission-and-selected-proof38';completed=$true;admissionPassed=$true;selectedProofsPassed=38;failure=$null;readOnly=$true;submissionBudget=0;newCloudJobs=0;newScans=0;retries=0;remoteWrites=0;request=$completedPin;selectedPlan=@{path=$planPath;sha256=(Get-SigningContinuationHash $planPath)};selectedProofs=$proofs}
   if($case -eq 'finalIamIncomplete'){$completed.selectedProofsPassed=37};if($case -eq 'finalIamReportPin'){$proofs[0].report.sha256='${'f'.repeat(64)}'};if($case -eq 'finalIamReportJob'){$proofs[0].jobId='other-job'}
   $completionPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-complete38.json";$completed|ConvertTo-Json -Depth 50|Set-Content -LiteralPath $completionPath
   $iamJob=$job|ConvertTo-Json -Depth 40|ConvertFrom-Json;$iamJob.key='iam-service';$iamJob.id='iam-signer';$iamJob.record.key='iam-service';$iamJob.record.imageRef='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/iam-service@sha256:${'b'.repeat(64)}';$iamJob.record.sourceRevision='870cd5bf5a05a77c23a130f42edde2c62bcd5f67';$iamJob.record.originBuildId='00b0e5b9-e9fe-4388-b3f8-ee2a227b4dec';$iamJob.record.releaseConfigDigest='sha256:dfef36d77e7dd80d13dd544b0d620901db824dfeca92b9c60c18c077ad364e9e';$iamJob|Add-Member signingConfigDigest $iamJob.record.releaseConfigDigest;$iamJob.substitutions._EVIDENCE_PREFIX='release-evidence/iam-run/continuations/initial/iam-service'
   $iamAdmission=@{kind='one-native-selected-candidate-signing-root-review';schemaVersion=1;importedSelectionSchema=5;submissionBudget=1;rootExecutorAdmissionPending=$false;runId='iam-run';signingAttemptId='initial';record=$iamJob.record;sourceCommit=$iamJob.record.sourceRevision;releaseConfigDigest=$iamJob.signingConfigDigest}
   if($case -eq 'finalIamSource'){$iamAdmission.sourceCommit='wrong'};if($case -eq 'finalIamConfig'){$iamAdmission.releaseConfigDigest='wrong'}
   $iamPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-iam-admission.json";$iamAdmission|ConvertTo-Json -Depth 40|Set-Content -LiteralPath $iamPath;$iamEntry=@{schema=5;key='iam-service';job=$iamJob;admission=@{path=$iamPath;sha256=(Get-SigningContinuationHash $iamPath)}}
   $c.effectiveRecords=$(foreach($r in $c.effectiveRecords){if($r.key -ceq 'iam-service'){$iamJob.record}else{$r}});$c.importedSelectedProofs+=@($iamEntry);$c.acceptedSigningConfigDigests+=@($iamJob.signingConfigDigest)
   $four=@{schema=2;kind='four-native-selected-candidate-root-review';rootReviewed=$true;submissionBudget=0;predecessor=$completedPin;predecessorProof=@{path=$completionPath;sha256=(Get-SigningContinuationHash $completionPath)};selected=@($manifest.selected)+@($iamEntry)}
   if($case -eq 'finalIamProofPin'){$four.predecessorProof.sha256='${'f'.repeat(64)}'};if($case -eq 'finalIamExtra'){$four.selected+=@($iamEntry)}
   $fourPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-four.json";$four|ConvertTo-Json -Depth 50|Set-Content -LiteralPath $fourPath;$c.finalCandidate=@{path=$fourPath;sha256=(Get-SigningContinuationHash $fourPath)}
   if($case -eq 'finalIamCurrent37'){$c.effectiveRecords[8].metadata.a=$null};if($case -eq 'finalIamOriginal38'){$c.jobs[0].metadata.a='1'};if($case -eq 'finalIamRetained7'){$retained[0].custody.blank=$null};if($case -eq 'finalIamRetry'){$c.retryBuildIds=@('iam-signer')};if($case -eq 'finalIamBudget'){$c.submissionBudget=1};if($case -eq 'finalIamNoFour'){$c.finalCandidate=@{path=$manifestPath;sha256=(Get-SigningContinuationHash $manifestPath)}}
  }
  if($case.StartsWith('finalAudit')){
   $fourPriorPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-four-prior.json";$c|ConvertTo-Json -Depth 60|Set-Content -LiteralPath $fourPriorPath;$fourPriorPin=@{path=$fourPriorPath;sha256=(Get-SigningContinuationHash $fourPriorPath)}
   $fourJobs=@(foreach($r in $c.effectiveRecords){$j=@($c.importedSelectedProofs|Where-Object key -CEQ $r.key);@{key=$r.key;job=$(if($j.Count){$j[0].job}else{@{key=$r.key;id="qualified-four-$($r.key)";record=$r;signingConfigDigest='${configDigest}'}})}})
   $fourPlanPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-four-plan.json";@{packet=$fourPriorPin;selectedRecords=$c.effectiveRecords;selected=$fourJobs}|ConvertTo-Json -Depth 60|Set-Content -LiteralPath $fourPlanPath
   $fourProofs=@(foreach($selected in $fourJobs){$r=$selected.job.record;$path=Join-Path '${directory.replaceAll("'", "''")}' "$case-four-proof-$($selected.key).json";@{schema=1;mode='Proof';authenticatedReadOnly=$true;allAdmitted=$true;results=@(@{admitted=$true;nativeProofEligible=$true;id=$selected.job.id;proof=@{imageRef=$r.imageRef;originBuildId=$r.originBuildId;signingConfigDigest=$selected.job.signingConfigDigest}})}|ConvertTo-Json -Depth 60|Set-Content -LiteralPath $path;@{key=$selected.key;jobId=$selected.job.id;passed=$true;report=@{path=$path;sha256=(Get-SigningContinuationHash $path)}}})
   $fourCompleted=@{kind='actual-current-canonical-authenticated-admission-and-selected-proof38';completed=$true;admissionPassed=$true;selectedProofsPassed=38;failure=$null;readOnly=$true;submissionBudget=0;newCloudJobs=0;newScans=0;retries=0;remoteWrites=0;request=$fourPriorPin;selectedPlan=@{path=$fourPlanPath;sha256=(Get-SigningContinuationHash $fourPlanPath)};selectedProofs=$fourProofs}
   if($case -eq 'finalAuditIncomplete'){$fourCompleted.selectedProofsPassed=37};if($case -eq 'finalAuditReportJob'){$fourProofs[0].jobId='other-job'}
   $fourCompletePath=Join-Path '${directory.replaceAll("'", "''")}' "$case-four-complete.json";$fourCompleted|ConvertTo-Json -Depth 60|Set-Content -LiteralPath $fourCompletePath
   $auditJob=$job|ConvertTo-Json -Depth 40|ConvertFrom-Json;$auditJob.key='policy-audit-service';$auditJob.id='new-audit-signer';$auditJob.record.key=$auditJob.key;$auditJob.record.imageRef='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/policy-audit-service@sha256:cd8451928118cd3d698b192d08cc660d12c3639b8d2b380d118ee3946b5887c6';$auditJob.record.sourceRevision='53a72655beb41c7de64c52e8eaa9e12e93a9e23b';$auditJob.record.originBuildId='e49c603d-fe0b-41d4-ad35-ba417b3c496c';$auditJob.record.releaseConfigDigest='sha256:7a8572ac780ebce7a04a2277b4e870bf76ae40752f5e24cb13a1eb29d3e47bc3';$auditJob|Add-Member signingConfigDigest $auditJob.record.releaseConfigDigest;$auditJob.substitutions._EVIDENCE_PREFIX='release-evidence/audit-run/continuations/initial/policy-audit-service'
   $auditAdmission=@{kind='one-native-Audit-signing-root-review';schemaVersion=1;importedSelectionSchema=1;submissionBudget=1;rootExecutorAdmissionPending=$false;runId='audit-run';signingAttemptId='initial';record=$auditJob.record;sourceCommit=$auditJob.record.sourceRevision;releaseConfigDigest=$auditJob.signingConfigDigest}
   if($case -eq 'finalAuditSource'){$auditAdmission.sourceCommit='wrong'};if($case -eq 'finalAuditConfig'){$auditAdmission.releaseConfigDigest='wrong'};if($case -eq 'finalAuditOrigin'){$auditJob.record.originBuildId='wrong'};if($case -eq 'finalAuditDigest'){$auditJob.record.imageRef='wrong'}
   $auditPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-audit-root.json";$auditAdmission|ConvertTo-Json -Depth 40|Set-Content -LiteralPath $auditPath;$auditEntry=@{schema=1;key=$auditJob.key;job=$auditJob;admission=@{path=$auditPath;sha256=(Get-SigningContinuationHash $auditPath)}}
   $c.effectiveRecords=@(foreach($r in $c.effectiveRecords){if($r.key -ceq 'policy-audit-service'){$auditJob.record}else{$r}});$c.importedSelectedProofs=@(foreach($entry in $c.importedSelectedProofs){if($entry.key -ceq 'policy-audit-service'){$auditEntry}else{$entry}});$c.acceptedSigningConfigDigests+=@($auditJob.signingConfigDigest)
   $five=@{schema=3;kind='five-native-selected-candidate-root-review';rootReviewed=$true;submissionBudget=0;predecessor=$fourPriorPin;predecessorProof=@{path=$fourCompletePath;sha256=(Get-SigningContinuationHash $fourCompletePath)};selected=@($four.selected)+@($auditEntry)}
   if($case -eq 'finalAuditProofPin'){$five.predecessorProof.sha256='${'f'.repeat(64)}'};if($case -eq 'finalAuditExtra'){$five.selected+=@($auditEntry)}
   $fivePath=Join-Path '${directory.replaceAll("'", "''")}' "$case-five.json";$five|ConvertTo-Json -Depth 60|Set-Content -LiteralPath $fivePath;$c.finalCandidate=@{path=$fivePath;sha256=(Get-SigningContinuationHash $fivePath)}
   if($case -eq 'finalAuditCurrent37'){$c.effectiveRecords[8].metadata.a=$null};if($case -eq 'finalAuditOriginal38'){$c.jobs[0].metadata.a='1'};if($case -eq 'finalAuditRetained7'){$c.importedSelectedProofs[7].job.id='changed-iam'};if($case -eq 'finalAuditDuplicate'){$c.importedSelectedProofs+=@($auditEntry)};if($case -eq 'finalAuditRetry'){$c.retryBuildIds=@('new-audit-signer')};if($case -eq 'finalAuditBudget'){$c.submissionBudget=1};if($case -eq 'finalAuditNoFive'){$c.finalCandidate=@{path=$fourPath;sha256=(Get-SigningContinuationHash $fourPath)}}
  }
  if($case.StartsWith('finalAuditIamSuccessor')){
   # Component-only tuple; actual source/config/origin/digest must come from reviewed native build/signing.
   $fivePriorPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-five-prior.json";$c|ConvertTo-Json -Depth 80|Set-Content -LiteralPath $fivePriorPath;$fivePriorPin=@{path=$fivePriorPath;sha256=(Get-SigningContinuationHash $fivePriorPath)}
   $fiveJobs=@(foreach($r in $c.effectiveRecords){$j=@($c.importedSelectedProofs|Where-Object key -CEQ $r.key);@{key=$r.key;job=$(if($j.Count){$j[0].job}else{@{key=$r.key;id="qualified-five-$($r.key)";record=$r;signingConfigDigest='${configDigest}'}})}})
   $fivePlanPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-five-plan.json";@{packet=$fivePriorPin;selectedRecords=$c.effectiveRecords;selected=$fiveJobs}|ConvertTo-Json -Depth 80|Set-Content -LiteralPath $fivePlanPath
   $fiveProofs=@(foreach($selected in $fiveJobs){$r=$selected.job.record;$path=Join-Path '${directory.replaceAll("'", "''")}' "$case-five-proof-$($selected.key).json";@{schema=1;mode='Proof';authenticatedReadOnly=$true;allAdmitted=$true;results=@(@{admitted=$true;nativeProofEligible=$true;id=$selected.job.id;proof=@{imageRef=$r.imageRef;originBuildId=$r.originBuildId;signingConfigDigest=$selected.job.signingConfigDigest}})}|ConvertTo-Json -Depth 80|Set-Content -LiteralPath $path;@{key=$selected.key;jobId=$selected.job.id;passed=$true;report=@{path=$path;sha256=(Get-SigningContinuationHash $path)}}})
   $fiveCompleted=@{kind='actual-current-canonical-authenticated-admission-and-selected-proof38';completed=$true;admissionPassed=$true;selectedProofsPassed=38;failure=$null;readOnly=$true;submissionBudget=0;newCloudJobs=0;newScans=0;retries=0;remoteWrites=0;request=$fivePriorPin;selectedPlan=@{path=$fivePlanPath;sha256=(Get-SigningContinuationHash $fivePlanPath)};selectedProofs=$fiveProofs}
   if($case -eq 'finalAuditIamSuccessorIncomplete'){$fiveCompleted.selectedProofsPassed=37}
   $fiveCompletePath=Join-Path '${directory.replaceAll("'", "''")}' "$case-five-complete.json";$fiveCompleted|ConvertTo-Json -Depth 80|Set-Content -LiteralPath $fiveCompletePath
   $oldIam=$iamEntry;$nextIamJob=$iamJob|ConvertTo-Json -Depth 80|ConvertFrom-Json;$nextIamJob.id='next-iam-signer';$nextIamJob.record.sourceRevision='${'6'.repeat(40)}';$nextIamJob.record.releaseConfigDigest='sha256:${'6'.repeat(64)}';$nextIamJob.signingConfigDigest=$nextIamJob.record.releaseConfigDigest;$nextIamJob.record.originBuildId='00000000-0000-4000-8000-000000000006';$nextIamJob.record.imageRef='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/iam-service@sha256:${'6'.repeat(64)}';$nextIamJob.substitutions._EVIDENCE_PREFIX='release-evidence/iam-successor-run/continuations/initial/iam-service'
   $nextIamAdmission=@{kind='one-native-selected-candidate-signing-root-review';schemaVersion=1;importedSelectionSchema=6;submissionBudget=1;rootExecutorAdmissionPending=$false;runId='iam-successor-run';signingAttemptId='initial';record=$nextIamJob.record;sourceCommit=$nextIamJob.record.sourceRevision;releaseConfigDigest=$nextIamJob.signingConfigDigest}
   if($case -eq 'finalAuditIamSuccessorAdmissionSource'){$nextIamAdmission.sourceCommit='${'7'.repeat(40)}'};if($case -eq 'finalAuditIamSuccessorAdmissionConfig'){$nextIamAdmission.releaseConfigDigest='sha256:${'7'.repeat(64)}'}
   $nextIamPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-next-iam-root.json";$nextIamAdmission|ConvertTo-Json -Depth 80|Set-Content -LiteralPath $nextIamPath;$nextIamEntry=@{schema=6;key='iam-service';job=$nextIamJob;admission=@{path=$nextIamPath;sha256=(Get-SigningContinuationHash $nextIamPath)}}
   $c.effectiveRecords=@(foreach($r in $c.effectiveRecords){if($r.key -ceq 'iam-service'){$nextIamJob.record}else{$r}});$c.importedSelectedProofs=@(foreach($e in $c.importedSelectedProofs){if($e.key -ceq 'iam-service'){$nextIamEntry}else{$e}});$c.acceptedSigningConfigDigests+=@($nextIamJob.signingConfigDigest)
   $next=@{schema=4;kind='five-native-IAM-successor-root-review';rootReviewed=$true;submissionBudget=0;predecessor=$fivePriorPin;predecessorProof=@{path=$fiveCompletePath;sha256=(Get-SigningContinuationHash $fiveCompletePath)};iamSuccessor=@{sourceCommit=$nextIamJob.record.sourceRevision;releaseConfigDigest=$nextIamJob.signingConfigDigest;originBuildId=$nextIamJob.record.originBuildId;imageRef=$nextIamJob.record.imageRef};selected=@(foreach($e in $five.selected){if($e.key -ceq 'iam-service'){$nextIamEntry}else{$e}})}
   if($case -eq 'finalAuditIamSuccessorSource'){$next.iamSuccessor.sourceCommit='${'7'.repeat(40)}'};if($case -eq 'finalAuditIamSuccessorConfig'){$next.iamSuccessor.releaseConfigDigest='sha256:${'7'.repeat(64)}'};if($case -eq 'finalAuditIamSuccessorOrigin'){$next.iamSuccessor.originBuildId='00000000-0000-4000-8000-000000000007'};if($case -eq 'finalAuditIamSuccessorDigest'){$next.iamSuccessor.imageRef='asia-south1-docker.pkg.dev/veyviz-staging/veyviz/iam-service@sha256:${'7'.repeat(64)}'};if($case -eq 'finalAuditIamSuccessorExtraAuthority'){$next.iamSuccessor.extra=$true}
   if($case -eq 'finalAuditIamSuccessorDuplicate'){$c.importedSelectedProofs+=@($nextIamEntry)};if($case -eq 'finalAuditIamSuccessorOldSelected'){$next.selected=@(foreach($e in $next.selected){if($e.key -ceq 'iam-service'){$oldIam}else{$e}})};if($case -eq 'finalAuditIamSuccessorOldEffective'){$c.effectiveRecords=@(foreach($r in $c.effectiveRecords){if($r.key -ceq 'iam-service'){$oldIam.job.record}else{$r}})};if($case -eq 'finalAuditIamSuccessorSchema5'){$nextIamEntry.schema=5}
   if($case -eq 'finalAuditIamSuccessorMissingOld'){$p=Get-Content -LiteralPath $fivePriorPath -Raw|ConvertFrom-Json;$p.importedSelectedProofs=@($p.importedSelectedProofs|Where-Object key -CNE 'iam-service');$missingPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-missing-old.json";$p|ConvertTo-Json -Depth 80|Set-Content -LiteralPath $missingPath;$next.predecessor=@{path=$missingPath;sha256=(Get-SigningContinuationHash $missingPath)}}
   if($case -eq 'finalAuditIamSuccessorAudit'){@($c.effectiveRecords|Where-Object key -CEQ 'policy-audit-service')[0]|Add-Member extra $true};if($case -eq 'finalAuditIamSuccessorOtherRecord'){$c.effectiveRecords[8].metadata.a=$null};if($case -eq 'finalAuditIamSuccessorOtherImport'){$c.importedSelectedProofs[0]=$c.importedSelectedProofs[0]|ConvertTo-Json -Depth 80|ConvertFrom-Json;$c.importedSelectedProofs[0]|Add-Member extra $null};if($case -eq 'finalAuditIamSuccessorOriginal38'){$c.jobs=@($c.jobs|Select-Object -Skip 1)}
   $nextPath=Join-Path '${directory.replaceAll("'", "''")}' "$case-iam-successor.json";$next|ConvertTo-Json -Depth 80|Set-Content -LiteralPath $nextPath;$c.finalCandidate=@{path=$nextPath;sha256=(Get-SigningContinuationHash $nextPath)}
  }
  if($case -eq 'finalNoManifest'){$c.PSObject.Properties.Remove('finalCandidate')};if($case -eq 'finalDuplicate'){$c.importedSelectedProofs+=@($new[0])};if($case -eq 'finalOriginal38'){$c.jobs[0].metadata.a=0};if($case -eq 'finalCurrent35'){$c.effectiveRecords[7].metadata.a='changed'};if($case -eq 'finalLprReplaced'){$entry.job.id='replaced-lpr'};if($case -eq 'finalRetainedImport'){$retained[0].custody.blank=$null};if($case -eq 'finalRetry'){$c.retryBuildIds=@('web-signer')};if($case -eq 'finalBudget'){$c.submissionBudget=1}
  $c=$c|ConvertTo-Json -Depth 50|ConvertFrom-Json;$job=@($c.importedSelectedProofs|Where-Object key -CEQ $(if($case.StartsWith('finalAuditIamSuccessor')){'iam-service'}elseif($case.StartsWith('finalAudit')){'policy-audit-service'}elseif($case.StartsWith('finalIam')){'iam-service'}else{'web'}))[0].job
 }
 if($case -eq 'semanticReorder'){$c.jobs[0].metadata=[pscustomobject]@{b=2;a=1}}
 if($case -eq 'current37Value'){$c.effectiveRecords[1].metadata.a='changed'};if($case -eq 'current37Type'){$c.effectiveRecords[1].metadata.a=0};if($case -eq 'current37NullAbsence'){$c.effectiveRecords[1].metadata.PSObject.Properties.Remove('b')};if($case -eq 'current37ArrayOrder'){$c.effectiveRecords[1].ordered=@('second','first')}
 if($case -eq 'originalJobs'){$c.jobs[0].metadata.a=0};if($case -eq 'originalAppend'){$c.jobs+=@($job)};if($case -eq 'originalManifest'){$c.original.manifest.path='changed'};if($case -eq 'priorPin'){$entry.priorSelection.sha256='${'f'.repeat(64)}'}
 if($case -eq 'origin'){$job.record.originBuildId='wrong'};if($case -eq 'prefix'){$job.substitutions._EVIDENCE_PREFIX='release-evidence/original-run/lpr-service'};if($case -eq 'record'){$job.record.releaseConfigDigest='wrong'}
 if($case -eq 'duplicate'){$c.importedSelectedProofs+=@($entry)};if($case -eq 'unknownSchema'){$entry.schema=4};if($case -eq 'retry'){$c.retryBuildIds=@($job.id)};if($case -eq 'budget'){$c.submissionBudget=1};if($case -eq 'eligible'){$c.newEligibleKeys=@($job.key)}
 $failure=$null;try{$null=Get-SigningContinuationImportedSelection $c $job}catch{$failure=$_.Exception.Message};$rows+=@{case=$case;failure=$failure}
};$rows|ConvertTo-Json -Depth 4 -Compress`,
    );
    const result = spawnSync('pwsh', ['-NoProfile', '-File', script], {
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(result.status, 0, result.stderr);
    for (const row of JSON.parse(result.stdout)) {
      if (
        [
          'valid',
          'semanticReorder',
          'finalValid',
          'finalIamValid',
          'finalAuditValid',
          'finalAuditIamSuccessorValid',
        ].includes(row.case)
      )
        assert.equal(row.failure, null, row.case);
      else assert(row.failure, row.case);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('actual build substitution follows the admitted Keycloak Dockerfile and rejects ambiguous bases', () => {
  const start = source.indexOf(
    "      if (-not $imageBuildSet -or @($imageBuildSet.build) -contains 'keycloak') {",
  );
  const end = source.indexOf('      if ($imageBuildSet) {', start);
  assert.ok(start >= 0 && end > start);
  const chunk = source.slice(start, end);
  const base = `quay.io/keycloak/keycloak@sha256:${'d'.repeat(64)}`;
  for (const [plan, content, readExit, allowed, shouldRead] of [
    [{ build: ['keycloak'] }, `ARG KEYCLOAK_BASE_IMAGE=${base}`, 0, true, true],
    [null, `ARG KEYCLOAK_BASE_IMAGE=${base}`, 0, true, true],
    [{ build: ['iam-service'] }, '', 1, true, false],
    [{ build: ['keycloak'] }, '', 0, false, true],
    [
      { build: ['keycloak'] },
      `ARG KEYCLOAK_BASE_IMAGE=${base}\nARG KEYCLOAK_BASE_IMAGE=${base}`,
      0,
      false,
      true,
    ],
    [
      { build: ['keycloak'] },
      'ARG KEYCLOAK_BASE_IMAGE=quay.io/keycloak/keycloak:latest',
      0,
      false,
      true,
    ],
    [{ build: ['keycloak'] }, `ARG KEYCLOAK_BASE_IMAGE=${base}`, 1, false, true],
  ]) {
    const script = `
$ErrorActionPreference='Stop'; $imageBuildSet='${JSON.stringify(plan)}' | ConvertFrom-Json
$repoRoot='repo'; $sourceRevision='${'a'.repeat(40)}'; $firstPartySubstitutions='_REGISTRY=test'; $script:gitArgs=@()
$fixtureSource=@'
${content}
'@
function git { $script:gitArgs=$args; $global:LASTEXITCODE=${readExit}; return $fixtureSource }
$failure=$null; try { ${chunk} } catch { $failure=$_.Exception.Message }
@{failure=$failure;substitutions=$firstPartySubstitutions;gitArgs=$script:gitArgs} | ConvertTo-Json -Compress
`;
    const result = spawnSync('powershell', ['-NoProfile', '-Command', script], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
    assert.equal(parsed.failure === null, allowed, JSON.stringify({ plan, readExit, parsed }));
    assert.equal(parsed.gitArgs.length > 0, shouldRead);
    if (shouldRead)
      assert.equal(parsed.gitArgs.at(-1), `${'a'.repeat(40)}:docker/keycloak/Dockerfile`);
    assert.equal(
      parsed.substitutions.includes(`_KEYCLOAK_BASE_IMAGE=${base}`),
      allowed && shouldRead,
    );
  }
});

test('imported signing source defaults preserve strict native provenance checks', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'signing-imported-strict-source-'));
  try {
    const fixture = path.join(directory, 'fixture.json'),
      script = path.join(directory, 'check.ps1');
    const manifest = path.join(directory, 'manifest.json'),
      admissionPath = path.join(directory, 'admission.json');
    const runSource = 'd'.repeat(40),
      importedSource = 'a'.repeat(40);
    const record = {
      key: 'policy-audit-service',
      imageRef: 'registry/audit@sha256:' + 'a'.repeat(64),
      originBuildId: 'actual-origin',
      classification: 'first-party',
      mirroredSource: 'NONE',
      sourceRevision: importedSource,
    };
    const job = {
      id: 'actual-job',
      key: record.key,
      record,
      signingConfigDigest: 'sha256:config',
      substitutions: {
        _IMAGE_REF: record.imageRef,
        _KMS_KEY_REF: 'kms',
        _SOURCE_URI: 'source',
        _SOURCE_REVISION: importedSource,
        _ORIGIN_BUILD_ID: record.originBuildId,
        _IMAGE_CLASSIFICATION: record.classification,
        _MIRRORED_SOURCE: 'NONE',
        _RELEASE_SERVICE_ACCOUNT: 'account',
        _RELEASE_CONFIG_DIGEST: 'sha256:config',
        _EVIDENCE_BUCKET: 'bucket',
        _EVIDENCE_PREFIX:
          'release-evidence/imported-audit/continuations/initial-sign/policy-audit-service',
      },
    };
    writeFileSync(manifest, JSON.stringify({ records: [record] }));
    writeFileSync(
      fixture,
      JSON.stringify({
        job,
        admission: {
          runId: 'imported-audit',
          sourceCommit: importedSource,
          rootExecutorAdmissionPending: false,
          signingAttemptId: 'initial-sign',
        },
        continuation: {
          runId: 'current-d16',
          originalSourceCommit: runSource,
          original: { manifest: { path: manifest } },
          effectiveRecords: [record],
          jobs: [],
          submissionBudget: 0,
          newEligibleKeys: [],
          retryBuildIds: [],
          acceptedSigningConfigDigests: ['sha256:config'],
          kmsKey: 'kms',
          sourceUri: 'source',
          serviceAccount: 'account',
          evidenceBucket: 'bucket',
        },
      }),
    );
    writeFileSync(
      script,
      `$ErrorActionPreference='Stop';Set-StrictMode -Version 2.0
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${path.resolve(scriptPath).replaceAll("'", "''")}',[ref]$tokens,[ref]$errors);if(@($errors).Count){throw 'parse failed'}
foreach($name in @('Get-SigningContinuationHash','ConvertTo-SigningContinuationCanonicalJson','Get-SigningContinuationFinalCandidate','Get-SigningContinuationImportedSelection','Assert-SigningContinuationJob')){$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $name);Set-Item -LiteralPath ('Function:'+$name) -Value $fn[0].Body.GetScriptBlock()}
. '${path.resolve('tools/deploy/operator-assertion-rotation.ps1').replaceAll("'", "''")}'
function Get-SigningContinuationRetiredSubmission{return $null}
$RunId='current-d16';$rows=@()
foreach($case in @('missingOptional','nullOptional','emptyOptional','importedDefault','changedSource','unknownSource','wrongPrefix')){
 $f=Get-Content -LiteralPath '${fixture.replaceAll("'", "''")}' -Raw|ConvertFrom-Json;$c=$f.continuation;$j=$f.job;$a=$f.admission
 if($case -eq 'nullOptional'){$a|Add-Member originalSourceCommit $null};if($case -eq 'emptyOptional'){$a|Add-Member originalSourceCommit ''}
 if($case -eq 'importedDefault'){$a|Add-Member originalSourceCommit '${importedSource}';$j.record.sourceRevision=''}
 if($case -eq 'changedSource'){$j.substitutions._SOURCE_REVISION='${'b'.repeat(40)}'}
 if($case -eq 'unknownSource'){$j.record.PSObject.Properties.Remove('sourceRevision')}
 if($case -eq 'wrongPrefix'){$j.substitutions._EVIDENCE_PREFIX='release-evidence/current-d16/policy-audit-service'}
 $c.effectiveRecords=@($j.record);$a|ConvertTo-Json -Depth 20|Set-Content -LiteralPath '${admissionPath.replaceAll("'", "''")}'
 $c|Add-Member importedSelectedProofs @([pscustomobject]@{schema=1;key=$j.key;job=$j;admission=@{path='${admissionPath.replaceAll("'", "''")}';sha256=(Get-SigningContinuationHash '${admissionPath.replaceAll("'", "''")}')}})
 $failure=$null;try{Assert-SigningContinuationJob $c $j}catch{$failure=$_.Exception.Message}
 $rows+=@{case=$case;failure=$failure}
};$rows|ConvertTo-Json -Depth 4 -Compress`,
    );
    const result = spawnSync('pwsh', ['-NoProfile', '-File', script], {
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(result.status, 0, result.stderr);
    const rows = JSON.parse(result.stdout);
    for (const row of rows) {
      if (
        ['missingOptional', 'nullOptional', 'emptyOptional', 'importedDefault'].includes(row.case)
      )
        assert.equal(row.failure, null, row.case);
      else if (row.case === 'wrongPrefix') assert.match(row.failure, /genuine reviewed native run/);
      else assert.match(row.failure, /substitution mismatch: _SOURCE_REVISION/, row.case);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('authenticated object byte reuse verifies retained native custody in both layers', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'signing-authenticated-byte-reuse-'));
  try {
    const script = path.join(directory, 'check.ps1');
    const controller = path.resolve(scriptPath).replaceAll("'", "''");
    const wrapper = path
      .resolve('tools/deploy/signing-validator-authenticated-byte-reuse-20261007.ps1')
      .replaceAll("'", "''");
    const capture =
      'E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/full38-admission-after-history-fix-20261007-iam-four-authenticated-proof38-01/alerts-service';
    writeFileSync(
      script,
      `$ErrorActionPreference='Stop';Set-StrictMode -Version 2.0
$rows=@();$temp='${directory.replaceAll("'", "''")}'
foreach($layer in @('controller','wrapper')){
 $tokens=$null;$errors=$null;$source=if($layer -ceq 'controller'){'${controller}'}else{'${wrapper}'}
 $ast=[Management.Automation.Language.Parser]::ParseFile($source,[ref]$tokens,[ref]$errors);if(@($errors).Count){throw 'parse failed'}
 $helper=if($layer -ceq 'controller'){'Get-SigningContinuationObjectByteReuse'}else{'Get-ValidatorObjectByteReuse'}
 $hash=if($layer -ceq 'controller'){'Get-SigningContinuationHash'}else{'Get-ValidatorHash'}
 foreach($name in @($hash,'ConvertTo-SigningContinuationCanonicalJson',$helper)){
  $fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -CEQ $name)
  if($fn.Count -ne 1){throw 'function missing'};. ([scriptblock]::Create($fn[0].Extent.Text))
 }
 foreach($case in @('retainedNative','missingCache','wrongUri','generation','freshMd5','policy','expiry','changedJob','tamperedBytes','changedPin','duplicate')){
  $request=Get-Content -LiteralPath '${capture}/alerts-service.proof.request.json' -Raw|ConvertFrom-Json
  $report=Get-Content -LiteralPath '${capture}/report.json' -Raw|ConvertFrom-Json
  $j=$request.job;$c=$request.continuation;$o=$request.objects[0]
  $uri=$o.uri;$metadata=Get-Content -LiteralPath $o.metadataPath -Raw|ConvertFrom-Json
  $rp=Join-Path $temp "$layer-$case-request.json";$pp=Join-Path $temp "$layer-$case-report.json"
  if($case -ceq 'tamperedBytes'){
   $copy=Join-Path $temp "$layer-tampered.bin";[IO.File]::Copy($o.contentPath,$copy,$false);[IO.File]::AppendAllText($copy,'tamper');$o.contentPath=$copy
  }
  if($case -ceq 'expiry'){$report.results[0].proof.security.expiresAt='2000-01-01T00:00:00Z'}
  $request|ConvertTo-Json -Depth 100|Set-Content -LiteralPath $rp;$report|ConvertTo-Json -Depth 100|Set-Content -LiteralPath $pp
  $entry=[pscustomobject]@{key=$j.key;id=$j.id;request=@{path=$rp;sha256=(& $hash $rp)};report=@{path=$pp;sha256=(& $hash $pp)}}
  if($case -cne 'missingCache'){$c|Add-Member authenticatedObjectByteReuse @($entry)}
  if($case -ceq 'wrongUri'){$uri+='-wrong'}
  if($case -ceq 'generation'){$metadata.generation=([long]$metadata.generation+1).ToString()}
  if($case -ceq 'freshMd5'){$metadata.md5_hash='different-live-md5'}
  if($case -ceq 'policy'){$c.currentSecurityPolicy.sha256='${'e'.repeat(64)}'}
  if($case -ceq 'changedJob'){$j.record.sourceRevision='${'e'.repeat(40)}'}
  if($case -ceq 'changedPin'){$entry.request.sha256='${'e'.repeat(64)}'}
  if($case -ceq 'duplicate'){$c.authenticatedObjectByteReuse=@($entry,$entry)}
  $failure=$null;$reuse=$null;try{$reuse=& $helper $c $j $uri $metadata}catch{$failure=$_.Exception.Message}
  $rows+=@{layer=$layer;case=$case;reused=($null -ne $reuse);failure=$failure}
 }
 $bodyName=if($layer -ceq 'controller'){'Invoke-SigningContinuationReadback'}else{'Get-ValidatorNativeProof'}
 $fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -CEQ $bodyName)[0]
 $start=if($layer -ceq 'controller'){'if ($reuse)'}else{'if ($script:Mode -ceq'}
 $branch=@($fn.FindAll({param($n)$n -is [Management.Automation.Language.IfStatementAst]},$true)|Where-Object{$_.Extent.Text.StartsWith($start) -and $_.Extent.Text.Contains('[IO.File]::Copy(')})
 if($branch.Count -ne 1){throw 'copy/download branch missing'}
 function Invoke-NativeCommand {throw 'download-required'}
 function Reject-Download {throw 'download-required'}
 $script:gcloudCommand='Reject-Download';$script:Mode='Proof'
 foreach($case in @('copyHit','generationDownload','callerCustody','callerBytes')){
  if($layer -ceq 'controller' -and $case -cin @('callerCustody','callerBytes')){continue}
  $request=Get-Content -LiteralPath '${capture}/alerts-service.proof.request.json' -Raw|ConvertFrom-Json
  $c=$request.continuation;$j=$request.job;$o=$request.objects[0];$uri=$o.uri
  $metadata=Get-Content -LiteralPath $o.metadataPath -Raw|ConvertFrom-Json;$m=$metadata
  $entry=[pscustomobject]@{key=$j.key;id=$j.id;request=@{path='${capture}/alerts-service.proof.request.json';sha256=(& $hash '${capture}/alerts-service.proof.request.json')};report=@{path='${capture}/report.json';sha256=(& $hash '${capture}/report.json')}}
  $c|Add-Member authenticatedObjectByteReuse @($entry)
  if($case -ceq 'generationDownload'){$metadata.generation=([long]$metadata.generation+1).ToString()}
  $reuse=& $helper $c $j $uri $metadata
  $o|Add-Member reuseCustody ($entry|ConvertTo-Json -Depth 20|ConvertFrom-Json)
  if($case -ceq 'callerCustody'){$o.reuseCustody.report.sha256='${'e'.repeat(64)}'}
  if($case -ceq 'callerBytes'){$copy=Join-Path $temp 'changed-caller.bin';[IO.File]::Copy($o.contentPath,$copy,$false);[IO.File]::AppendAllText($copy,'tamper');$o.contentPath=$copy}
  $script:Objects=@($o);$caller=@($o);$contentPath=Join-Path $temp "$layer-$case-copy.bin"
  $failure=$null;try{. ([scriptblock]::Create($branch[0].Extent.Text))}catch{$failure=$_.Exception.Message}
  $copied=Test-Path -LiteralPath $contentPath
  if($copied -and (& $hash $contentPath) -cne $request.objects[0].sha256){throw 'copied SHA mismatch'}
  $rows+=@{layer=$layer;case=$case;reused=$copied;failure=$failure}
 }
}
@{engine=$PSVersionTable.PSVersion.ToString();culture=[Globalization.CultureInfo]::CurrentCulture.Name;rows=$rows;cloudCalls=0;newJobs=0;newScans=0}|ConvertTo-Json -Depth 5 -Compress`,
    );
    const native =
      'C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe';
    const result = spawnSync(native, ['-NoProfile', '-File', script], {
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.engine, '7.6.5');
    assert.equal(report.culture, 'en-IN');
    assert.equal(report.rows.length, 28);
    assert.equal(report.cloudCalls, 0);
    assert.equal(report.newJobs, 0);
    for (const row of report.rows) {
      if (['retainedNative', 'copyHit'].includes(row.case)) {
        assert.equal(row.reused, true, JSON.stringify(row));
        assert.equal(row.failure, null);
      } else if (
        ['missingCache', 'wrongUri', 'generation', 'freshMd5', 'policy', 'expiry'].includes(
          row.case,
        )
      ) {
        assert.equal(row.reused, false);
        assert.equal(row.failure, null, JSON.stringify(row));
      } else if (row.case === 'generationDownload') {
        assert.equal(row.reused, false);
        assert.match(row.failure, /download-required/);
      } else {
        assert.equal(row.reused, false);
        assert.match(row.failure, /custody|receipt\/job|content changed/i, JSON.stringify(row));
      }
    }
    const source = readFileSync(scriptPath, 'utf8'),
      validator = readFileSync(wrapper, 'utf8');
    assert.match(
      source,
      /storage', 'objects', 'describe'[\s\S]*Get-SigningContinuationObjectByteReuse[\s\S]*storage', 'cp'/,
    );
    assert.match(
      validator,
      /Invoke-ValidatorRead @\('storage','objects','describe'[\s\S]*Get-ValidatorObjectByteReuse[\s\S]*storage cp/,
    );
    assert.match(validator, /return Invoke-ValidatorCore \(\[ordered\]@\{mode='Proof'/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('cached authenticated bytes cannot bypass fresh native identity KMS policy or expiry', async () => {
  const { evaluate } = await import('./signing-validator-native-20261006.cjs');
  const directory = mkdtempSync(path.join(tmpdir(), 'signing-byte-reuse-fresh-proof-'));
  const capture =
    'E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/full38-admission-after-history-fix-20261007-iam-four-authenticated-proof38-01/alerts-service';
  const request = JSON.parse(
    readFileSync(path.join(capture, 'alerts-service.proof.request.json'), 'utf8'),
  );
  const native = JSON.parse(readFileSync(request.buildPath, 'utf8'));
  const { createHash } = await import('node:crypto');
  const pin = (p) => ({
    path: p,
    sha256: createHash('sha256').update(readFileSync(p)).digest('hex'),
  });
  request.continuation.authenticatedObjectByteReuse = [
    {
      key: request.job.key,
      id: request.job.id,
      request: pin(path.join(capture, 'alerts-service.proof.request.json')),
      report: pin(path.join(capture, 'report.json')),
    },
  ];
  const now = Date.now;
  // Unit-fixture clock only: original scans/receipts and the five-day gate stay unchanged.
  const fixtureTime = Date.parse('2026-10-07T13:00:00Z');
  const databaseWindows = [
    ...request.objects,
    ...request.continuation.importedSelectedProofs.flatMap((selection) => selection.objects),
  ]
    .filter((object) => object.uri.endsWith('/image-vulnerabilities.json'))
    .map((object) => {
      const scan = JSON.parse(readFileSync(object.contentPath, 'utf8'));
      const built = Date.parse(scan.descriptor.db.status.built);
      const scanned = Date.parse(scan.descriptor.timestamp);
      const maximumAge = scan.descriptor.configuration.db['max-allowed-built-age'];
      assert.equal(maximumAge, 432000000000000, 'unchanged native five-day scanner window');
      assert(
        Number.isFinite(built) &&
          Number.isFinite(scanned) &&
          built <= scanned &&
          scanned <= fixtureTime,
      );
      assert(
        fixtureTime - built <= maximumAge / 1e6,
        'positive unit clock lies inside every original native window',
      );
      return { expiresAt: built + maximumAge / 1e6 };
    });
  assert.equal(databaseWindows.length, 9, 'same current proof and eight original imported scans');
  const retainedCompatibilityPath = request.continuation.legacySigningCompatibility.path;
  const retainedCompatibilityBytes = readFileSync(retainedCompatibilityPath);
  try {
    Date.now = () => fixtureTime;
    assert.throws(
      () => evaluate(request),
      /reviewed_legacy_signing_compatibility_binding_required/,
      'retained compatibility custody does not authorize this validator',
    );
    // Temporary unit fixture only: retained receipts/seals remain unchanged and invalid.
    const compatibilityPath = path.join(directory, 'synthetic-current-compatibility.json');
    writeFileSync(
      compatibilityPath,
      JSON.stringify({
        ...JSON.parse(retainedCompatibilityBytes),
        fixtureOnly: true,
        currentValidatorSHA256: pin(
          path.resolve('tools/deploy/signing-validator-native-20261006.cjs'),
        ).sha256,
      }),
    );
    request.continuation.legacySigningCompatibility = pin(compatibilityPath);
    assert.equal(
      evaluate(request).valid,
      true,
      'synthetic current compatibility fixture with unchanged native objects',
    );
    for (const kind of ['identity', 'kms', 'policy']) {
      const r = structuredClone(request),
        build = structuredClone(native);
      if (kind === 'identity') build.serviceAccount = 'unapproved-service-account';
      if (kind === 'kms')
        build.steps.find((s) => s.id === 'cosign-verify').args.push('--key=unapproved-kms');
      if (kind === 'policy') r.continuation.currentSecurityPolicy.sha256 = 'e'.repeat(64);
      const buildPath = path.join(directory, kind + '-build.json');
      writeFileSync(buildPath, JSON.stringify(build));
      r.buildPath = buildPath;
      assert.throws(
        () => evaluate(r),
        /native_cloud_id_identity_mismatch|resolved_native_step_mismatch|immutable_pin_mismatch/,
        kind,
      );
    }
    Date.now = () => Math.min(...databaseWindows.map((window) => window.expiresAt)) + 1;
    assert.throws(
      () => evaluate(request),
      /canonical_database_age_expired/,
      'unchanged imported bytes expire one millisecond beyond the original five-day window',
    );
    Date.now = () => Date.parse('2030-01-01T00:00:00Z');
    assert.throws(
      () => evaluate(request),
      /expired|database_age/,
      'valid unchanged bytes still expire',
    );
  } finally {
    Date.now = now;
    assert.deepEqual(readFileSync(retainedCompatibilityPath), retainedCompatibilityBytes);
    rmSync(directory, { recursive: true, force: true });
  }
});

test('reviewed observer guard binds native live process and refuses lost custody before Helm', async () => {
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { verifyObserver, nativeProcess } = await import(
    './assert-native-iam-creation-observer.mjs'
  );
  const directory = mkdtempSync(path.join(tmpdir(), 'signing-observer-guard-'));
  const hash = (p) => crypto.createHash('sha256').update(readFileSync(p)).digest('hex');
  const pin = (p) => ({ path: p, sha256: hash(p) });
  const helper = path.join(directory, 'observer.cjs'),
    planPath = path.join(directory, 'plan.json');
  const journal = path.join(directory, 'journal.jsonl'),
    descriptorPath = path.join(directory, 'start.json');
  writeFileSync(
    helper,
    `const fs=require('fs');const p=JSON.parse(fs.readFileSync(process.argv[3]));fs.writeFileSync(p.output,JSON.stringify({event:'collector_ready',startedAt:new Date().toISOString(),planSHA256:process.argv[5],pid:process.pid,remoteWrites:0})+'\\n');console.log('ready');setInterval(()=>{},1000);`,
  );
  const plan = {
    rootReviewed: true,
    remoteWrites: 0,
    namespace: 'veyviz-staging',
    jobName: 'tenant-client-reconcile',
    tenantId: 'gated-community',
    collector: helper,
    collectorSHA256: hash(helper),
    output: journal,
    stopPath: path.join(directory, 'stop'),
    waitForHookSeconds: 3600,
    maxSeconds: 1800,
  };
  writeFileSync(planPath, JSON.stringify(plan));
  const child = spawn(process.execPath, [helper, '--plan', planPath, '--sha256', hash(planPath)], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stopped = false;
  try {
    await once(child.stdout, 'data');
    const actual = nativeProcess(child.pid);
    assert.equal(actual.pid, child.pid, 'actual Win32 PID');
    const prefix = readFileSync(journal);
    const descriptor = {
      schema: 1,
      kind: 'native-iam-creation-observer-start',
      rootReviewed: true,
      pid: child.pid,
      birth: actual.birth,
      executable: pin(actual.executablePath),
      argv: actual.argv,
      helper: pin(helper),
      plan: pin(planPath),
      journal,
      readyPrefix: {
        bytes: prefix.length,
        sha256: crypto.createHash('sha256').update(prefix).digest('hex'),
      },
    };
    writeFileSync(descriptorPath, JSON.stringify(descriptor));
    const custody = {
      rootReviewed: true,
      project: 'veyviz-staging',
      namespace: 'veyviz-staging',
      externalCreationReceiptCollector: {
        plan: pin(planPath),
        startDescriptor: pin(descriptorPath),
        schedulingMarginSeconds: 300,
      },
    };
    const check = (value = custody, proc = actual, now) => verifyObserver(value, 1800, proc, now);
    assert.equal(check().observerAlive, true, 'actual native live identity');
    assert.equal(verifyObserver(custody, 1200, actual).observerAlive, true, 'Tailscale floor');
    const changed = structuredClone(actual);
    changed.birth = 'reused-pid';
    assert.throws(() => check(custody, changed), /process_changed/, 'PID reuse');
    assert.throws(
      () => check(custody, { ...actual, argv: [...actual.argv, 'foreign'] }),
      /process_changed/,
      'native argv drift',
    );
    writeFileSync(plan.stopPath, 'stop');
    assert.throws(() => check(), /stop_requested/);
    rmSync(plan.stopPath);
    writeFileSync(
      journal,
      Buffer.concat([
        prefix,
        Buffer.from(JSON.stringify({ event: 'native_hook_selected' }) + '\n'),
      ]),
    );
    assert.throws(() => check(), /already_consumed/, 'live collector already selected one hook');
    writeFileSync(journal, prefix);
    writeFileSync(
      journal,
      Buffer.concat([prefix, Buffer.from(JSON.stringify({ event: 'collector_failed' }) + '\n')]),
    );
    assert.throws(() => check(), /terminal_or_failure/);
    writeFileSync(journal, prefix);
    writeFileSync(
      journal,
      Buffer.concat([prefix, Buffer.from(JSON.stringify({ event: 'native_logs_closed' }) + '\n')]),
    );
    assert.throws(() => check(), /terminal_or_failure/);
    writeFileSync(journal, prefix);
    const changedPrefix = Buffer.from(prefix);
    changedPrefix[0] ^= 1;
    writeFileSync(journal, changedPrefix);
    assert.throws(() => check(), /prefix_changed/);
    writeFileSync(journal, prefix);
    assert.throws(
      () => check(custody, actual, Date.parse(JSON.parse(prefix).startedAt) + 1501 * 1000),
      /budget_insufficient/,
    );
    const missingMargin = structuredClone(custody);
    delete missingMargin.externalCreationReceiptCollector.schedulingMarginSeconds;
    assert.throws(() => check(missingMargin), /scheduling_margin_missing/);
    const badPin = structuredClone(custody);
    badPin.externalCreationReceiptCollector.startDescriptor.sha256 = '0'.repeat(64);
    assert.throws(() => check(badPin), /pin_changed/);
    const exit = once(child, 'exit');
    child.kill();
    await exit;
    stopped = true;
    assert.equal(nativeProcess(descriptor.pid), null, 'actual native stopped process');
    assert.throws(
      () => verifyObserver(custody, 1800),
      /process_changed/,
      'actual dead process has no birth/argv',
    );
    const first = source.indexOf('Assert-ReviewedRuntimeObserver -MinimumWaitSeconds $(if');
    const tailTry = source.indexOf('try {', first);
    const tailUpgrade = source.indexOf("'upgrade', '--install', 'tailscale-operator'", first);
    assert.ok(
      first > 0 && first < tailTry && tailTry < tailUpgrade,
      'initial guard outside deferred Tailscale catch',
    );
    const hubUpgrades = [
      ...source.matchAll(
        /Invoke-NativeCommand -Stage \$currentPhase -FilePath 'helm' -Arguments \(@\(\s*'upgrade', (?:'--install', )?\$release/g,
      ),
    ];
    assert.equal(hubUpgrades.length, 3);
    for (const upgrade of hubUpgrades)
      assert.match(
        source.slice(upgrade.index - 110, upgrade.index),
        /Assert-ReviewedRuntimeObserver -MinimumWaitSeconds 1800\s*$/,
      );
    assert.match(
      source,
      /\$null = Assert-ReviewedRuntimeCustody\s*\$custody = Get-Content -LiteralPath \$ReviewedRuntimeCustodyPath -Raw \| ConvertFrom-Json/,
    );
    console.log(
      JSON.stringify({
        observerGuard: 'PASS',
        controls: 14,
        actualNativeProcess: true,
        cloudCalls: 0,
        serviceOwners: 0,
      }),
    );
  } finally {
    if (!stopped) {
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    }
    rmSync(directory, { recursive: true, force: true });
  }
});

test('canonical late observer starts after proof and render, with fresh native custody and no early effects', async () => {
  const { verifyObserver, nativeProcess, startObserver } = await import(
    './assert-native-iam-creation-observer.mjs'
  );
  const directory = mkdtempSync(path.join(tmpdir(), 'runtime-late-observer-'));
  const hash = (p) => crypto.createHash('sha256').update(readFileSync(p)).digest('hex'),
    pin = (p) => ({ path: p, sha256: hash(p) });
  const helper = path.join(directory, 'observer.cjs'),
    planPath = path.join(directory, 'plan.json'),
    custodyPath = path.join(directory, 'custody.json');
  const journal = path.join(directory, 'journal.jsonl'),
    stopPath = path.join(directory, 'stop'),
    descriptorPath = path.join(directory, 'start.json');
  const kubeconfigPath = path.join(directory, 'synthetic-kubeconfig.json');
  const context = 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1';
  writeFileSync(
    kubeconfigPath,
    JSON.stringify({
      'current-context': context,
      contexts: [{ name: context, context: { cluster: context, user: 'fixture-adc' } }],
      clusters: [{ name: context, cluster: { server: 'https://fixture.invalid' } }],
      users: [
        {
          name: 'fixture-adc',
          user: {
            exec: {
              command: 'gke-gcloud-auth-plugin.exe',
              args: ['--use_application_default_credentials'],
            },
          },
        },
      ],
    }),
  );
  writeFileSync(
    helper,
    String.raw`const fs=require('fs');const p=JSON.parse(fs.readFileSync(process.argv[3]));fs.writeFileSync(p.output,JSON.stringify({event:'collector_ready',startedAt:new Date().toISOString(),planSHA256:process.argv[5],pid:process.pid,remoteWrites:0})+'\n',{flag:'wx'});setInterval(()=>{if(fs.existsSync(p.stopPath))process.exit(0);},100);`,
  );
  const plan = {
    rootReviewed: true,
    remoteWrites: 0,
    namespace: 'veyviz-staging',
    context: 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1',
    jobName: 'tenant-client-reconcile',
    tenantId: 'gated-community',
    sourceCommit: 'a'.repeat(40),
    collector: helper,
    collectorSHA256: hash(helper),
    output: journal,
    stopPath,
    waitForHookSeconds: 3600,
    maxSeconds: 1800,
  };
  writeFileSync(planPath, JSON.stringify(plan));
  const custody = {
    rootReviewed: true,
    project: 'veyviz-staging',
    namespace: 'veyviz-staging',
    runId: 'native-order-control',
    currentExecutorCommit: plan.sourceCommit,
    externalCreationReceiptCollector: {
      source: pin(helper),
      plan: pin(planPath),
      schedulingMarginSeconds: 300,
      lateStart: {
        mode: 'canonical-after-proof-render',
        executable: pin(process.execPath),
        kubeconfig: pin(kubeconfigPath),
        descriptorPath,
        startupTimeoutSeconds: 20,
      },
    },
  };
  writeFileSync(custodyPath, JSON.stringify(custody));
  let descriptor;
  try {
    const ps = String.raw`$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($env:LATE_CONTROLLER,[ref]$tokens,[ref]$errors)
if(@($errors).Count){throw 'parse failed'}
$functions=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq 'Start-ReviewedRuntimeObserver'},$true))
if($functions.Count -ne 1){throw 'late start boundary missing'}
. ([scriptblock]::Create($functions[0].Extent.Text))
function Assert-ReviewedRuntimeCustody { return $true }
function Invoke-NativeProcess { param($FilePath,$Arguments) $output=@(& $FilePath @Arguments);return [pscustomobject]@{ExitCode=$LASTEXITCODE;Output=$output} }
$preview=$false;$ReviewedRuntimeCustodyPath=$env:LATE_CUSTODY;$ReviewedRuntimeCustodySha256=$env:LATE_CUSTODY_SHA
$repoRoot=$env:LATE_REPO;$RunId='native-order-control';$script:releaseConfigSnapshot=[pscustomobject]@{digest='sha256:'+('b'*64)}
$script:runtimeObserverStart=$null;$script:runtimeSigningProofComplete=$false
$proof=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName() -ceq 'Assert-ReleaseImageSigningEvidence'},$true))
$render=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.CommandAst] -and $n.Extent.Text -cmatch 'Invoke-NativeCommand.*\$reviewedCheckArguments$'},$true))
$start=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName() -ceq 'Start-ReviewedRuntimeObserver'},$true))
if($proof.Count -ne 1 -or $render.Count -ne 1 -or $start.Count -ne 1 -or $proof[0].Extent.StartOffset -ge $render[0].Extent.StartOffset -or $render[0].Extent.StartOffset -ge $start[0].Extent.StartOffset){throw 'actual Runtime ordering changed'}
$script:failProof=$false;$script:failRender=$false;$currentPhase='Runtime';$reviewedCheckArguments=@()
function Assert-ReleaseImageSigningEvidence { if($script:failProof){throw 'proof refused'};$script:runtimeSigningProofComplete=$true }
function Invoke-NativeCommand { if($script:failRender){throw 'render refused'} }
$sequence=@($proof[0],$render[0],$start[0])
foreach($failed in @('proof','render')){
 $script:failProof=$failed -ceq 'proof';$script:failRender=$failed -ceq 'render';$script:runtimeSigningProofComplete=$false
 $refused=$false;try{foreach($statement in $sequence){. ([scriptblock]::Create($statement.Extent.Text))}}catch{$refused=$true}
 if(-not $refused -or (Test-Path -LiteralPath $env:LATE_JOURNAL) -or $script:runtimeObserverStart){throw 'failed preflight started observer'}
}
$script:runtimeSigningProofComplete=$false;$refused=$false;try{Start-ReviewedRuntimeObserver}catch{$refused=$true}
if(-not $refused -or (Test-Path -LiteralPath $env:LATE_JOURNAL)){throw 'missing proof admitted observer'}
$script:failProof=$false;$script:failRender=$false
foreach($statement in $sequence){. ([scriptblock]::Create($statement.Extent.Text))}
$script:runtimeObserverStart|ConvertTo-Json -Depth 20 -Compress
`;
    const engine =
      'C:/Users/rahul/.cache/codex-runtimes/codex-primary-runtime/dependencies/native/powershell/pwsh.exe';
    const result = spawnSync(engine, ['-NoProfile', '-Command', ps], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 60000,
      maxBuffer: 16384,
      env: {
        ...process.env,
        LATE_CONTROLLER: path.resolve(scriptPath),
        LATE_CUSTODY: custodyPath,
        LATE_CUSTODY_SHA: hash(custodyPath),
        LATE_REPO: process.cwd(),
        LATE_JOURNAL: journal,
      },
    });
    assert.equal(result.status, 0, result.stderr);
    const runtimeStart = JSON.parse(result.stdout.trim());
    descriptor = JSON.parse(readFileSync(descriptorPath));
    const actual = nativeProcess(descriptor.pid),
      ready = readFileSync(journal);
    assert.equal(
      verifyObserver(custody, 1800, actual, Date.now(), runtimeStart).observerAlive,
      true,
    );
    const early = structuredClone(custody);
    delete early.externalCreationReceiptCollector.lateStart;
    early.externalCreationReceiptCollector.startDescriptor = pin(descriptorPath);
    assert.throws(
      () =>
        verifyObserver(early, 1800, actual, Date.parse(JSON.parse(ready).startedAt) + 1950 * 1000),
      /budget_insufficient/,
      'old ordering loses the hub timeout after long proof',
    );
    const bad = structuredClone(runtimeStart);
    bad.descriptor.sha256 = '0'.repeat(64);
    assert.throws(() => verifyObserver(custody, 1800, actual, Date.now(), bad), /pin_changed/);
    assert.throws(
      () => verifyObserver(custody, 1800, actual, Date.now()),
      /pin_missing/,
      'no external descriptor fallback',
    );
    writeFileSync(
      journal,
      Buffer.concat([ready, Buffer.from('{"event":"native_hook_selected"}\n')]),
    );
    assert.throws(
      () => verifyObserver(custody, 1800, actual, Date.now(), runtimeStart),
      /already_consumed/,
    );
    writeFileSync(journal, ready);
    await assert.rejects(
      startObserver(pin(custodyPath), 'sha256:' + 'b'.repeat(64), custody.runId),
      /output_exists/,
      'cannot restart a consumed prefix',
    );
    writeFileSync(stopPath, 'stop valid test observer\n');
    const closeDeadline = Date.now() + 15000;
    while (nativeProcess(descriptor.pid) !== null && Date.now() < closeDeadline)
      await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(nativeProcess(descriptor.pid), null);
    const failedHelper = path.join(directory, 'failed-observer.cjs'),
      failedPlanPath = path.join(directory, 'failed-plan.json'),
      failedCustodyPath = path.join(directory, 'failed-custody.json');
    writeFileSync(
      failedHelper,
      readFileSync(helper, 'utf8').replace(
        'planSHA256:process.argv[5]',
        "planSHA256:'0'.repeat(64)",
      ),
    );
    const failedPlan = {
      ...plan,
      collector: failedHelper,
      collectorSHA256: hash(failedHelper),
      output: path.join(directory, 'failed-journal.jsonl'),
      stopPath: path.join(directory, 'failed-stop'),
    };
    writeFileSync(failedPlanPath, JSON.stringify(failedPlan));
    const failedCustody = structuredClone(custody);
    Object.assign(failedCustody.externalCreationReceiptCollector, {
      source: pin(failedHelper),
      plan: pin(failedPlanPath),
    });
    failedCustody.externalCreationReceiptCollector.lateStart.descriptorPath = path.join(
      directory,
      'failed-start.json',
    );
    writeFileSync(failedCustodyPath, JSON.stringify(failedCustody));
    await assert.rejects(
      startObserver(pin(failedCustodyPath), 'sha256:' + 'b'.repeat(64), custody.runId),
      /readiness_changed/,
    );
    const failure = JSON.parse(
      readFileSync(
        failedCustody.externalCreationReceiptCollector.lateStart.descriptorPath + '.failed.json',
      ),
    );
    assert.equal(failure.processAbsent, true, 'failed startup exact spawned observer closed');
    assert.equal(nativeProcess(failure.pid), null);
    console.log(
      JSON.stringify({
        lateObserver: 'PASS',
        nativePowerShell: true,
        actualNativeProcess: true,
        failedProofAndRenderLaunches: 0,
        oldLongProofRefused: true,
        failedStartupClosed: true,
        cloudCalls: 0,
        helmEffects: 0,
      }),
    );
  } finally {
    writeFileSync(stopPath, 'test owned stop\n');
    if (!descriptor) {
      try {
        descriptor = JSON.parse(readFileSync(descriptorPath));
      } catch {}
    }
    if (descriptor) {
      const deadline = Date.now() + 15000;
      while (nativeProcess(descriptor.pid) !== null && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(nativeProcess(descriptor.pid), null, 'exact test observer stopped');
    }
    rmSync(directory, { recursive: true, force: true });
  }
});

const ownedSelectedControlPaths = new Set();
function makeSelectedControlDirectory(prefix) {
  assert(
    ['selected-source-control-', 'selected-resume-source-control-'].includes(prefix),
    'Unknown source-control temp prefix',
  );
  const directory = mkdtempSync(path.join(realpathSync(tmpdir()), prefix));
  ownedSelectedControlPaths.add(directory);
  return directory;
}
function cleanupSelectedControlDirectory(directory) {
  const absolute = path.resolve(directory),
    root = realpathSync(tmpdir());
  assert(
    ownedSelectedControlPaths.has(directory) &&
      path.isAbsolute(directory) &&
      absolute !== path.parse(absolute).root &&
      path.dirname(absolute).toLowerCase() === root.toLowerCase(),
    'Cleanup must target this task-owned real temp child',
  );
  assert(
    /^(selected-source-control-|selected-resume-source-control-)/.test(path.basename(absolute)),
    'Cleanup prefix changed',
  );
  assert(
    lstatSync(absolute).isDirectory() &&
      !lstatSync(absolute).isSymbolicLink() &&
      realpathSync(absolute).toLowerCase() === absolute.toLowerCase(),
    'Cleanup reparse/path drift refused',
  );
  rmSync(absolute, { recursive: true, force: true });
  ownedSelectedControlPaths.delete(directory);
}

function selectedControlFixture(t) {
  const directory = makeSelectedControlDirectory('selected-source-control-');
  t.after(() => cleanupSelectedControlDirectory(directory));
  let serial = 0;
  const pin = (value) => {
    const target = path.join(directory, `input-${serial++}.json`);
    writeFileSync(target, typeof value === 'string' ? value : JSON.stringify(value));
    return {
      path: target,
      sha256: crypto.createHash('sha256').update(readFileSync(target)).digest('hex'),
    };
  };
  const source400 = '400a92a6420b3aa30bbd863b5aca9210836048e7';
  const keys = [
    'alerts-service',
    'watchlist-service',
    ...Array.from({ length: 34 }, (_, i) => `fixture-${i}`),
    'tailscale-operator',
    'tailscale-proxy',
  ];
  const ref = (key, offset) =>
    `asia-south1-docker.pkg.dev/veyviz-staging/veyviz/${key}@sha256:${offset.toString(16).padStart(64, '0')}`;
  const records = keys.map((key, i) => ({
    key,
    classification: 'first-party',
    imageRef: ref(key, i + 101),
    sourceRevision: source400,
    originBuildId: '00000000-0000-0000-0000-000000000001',
    releaseConfigDigest: 'sha256:' + 'a'.repeat(64),
  }));
  const historical = records.map((record, i) => ({
    ...record,
    imageRef: ref(record.key, i + 1),
    sourceRevision: 'b'.repeat(40),
  }));
  const validator = pin({ sourceControlOnly: true, executable: false });
  const policy = pin({ sourceControlOnly: true });
  const firstPartyBuild = pin({
    sourceControlOnly: true,
    status: 'SUCCESS',
    projectId: 'veyviz-staging',
    id: records[0].originBuildId,
    source: { connectedRepository: { revision: source400 } },
    substitutions: {
      _SOURCE_REVISION: source400,
      _RELEASE_CONFIG_DIGEST: records[0].releaseConfigDigest,
    },
    results: {
      images: records.map((record) => ({
        name: record.imageRef.split('@')[0] + ':fixture',
        digest: record.imageRef.split('@')[1],
      })),
    },
  });
  const previous = pin({
    sourceControlOnly: true,
    effectiveRecords: historical,
    validator,
    currentSecurityPolicy: policy,
  });
  const requests = keys.map(() => pin({ sourceControlOnly: true, nativeExecuted: false }));
  const packet = {
    preserveAdminRuntime: true,
    chart: { path: directory },
    hub: {
      values: pin({
        cleanInstall: { enabled: true },
        keycloakBootstrap: { enabled: true },
        images: Object.fromEntries(
          historical.map((r) => [
            r.key,
            { repository: r.imageRef.split('@')[0], digest: r.imageRef.split('@')[1] },
          ]),
        ),
      }),
    },
    tailscale: {
      values: pin({
        'tailscale-operator': Object.fromEntries(
          [
            ['operatorConfig', 'tailscale-operator'],
            ['proxyConfig', 'tailscale-proxy'],
          ].map(([group, key]) => {
            const image = historical.find((r) => r.key === key).imageRef;
            return [
              group,
              { image: { repository: image.split('@')[0], digest: image.split('@')[1] } },
            ];
          }),
        ),
      }),
    },
    selectedImages: {
      schema: 1,
      kind: 'alerts-watchlist-runtime-selection',
      rootReviewed: true,
      expiresAt: '2099-01-01T00:00:00Z',
      selectedKeys: keys.slice(0, 2),
      sourceRevision: source400,
      firstPartyBuild,
      sourceControl: {
        imageSourceCommit: source400,
        executorCommit: 'c'.repeat(40),
        allowedFiles: selectionControlFiles,
      },
      retainedProofs: keys.map((key, i) => ({
        key,
        jobId: '00000000-0000-0000-0000-000000000002',
        continuation: previous,
        request: requests[i],
      })),
    },
  };
  const current = pin({
    originalSourceCommit: source400,
    executorCommit: 'c'.repeat(40),
    effectiveRecords: records,
    validator,
    currentSecurityPolicy: policy,
    runtimeInputs: { firstPartyBuild },
  });
  const proof = {
    custodySHA256: 'd'.repeat(64),
    currentContinuation: current,
    currentProof: { completed: true, effectiveRecords: records },
    retainedRecords: historical.map((record, i) => ({
      record,
      jobId: packet.selectedImages.retainedProofs[i].jobId,
      continuation: previous,
      request: requests[i],
      coreAdmission: true,
      coreProof: true,
    })),
  };
  const manifest = { records: structuredClone(records) };
  const selected = () => selectedImageValues(packet, manifest, proof, proof.custodySHA256);
  const oldBlock = `cat >/tmp/migrations-alerts.json <<'JSON'\n{"authority":"alerts","migrations":[]}\nJSON\napply /tmp/migrations-alerts.json authority alerts"\nunset AUTHORITY_URI\n`;
  const authority = {
    name: 'alerts-incidents',
    secretPath: 'ALERTS_URI',
    migrations: [{ name: 'fixture-index', sourceControlOnly: true }],
  };
  writeFileSync(
    path.join(directory, 'values.yaml'),
    JSON.stringify({ mongodbIndexMigrations: { authorities: [authority] } }),
  );
  const newBlock = `cat >/tmp/migrations-alerts-incidents.json <<'JSON'\n${JSON.stringify({ authority: authority.name, migrations: authority.migrations })}\nJSON\n${oldBlock.split('\nJSON\n')[1].replaceAll('migrations-alerts.', 'migrations-alerts-incidents.').replaceAll('authority alerts"', 'authority alerts-incidents"')}`;
  const deployment = (key) => ({
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name: key },
    spec: {
      template: {
        spec: {
          containers: [{ name: key, image: historical.find((r) => r.key === key).imageRef }],
          initContainers: [{ name: 'fixture-init', image: historical[2].imageRef }],
        },
      },
    },
  });
  const before = [
    deployment(keys[0]),
    deployment(keys[1]),
    {
      apiVersion: 'batch/v1',
      kind: 'Job',
      metadata: { name: 'mongodb-index-migrations' },
      spec: {
        template: {
          spec: {
            containers: [
              {
                name: 'fixture-migration',
                image: historical[2].imageRef,
                args: [oldBlock + 'mongo-index-migrations complete authorities=1'],
              },
            ],
          },
        },
      },
    },
    {
      apiVersion: 'networking.k8s.io/v1',
      kind: 'NetworkPolicy',
      metadata: { name: 'alerts-ingress-boundary' },
      spec: {
        ingress: [
          {
            ports: [{ port: 7001, protocol: 'TCP' }],
            from: [
              { podSelector: { matchLabels: { 'app.kubernetes.io/name': 'api-gateway-alerts' } } },
            ],
          },
        ],
      },
    },
    deployment(keys[0]),
    ...Array.from({ length: 290 }, (_, i) => ({
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: `fixture-${i}` },
      data: { synthetic: 'true' },
    })),
  ];
  before.splice(
    before.length - 4,
    4,
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'keycloak-config' },
      data: { publicFixture: 'true' },
    },
    {
      apiVersion: 'apps/v1',
      kind: 'Deployment',
      metadata: { name: 'keycloak' },
      spec: {
        template: {
          metadata: {
            annotations: {
              'checksum.veyviz.com/configmap-keycloak-config': 'sha256:' + 'f'.repeat(64),
            },
          },
          spec: { containers: [{ name: 'keycloak', image: historical[2].imageRef }] },
        },
      },
    },
    {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: 'keycloak-prod-bootstrap-script' },
      data: { sourceControlOnly: 'true' },
    },
    {
      apiVersion: 'batch/v1',
      kind: 'Job',
      metadata: {
        name: 'keycloak-prod-bootstrap',
        annotations: { 'helm.sh/hook': 'post-install,post-upgrade' },
      },
      spec: {
        template: { spec: { containers: [{ name: 'bootstrap', image: historical[2].imageRef }] } },
      },
    },
  );
  const after = structuredClone(before);
  for (const body of after)
    if (body.kind === 'Deployment' && keys.slice(0, 2).includes(body.metadata.name))
      body.spec.template.spec.containers[0].image = records.find(
        (r) => r.key === body.metadata.name,
      ).imageRef;
  after[2].spec.template.spec.containers[0].args[0] =
    oldBlock + newBlock + 'mongo-index-migrations complete authorities=2';
  for (const key of ['watchlist-service', 'lpr-service'])
    after[3].spec.ingress[0].from.push({
      podSelector: { matchLabels: { 'app.kubernetes.io/name': key } },
    });
  const text = (rows) => rows.map((row) => JSON.stringify(row)).join('\n---\n');
  const canonical = (v) =>
    Array.isArray(v)
      ? v.map(canonical)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, canonical(v[k])]),
          )
        : v;
  const bodyHash = (v) =>
    crypto
      .createHash('sha256')
      .update(JSON.stringify(canonical(v)))
      .digest('hex');
  const booleans = {
    cleanInstall: { enabled: true },
    keycloakBootstrap: { enabled: true },
    tenantClientReconcile: { enabled: false },
    runtimeFeatures: Object.fromEntries(
      preservedPublicFields
        .filter((k) => k.startsWith('runtimeFeatures.'))
        .map((k) => [k.split('.')[1], false]),
    ),
  };
  packet.selectedImages.preservation = {
    kind: 'exact-live-public-configuration',
    rootReviewed: true,
    fields: preservedPublicFields,
    baselineValues: packet.hub.values,
    values: pin(booleans),
    keycloakResources: {
      configMapSHA256: bodyHash(before.find((b) => b.metadata.name === 'keycloak-config')),
      deploymentSHA256: bodyHash(before.find((b) => b.metadata.name === 'keycloak')),
    },
  };
  const syncBaseline = () => {
    packet.hub.manifest = pin(text(before));
    packet.hub.hooks = pin('');
    packet.selectedImages.baselineCopies = {
      manifest: before.length,
      hooks: 0,
      total: before.length,
      identities: new Set(resources(text(before)).map(([k]) => k)).size,
      resourcesSHA256: resourceHash(text(before)),
    };
  };
  syncBaseline();
  const historicalAfter = structuredClone(after);
  for (const [i, body] of historicalAfter.entries())
    if (body.kind === 'Deployment')
      body.spec.template.spec.containers = structuredClone(before[i].spec.template.spec.containers);
  packet.selectedImages.historicalRenditionProof = pin({
    completed: true,
    preservedResourceCopies: { before: 295, after: 295 },
    baseline: pin({ outputs: [{ label: 'held23', ...pin(text(before)) }] }),
    output: pin(text(historicalAfter)),
  });
  const compare = () =>
    assertSelectedResourceCopies({
      packet,
      beforeText: text(before),
      afterText: text(after),
      ...selected(),
    });
  return {
    packet,
    manifest,
    proof,
    before,
    after,
    selected,
    compare,
    text,
    pin,
    syncBaseline,
    bodyHash,
  };
}

test('selected source controls require exact two workloads/source and retained proof custody', (t) => {
  const f = selectedControlFixture(t);
  checkSelectedCustody(f.packet);
  f.packet.selectedImages.selectedKeys.push('reports-service');
  assert.throws(() => checkSelectedCustody(f.packet), /Only Alerts and Watchlist/);
  f.packet.selectedImages.selectedKeys.pop();
  f.packet.selectedImages.sourceRevision = 'e'.repeat(40);
  assert.throws(() => checkSelectedCustody(f.packet), /source400/);
  f.packet.selectedImages.sourceRevision = f.packet.selectedImages.sourceControl.imageSourceCommit;
  f.packet.selectedImages.retainedProofs = [];
  assert.throws(() => checkSelectedCustody(f.packet), /lane held/);
});
test('unsigned focused selection requires Gateway with Alerts Watchlist and Reports and rejects extra workloads', (t) => {
  const f = selectedControlFixture(t);
  f.packet.selectedImages.unsignedIteration = {};
  f.packet.selectedImages.selectedKeys.push('reports-service');
  assert.throws(
    () => checkSelectedCustody(f.packet),
    /Unsigned selected Runtime service set changed/,
  );
  f.packet.selectedImages.selectedKeys.push('api-gateway');
  assert.throws(() => checkSelectedCustody(f.packet), /Runtime custody input pin missing/);
  f.packet.selectedImages.selectedKeys.push('web');
  assert.throws(
    () => checkSelectedCustody(f.packet),
    /Unsigned selected Runtime service set changed/,
  );
});

// Synthetic control fixtures only; these checks cannot qualify a deployed image or runtime.
async function unsignedSelectedControlFixture(t) {
  const f = selectedControlFixture(t),
    selected = f.selected(),
    native = await unsignedNativeOriginFixture(t);
  selected.values.images['reports-service'] = selected.values.images['alerts-service'];
  selected.values.images['api-gateway'] = selected.values.images['watchlist-service'];
  for (const name of ['reports-service', 'api-gateway-alerts', 'api-gateway-core']) {
    const old = structuredClone(f.before[0]);
    old.metadata.name = name;
    old.spec.template.spec.containers[0].name = name;
    const next = structuredClone(old),
      image = selected.values.images[name.startsWith('api-gateway-') ? 'api-gateway' : name];
    next.spec.template.spec.containers[0].image = image.repository + '@' + image.digest;
    f.before.push(old);
    f.after.push(next);
  }
  for (let i = 0; i < 7; i++) {
    const body = {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: `current-baseline-${i}` },
      data: { synthetic: 'true' },
    };
    f.before.push(body);
    f.after.push(structuredClone(body));
  }
  f.syncBaseline();
  Object.assign(f.packet, {
    runId: 'unsigned-control-fixture',
    project: 'veyviz-staging',
    originalSourceCommit: native.admission.originSets[0].sourceRevision,
    originalConfigDigest: native.admission.originSets[0].releaseConfigDigest,
    originalRun: f.pin({ sourceControlOnly: true }),
  });
  const selection = f.packet.selectedImages;
  selection.selectedKeys = ['alerts-service', 'watchlist-service', 'reports-service', 'api-gateway'];
  selection.firstPartyBuild = native.admission.originSets[0].inputs.firstPartyBuild;
  const iteration = {
    kind: 'unsigned-staging-runtime-iteration-v1',
    schema: 1,
    rootReviewed: true,
    expiresAt: selection.expiresAt,
    runId: f.packet.runId,
    project: f.packet.project,
    originalSourceCommit: f.packet.originalSourceCommit,
    originalConfigDigest: f.packet.originalConfigDigest,
    originalRun: f.packet.originalRun,
    executorCommit: selection.sourceControl.executorCommit,
    dependencyScanning: 'deferred-until-all-133',
    imageSigning: 'deferred-until-all-133',
    runtimeInputs: native.admission.originSets[0].inputs,
    ...native.admission,
  };
  selection.unsignedIteration = f.pin(iteration);
  unlinkSync(selection.historicalRenditionProof.path);
  f.compare = () =>
    assertSelectedResourceCopies({
      packet: f.packet,
      beforeText: f.text(f.before),
      afterText: f.text(f.after),
      ...selected,
    });
  return { ...f, iteration, native };
}

test('unsigned selected archive split admits validated current305 without unavailable historical originals', async (t) => {
  const f = await unsignedSelectedControlFixture(t);
  assert.equal(existsSync(f.packet.selectedImages.historicalRenditionProof.path), false);
  assert.equal(checkSelectedCustody(f.packet), f.packet.selectedImages);
  assert.equal(f.packet.selectedImages.baselineCopies.total, 305);
  assert.equal(f.packet.selectedImages.baselineCopies.identities, 304);
  assert.equal(f.compare().copiesAfter, 305);
  assert.throws(() => assertHistoricalRenditions(f.packet), /ENOENT/);
});

test('unsigned selected archive split keeps signed selection strict about historical originals', (t) => {
  const f = selectedControlFixture(t);
  assert.equal(checkSelectedCustody(f.packet), f.packet.selectedImages);
  unlinkSync(f.packet.selectedImages.historicalRenditionProof.path);
  assert.throws(() => checkSelectedCustody(f.packet), /ENOENT/);
  assert.throws(() => assertHistoricalRenditions(f.packet), /ENOENT/);
});

test('unsigned selected archive split rejects changed iteration pins and invalid native origins', async (t) => {
  const f = await unsignedSelectedControlFixture(t),
    selection = f.packet.selectedImages,
    iterationPin = selection.unsignedIteration;
  selection.unsignedIteration = { ...iterationPin, sha256: '0'.repeat(64) };
  assert.throws(() => checkSelectedCustody(f.packet), /Runtime custody input pin changed/);
  selection.unsignedIteration = iterationPin;
  const failed = structuredClone(f.native.first);
  failed.status = 'FAILURE';
  f.iteration.originSets[0].nativeBuilds[0] = f.native.pin('archive-failed-native.json', failed);
  selection.unsignedIteration = f.pin(f.iteration);
  assert.throws(() => checkSelectedCustody(f.packet), /Successful actual native build required/);
});

test('unsigned selected archive split requires current copies and refuses unauthorized effects', async (t) => {
  const f = await unsignedSelectedControlFixture(t);
  assert.equal(checkSelectedCustody(f.packet), f.packet.selectedImages);
  const manifestPin = f.packet.hub.manifest;
  f.packet.hub.manifest = { ...manifestPin, sha256: '0'.repeat(64) };
  assert.throws(() => checkSelectedCustody(f.packet), /Runtime custody input pin changed/);
  f.packet.hub.manifest = manifestPin;
  const last = f.after.pop();
  assert.throws(f.compare, /Complete pinned resource copy count/);
  f.after.push(last);
  last.data.synthetic = 'changed';
  assert.throws(f.compare, /Unapproved whole-resource/);
});
test('unsigned whole-resource comparison binds both Gateway workload containers and refuses unrelated effects', (t) => {
  const f = selectedControlFixture(t);
  const selected = f.selected();
  selected.values.images['reports-service'] = selected.values.images['alerts-service'];
  selected.values.images['api-gateway'] = selected.values.images['watchlist-service'];
  f.packet.selectedImages.unsignedIteration = {};
  for (const name of ['reports-service', 'api-gateway-alerts', 'api-gateway-core']) {
    const old = structuredClone(
      f.before.find((b) => b.kind === 'Deployment' && b.metadata.name === 'alerts-service'),
    );
    old.metadata.name = name;
    old.spec.template.spec.containers[0].name = name;
    const next = structuredClone(old);
    const key = name.startsWith('api-gateway-') ? 'api-gateway' : name;
    const image = selected.values.images[key];
    next.spec.template.spec.containers[0].image = image.repository + '@' + image.digest;
    f.before.push(old);
    f.after.push(next);
  }
  f.syncBaseline();
  const compare = () =>
    assertSelectedResourceCopies({
      packet: f.packet,
      beforeText: f.text(f.before),
      afterText: f.text(f.after),
      ...selected,
    });
  assert.ok(compare().changed.includes('Deployment/api-gateway-core'));
  const gateway = f.after.find((b) => b.metadata.name === 'api-gateway-alerts');
  gateway.spec.template.spec.containers[0].image = 'invalid-unqualified-image';
  assert.throws(compare, /native proof|owner digest/);
});
test('Gateway follow-up changes exactly both Gateway owner images and keeps every hook and resource copy', (t) => {
  const f = selectedControlFixture(t),
    selected = f.selected();
  f.packet.selectedImages.gatewayComponentReuse = {};
  f.packet.selectedImages.unsignedIteration = {};
  selected.values.images['api-gateway'] = selected.values.images['alerts-service'];
  f.after.splice(0, f.after.length, ...structuredClone(f.before));
  for (const name of ['api-gateway-alerts', 'api-gateway-core']) {
    const old = structuredClone(f.before.find((row) => row.metadata.name === 'alerts-service'));
    old.metadata.name = name;
    old.spec.template.spec.containers[0].name = name;
    const next = structuredClone(old),
      image = selected.values.images['api-gateway'];
    next.spec.template.spec.containers[0].image = `${image.repository}@${image.digest}`;
    f.before.push(old);
    f.after.push(next);
  }
  f.syncBaseline();
  const compare = () =>
    assertSelectedResourceCopies({
      packet: f.packet,
      beforeText: f.text(f.before),
      afterText: f.text(f.after),
      ...selected,
    });
  assert.deepEqual(compare().changed, [
    'Deployment/api-gateway-alerts',
    'Deployment/api-gateway-core',
  ]);
  for (const kind of ['Job', 'NetworkPolicy', 'ConfigMap']) {
    const body = f.after.find((row) => row.kind === kind),
      old = structuredClone(body);
    body.metadata.annotations = { ...body.metadata.annotations, unapproved: 'true' };
    assert.throws(compare, /Unapproved whole-resource/);
    Object.keys(body).forEach((key) => delete body[key]);
    Object.assign(body, old);
  }
  const third = f.after.find((row) => row.metadata.name === 'watchlist-service');
  const image = third.spec.template.spec.containers[0].image;
  third.spec.template.spec.containers[0].image =
    selected.values.images['api-gateway'].repository +
    '@' +
    selected.values.images['api-gateway'].digest;
  assert.throws(compare, /Unapproved whole-resource/);
  third.spec.template.spec.containers[0].image = image;
  const core = f.after.find((row) => row.metadata.name === 'api-gateway-core');
  core.spec.template.spec.containers[0].image = f.before.find(
    (row) => row.metadata.name === 'api-gateway-core',
  ).spec.template.spec.containers[0].image;
  assert.throws(compare, /owner digest/);
  f.packet.selectedImages.bootstrapRetirement = {};
  assert.throws(compare, /cannot retire/);
});

function gatewaySourceGit(source = 'a'.repeat(40)) {
  const files = [
    'services/api-gateway/src/api/topology/camera-calibration-frames.controller.spec.ts',
    'services/api-gateway/src/api/topology/camera-calibration-frames.controller.ts',
  ];
  return (args) => {
    if (args[0] === 'merge-base') return Buffer.from('');
    if (args[0] === 'diff')
      return Buffer.from(
        args[3].startsWith(GATEWAY_BASE_SOURCE) ? files.join('\n') : gatewayControlFiles.join('\n'),
      );
    const [revision, name] = args[1].split(':');
    assert(files.includes(name));
    return Buffer.from((revision === GATEWAY_BASE_SOURCE ? 'before:' : 'after:') + name);
  };
}

test('Gateway follow-up native merge binds the new one-image source, config and result without relabeling held images', async (t) => {
  const f = selectedControlFixture(t),
    gatewaySourceCommit = 'a'.repeat(40),
    executorCommit = 'b'.repeat(40);
  const git = gatewaySourceGit(gatewaySourceCommit);
  const { EXPECTED_IMAGES } = await import('./validate-cloudbuild-images.mjs');
  const { EXTERNAL_IMAGES } = await import('./generate-helm-image-values.mjs');
  const { mergeSelectedFirstPartyBuildEvidence } = await import(
    './merge-first-party-build-evidence.mjs'
  );
  const registry = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz';
  const digest = 'sha256:' + 'c'.repeat(64),
    releaseConfigDigest = 'sha256:' + 'd'.repeat(64);
  const native = {
    id: '11111111-1111-1111-1111-111111111111',
    projectId: 'veyviz-staging',
    status: 'SUCCESS',
    source: { connectedRepository: { revision: gatewaySourceCommit } },
    substitutions: {
      _SOURCE_REVISION: gatewaySourceCommit,
      _RELEASE_CONFIG_DIGEST: releaseConfigDigest,
    },
    results: { images: [{ name: registry + '/api-gateway:new', digest }] },
  };
  const images = Object.fromEntries(
    [...EXPECTED_IMAGES, ...EXTERNAL_IMAGES].map((key) => [
      key,
      {
        repository: registry + '/' + key,
        digest: 'sha256:' + 'e'.repeat(64),
        originBuildId: 'held-native-' + key,
        sourceRevision: 'f'.repeat(40),
        releaseConfigDigest: 'sha256:' + '1'.repeat(64),
      },
    ]),
  );
  const liveInventory = f.pin({ revision: 142, images });
  const liveSnapshot = f.pin({
    capturedUtc: new Date().toISOString(),
    namespace: 'veyviz-staging',
    context: 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1',
    helm: { revision: 142, status: 'deployed' },
    workloads: [
      { containers: [{ image: registry + '/api-gateway@' + images['api-gateway'].digest }] },
    ],
  });
  const nativeBuild = f.pin(native);
  const mergeSelection = {
    schemaVersion: 1,
    rootReviewed: true,
    authorizedBy: 'root',
    project: 'veyviz-staging',
    selectedKeys: ['api-gateway'],
    nativeBuild,
    liveInventory,
    liveSnapshot,
  };
  const readPin = (pin) => {
    const bytes = readFileSync(pin.path);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), pin.sha256);
    return bytes.toString();
  };
  const merged = mergeSelectedFirstPartyBuildEvidence({
    selection: mergeSelection,
    nativeBytes: readFileSync(nativeBuild.path),
    inventoryBytes: readFileSync(liveInventory.path),
    snapshotBytes: readFileSync(liveSnapshot.path),
  });
  assert(merged.valid);
  const sourceControl = {
    imageSourceCommit: f.packet.selectedImages.sourceRevision,
    executorCommit,
    allowedFiles: gatewayControlFiles,
  };
  const component = {
    kind: 'gateway-calibration-binary-component-reuse-v1',
    rootReviewed: true,
    expiresAt: '2099-01-01T00:00:00Z',
    baseSourceCommit: GATEWAY_BASE_SOURCE,
    gatewaySourceCommit,
    executorCommit,
    buildId: native.id,
    releaseConfigDigest,
    digest,
    nativeBuild,
    sourceControl,
    sourceDeltaProof: f.pin(proveGatewaySourceDelta(gatewaySourceCommit, git)),
    mergeSelection: f.pin(mergeSelection),
  };
  const selection = {
    gatewayComponentReuse: component,
    sourceControl,
    unsignedIteration: {},
    firstPartyBuild: f.pin(merged.evidence),
  };
  assert.deepEqual(resolveGatewayComponentBuild(selection, readPin, git), merged.evidence);
  for (const field of ['digest', 'gatewaySourceCommit', 'releaseConfigDigest', 'buildId']) {
    const old = component[field];
    component[field] = field === 'gatewaySourceCommit' ? '9'.repeat(40) : 'wrong';
    assert.throws(() => resolveGatewayComponentBuild(selection, readPin, git));
    component[field] = old;
  }
  const wrong = structuredClone(merged.evidence);
  wrong.imageOrigins['reports-service'].sourceRevision = gatewaySourceCommit;
  selection.firstPartyBuild = f.pin(wrong);
  assert.throws(
    () => resolveGatewayComponentBuild(selection, readPin, git),
    /merged evidence changed/,
  );
  selection.firstPartyBuild = f.pin(merged.evidence);
  selection.bootstrapRetirement = {};
  assert.throws(() => resolveGatewayComponentBuild(selection, readPin, git), /retirement/);
  assert.throws(
    () =>
      proveGatewaySourceDelta(gatewaySourceCommit, (args) =>
        args[0] === 'diff' ? Buffer.from('unrelated.ts') : git(args),
      ),
    /only exact/,
  );
});

test('Gateway follow-up freshness, exact post-initial copies and unchanged hook execution custody cannot drift', (t) => {
  const f = selectedControlFixture(t),
    now = new Date().toISOString();
  const deployments = ['api-gateway-alerts', 'api-gateway-core'].map((name) => ({
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name, namespace: 'veyviz-staging', uid: name },
    spec: { template: { spec: { containers: [{ name, image: 'native-image' }] } } },
  }));
  const job = {
    apiVersion: 'batch/v1',
    kind: 'Job',
    metadata: {
      name: 'held-hook',
      namespace: 'veyviz-staging',
      annotations: { 'helm.sh/hook': 'post-upgrade' },
    },
    spec: { template: { spec: { containers: [{ name: 'held', image: 'native-image' }] } } },
  };
  const maps = Array.from({ length: 294 }, (_, i) => ({
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: 'held-' + i },
    data: { held: 'true' },
  }));
  const rows = [...deployments, job, ...maps, maps[0]],
    manifest = f.pin(f.text(rows)),
    hooks = f.pin('');
  const hub = { revision: 142, manifest, hooks, values: f.pin({ images: {} }) };
  const tail = { revision: 99, manifest: f.pin(''), hooks: f.pin(''), values: f.pin({}) };
  const captures = [
    [hub, 'veyviz-staging', 'veyviz-staging'],
    [tail, 'tailscale-operator', 'tailscale'],
  ].map(([scope, release, namespace]) => {
    const history = f.pin([{ revision: scope.revision, status: 'deployed' }]);
    return {
      release,
      namespace,
      revision: scope.revision,
      pins: {
        ...scope,
        history,
        endHistory: history,
        status: f.pin({
          name: release,
          namespace,
          version: scope.revision,
          info: { status: 'deployed' },
        }),
      },
    };
  });
  const observation = {
    kind: 'fresh-helm-auth-hook-retirement-observation-v1',
    completed: true,
    leaseReleased: true,
    remainingOwnedChildren: [],
    project: 'veyviz-staging',
    namespace: 'veyviz-staging',
    cluster: 'veyviz-staging-gke-asia-south1',
    context: 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1',
    atUtc: now,
    finishedUtc: now,
    mutations: 0,
    masterLogins: 0,
    humanLoginFlows: 0,
    captures,
    commands: Array.from({ length: 16 }, (_, i) => ({
      pid: i + 1,
      birthUtc: now,
      exitCode: 0,
      independentlyAbsent: true,
    })),
    native: { workloads: f.pin({ items: deployments }) },
  };
  const component = {
    baselineObservation: f.pin(observation),
    hookExecution: {
      kind: 'unchanged-hook-jobs-will-execute-v1',
      rootReviewed: true,
      hooks,
      jobs: [{ key: 'batch/v1/Job/veyviz-staging/held-hook', bodySHA256: f.bodyHash(job) }],
    },
  };
  const closure = {
    kind: 'independent-auth-hook-readonly-child-closure',
    originalChildrenAbsent: true,
    mutexIndependentlyUnheld: true,
    mutations: 0,
    checkedAtUtc: now,
    source: component.baselineObservation,
  };
  component.independentClosure = f.pin(closure);
  const snapshot = {
    capturedUtc: now,
    namespace: 'veyviz-staging',
    context: observation.context,
    helm: { revision: 142, status: 'deployed' },
    workloads: deployments.map((body) => ({
      name: body.metadata.name,
      kind: body.kind,
      uid: body.metadata.uid,
      containers: body.spec.template.spec.containers,
    })),
  };
  component.mergeSelection = f.pin({ liveSnapshot: f.pin(snapshot) });
  const packet = {
    project: 'veyviz-staging',
    namespace: 'veyviz-staging',
    cluster: observation.cluster,
    release: 'veyviz-staging',
    hub,
    tailscale: tail,
    selectedImages: {
      unsignedIteration: {},
      gatewayComponentReuse: component,
      baselineCopies: {
        manifest: 298,
        hooks: 0,
        total: 298,
        identities: 297,
        resourcesSHA256: resourceHash(f.text(rows)),
      },
    },
  };
  assert.equal(assertGatewayFollowupBaseline(packet).hookEffectsQualified, false);
  const status = {
    hooks: [
      {
        kind: 'Job',
        name: 'held-hook',
        manifest: f.text([job]),
        last_run: { phase: 'Succeeded', started_at: now, completed_at: now },
      },
    ],
  };
  assert.equal(assertGatewayHookRuns(packet, status).completed, true);
  status.hooks[0].last_run.phase = 'Failed';
  assert.throws(() => assertGatewayHookRuns(packet, status), /successful current execution/);
  status.hooks[0].last_run.phase = 'Succeeded';
  status.hooks[0].last_run.started_at = new Date(Date.now() - 1000).toISOString();
  assert.throws(() => assertGatewayHookRuns(packet, status), /successful current execution/);
  observation.atUtc = new Date(Date.now() - 16 * 60 * 1000).toISOString();
  component.baselineObservation = f.pin(observation);
  assert.throws(() => assertGatewayFollowupBaseline(packet), /fresh post-initial/);
  observation.atUtc = now;
  component.baselineObservation = f.pin(observation);
  closure.source = component.baselineObservation;
  component.independentClosure = f.pin(closure);
  component.hookExecution.jobs = [];
  assert.throws(() => assertGatewayFollowupBaseline(packet), /hook execution inventory/);
  packet.selectedImages.bootstrapRetirement = {};
  assert.throws(() => assertGatewayFollowupBaseline(packet), /refuses bootstrap/);
});

test('Gateway follow-up actual PowerShell source guard refuses extra files, hashes and native provenance', (t) => {
  const f = selectedControlFixture(t),
    directory = path.dirname(f.packet.hub.values.path);
  const native = {
    id: '11111111-1111-1111-1111-111111111111',
    projectId: 'veyviz-staging',
    status: 'SUCCESS',
    source: { connectedRepository: { revision: 'a'.repeat(40) } },
    substitutions: {
      _SOURCE_REVISION: 'a'.repeat(40),
      _RELEASE_CONFIG_DIGEST: 'sha256:' + 'c'.repeat(64),
    },
    results: {
      images: [
        {
          name: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway:new',
          digest: 'sha256:' + 'd'.repeat(64),
        },
      ],
    },
  };
  const nativePin = f.pin(native),
    controlFile = path.join(directory, 'gateway-control.ps1');
  const controller = path.resolve('tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1');
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  writeFileSync(
    controlFile,
    `$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile(${quote(controller)},[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Candidate parse errors'}
foreach($name in @('Assert-GatewayComponentSourceResume','ConvertTo-SigningContinuationCanonicalJson')){
 $found=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $name)
 if($found.Count-ne 1){throw 'Exact function missing'}
 Set-Item ('Function:'+$name) $found[0].Body.GetScriptBlock()
}
function Get-SigningContinuationHash {param($Path) return ('f'*64)}
function git {if($args -contains 'diff'){$script:changed};$global:LASTEXITCODE=0}
function node {$global:LASTEXITCODE=0}
$repoRoot=${quote(path.resolve('.'))}
$allowed=@(${gatewayControlFiles.map(quote).join(',')})
$hashes=@{};foreach($name in $allowed){$hashes[$name]='f'*64}
$source=[pscustomobject]@{commit='${'b'.repeat(40)}'}
$control=[pscustomobject]@{imageSourceCommit='400a92a6420b3aa30bbd863b5aca9210836048e7';executorCommit=$source.commit;allowedFiles=$allowed;fileHashes=[pscustomobject]$hashes}
$pin=[pscustomobject]@{path=${quote(nativePin.path)};sha256='f'*64}
$component=[pscustomobject]@{kind='gateway-calibration-binary-component-reuse-v1';rootReviewed=$true;expiresAt='2099-01-01T00:00:00Z';baseSourceCommit='${GATEWAY_BASE_SOURCE}';gatewaySourceCommit='${'a'.repeat(40)}';executorCommit=$source.commit;sourceControl=$control;sourceDeltaProof=$pin;nativeBuild=$pin;mergeSelection=$pin;baselineObservation=$pin;independentClosure=$pin;buildId='${native.id}';releaseConfigDigest='${native.substitutions._RELEASE_CONFIG_DIGEST}';digest='${native.results.images[0].digest}'}
$script:changed=$allowed
Assert-GatewayComponentSourceResume $component $control $source
$script:changed=$allowed+@('services/api-gateway/unapproved.ts');$refused=$false
try{Assert-GatewayComponentSourceResume $component $control $source}catch{$refused=$true}
if(-not $refused){throw 'Unapproved product file admitted'}
$script:changed=$allowed
Add-Member -InputObject $control.fileHashes -NotePropertyName extra -NotePropertyValue ('f'*64)
$refused=$false;try{Assert-GatewayComponentSourceResume $component $control $source}catch{$refused=$true}
if(-not $refused){throw 'Extra hash inventory admitted'}
$control.fileHashes.PSObject.Properties.Remove('extra')
$component.digest='sha256:'+'e'*64;$refused=$false
try{Assert-GatewayComponentSourceResume $component $control $source}catch{$refused=$true}
if(-not $refused){throw 'Wrong native digest admitted'}
Write-Output 'gateway-powershell-source-controls-pass'
`,
  );
  const run = spawnSync('pwsh', ['-NoProfile', '-File', controlFile], {
    encoding: 'utf8',
    timeout: 30000,
    windowsHide: true,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /gateway-powershell-source-controls-pass/);
});

test('Gateway one-image native admission adds only the new Gateway proof without relabeling held origins', (t) => {
  const f = selectedControlFixture(t),
    source = 'a'.repeat(40),
    config = 'sha256:' + 'b'.repeat(64),
    digest = 'sha256:' + 'c'.repeat(64);
  const native = {
    id: '11111111-1111-1111-1111-111111111111',
    status: 'SUCCESS',
    projectId: 'veyviz-staging',
    source: { connectedRepository: { revision: source } },
    substitutions: { _SOURCE_REVISION: source, _RELEASE_CONFIG_DIGEST: config },
    results: {
      images: [
        { name: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/api-gateway:new', digest },
      ],
    },
  };
  const component = {
    kind: 'gateway-calibration-binary-component-reuse-v1',
    rootReviewed: true,
    expiresAt: '2099-01-01T00:00:00Z',
    gatewaySourceCommit: source,
    releaseConfigDigest: config,
    digest,
    buildId: native.id,
    nativeBuild: f.pin(native),
  };
  const held = {
    key: 'reports-service',
    imageRef: 'held-reports-image',
    sourceRevision: '',
    releaseConfigDigest: '',
  };
  const qualified = new Map([[held.imageRef, held]]),
    iteration = { gatewayComponentReuse: component };
  const next = qualifyGatewayNativeOrigin(iteration, qualified);
  assert.equal(qualified.size, 2);
  assert.equal(qualified.get(held.imageRef), held);
  assert.equal(next.key, 'api-gateway');
  assert.throws(() => qualifyGatewayNativeOrigin(iteration, qualified), /genuinely new/);
  component.digest = 'sha256:' + 'd'.repeat(64);
  assert.throws(
    () => qualifyGatewayNativeOrigin(iteration, new Map()),
    /native source\/config\/digest/,
  );
  component.digest = digest;
  native.source.connectedRepository.revision = 'e'.repeat(40);
  component.nativeBuild = f.pin(native);
  assert.throws(
    () => qualifyGatewayNativeOrigin(iteration, new Map()),
    /native source\/config\/digest/,
  );
});

test('Gateway follow-up chart path binds actual directory identity and diagnostic paths remain private', (t) => {
  const f = selectedControlFixture(t),
    chart = f.packet.chart.path;
  const args = [
    'template',
    'veyviz-staging',
    chart,
    '--namespace',
    'veyviz-staging',
    '--dry-run=server',
    '--is-upgrade',
  ];
  assert.doesNotThrow(() => checkRenderArguments(args, 'veyviz-staging', chart, 'veyviz-staging'));
  if (process.platform === 'win32') {
    args[2] = chart.replaceAll('\\', '/');
    assert.doesNotThrow(() =>
      checkRenderArguments(args, 'veyviz-staging', chart, 'veyviz-staging'),
    );
  }
  args[2] = path.dirname(chart);
  assert.throws(() => checkRenderArguments(args, 'veyviz-staging', chart, 'veyviz-staging'));
  args[2] = path.join(chart, 'missing-chart');
  assert.throws(() => checkRenderArguments(args, 'veyviz-staging', chart, 'veyviz-staging'));
  assert.equal(writePrivateRuntimeDiagnostic(new Error('source-control-only'), ''), false);
  assert.throws(() =>
    writePrivateRuntimeDiagnostic(
      new Error('source-control-only'),
      path.join(chart, 'diagnostic.json'),
    ),
  );
  assert.equal(existsSync(path.join(chart, 'diagnostic.json')), false);
  const expected = {
    revision: 99,
    values: f.pin({ effective: true, defaults: { held: true } }),
    manifest: f.pin(''),
    hooks: f.pin(''),
  };
  let drift = false;
  const helm = (argv) => {
    if (argv[0] === 'status')
      return JSON.stringify({
        name: 'tailscale-operator',
        namespace: 'tailscale',
        version: 99,
        info: { status: 'deployed' },
      });
    if (argv[1] === 'values') {
      assert(argv.includes('--all'));
      return JSON.stringify({ effective: true, defaults: { held: !drift } });
    }
    return '';
  };
  assert.doesNotThrow(() => liveRelease({}, 'tailscale-operator', 'tailscale', expected, helm));
  drift = true;
  assert.throws(
    () => liveRelease({}, 'tailscale-operator', 'tailscale', expected, helm),
    /Preserved Helm values changed/,
  );
});

test('Gateway Operations addition reloads only actual consumers and preserves held Analytics image', (t) => {
  const f = selectedControlFixture(t),
    selected = f.selected();
  f.after.splice(0, f.after.length, ...structuredClone(f.before));
  f.packet.project = 'veyviz-staging';
  f.packet.namespace = 'veyviz-staging';
  selected.values.images['api-gateway'] = selected.values.images['alerts-service'];
  const image = selected.values.images['api-gateway'];
  for (const name of [
    'api-gateway-alerts',
    'api-gateway-core',
    'analytics-service',
    'operations-ledger-service',
  ]) {
    const old = structuredClone(f.before.find((row) => row.metadata.name === 'alerts-service'));
    old.metadata.name = name;
    old.spec.template.metadata = { annotations: { held: 'true' } };
    old.spec.template.spec.containers[0].name = name;
    const next = structuredClone(old);
    if (['api-gateway-alerts', 'api-gateway-core'].includes(name))
      next.spec.template.spec.containers[0].image = `${image.repository}@${image.digest}`;
    f.before.push(old);
    f.after.push(next);
  }
  const live = JSON.parse(readFileSync(f.packet.hub.values.path));
  const opsImage = f.before.find((row) => row.metadata.name === 'operations-ledger-service').spec
    .template.spec.containers[0].image;
  live.images['operations-ledger-service'] = {
    repository: opsImage.split('@')[0],
    digest: opsImage.split('@')[1],
  };
  f.packet.hub.values = f.pin(live);
  const tenants = ['bhive-workspace', 'kgf-studio', 'pukalakkatt-builders', 'sparemate'];
  const config = Object.fromEntries(tenants.map((tenantId) => [tenantId, { enabled: false }]));
  for (const name of [
    'analytics-service-config',
    'api-gateway-core-config',
    'operations-ledger-config',
  ]) {
    const body = {
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name },
      data: {
        OPERATIONS_LEDGER_TENANT_CONFIG_JSON: JSON.stringify(config),
        OPERATIONS_LEDGER_BOOTSTRAP_ENABLED: 'true',
        held: 'unchanged',
      },
    };
    f.before.push(body);
    f.after.push(structuredClone(body));
  }
  const alertsConfig = {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: 'api-gateway-alerts-config' },
    data: { held: 'unchanged' },
  };
  f.before.push(alertsConfig);
  f.after.push(structuredClone(alertsConfig));
  f.syncBaseline();
  const contractName = 'libs/shared/src/domain/operations-ledger.ts';
  // This fixture uses the real repository contract through a standalone chart path.
  f.packet.chart.path = path.resolve('deploy/helm/veyviz-hub');
  const contract = readFileSync(contractName, 'utf8');
  const packs = [
    ...contract
      .match(/export const OperationsRulePackIdSchema = z\.enum\(\[([^\]]+)\]\)/)[1]
      .matchAll(/'([^']+)'/g),
  ].map((row) => row[1]);
  assert.equal(packs.length, 13);
  const preimages = tenants.map((tenantId) => ({
    tenantId,
    enabled: false,
    enabledSiteIds: [],
    rulePacks: packs,
    identityEnabled: false,
    reportsEnabled: true,
  }));
  const review = {
    kind: 'operations-ledger-cold-bootstrap-preimages-v1',
    rootReviewed: true,
    completed: true,
    mutations: 0,
    project: 'veyviz-staging',
    namespace: 'veyviz-staging',
    atUtc: new Date().toISOString(),
    heldImageRef: opsImage,
    heldSourceCommit: GATEWAY_BASE_SOURCE,
    reader: f.pin(
      readFileSync(
        process.env.OPERATIONS_COLD_PREIMAGES_TEST_SOURCE ??
          path.resolve(
            'artifacts/workflow-recovery-20261001/execution/resume-20261010/permissions/operations-cold-preimages.mjs',
          ),
        'utf8',
      ),
    ),
    originals: [f.pin({ sourceControlOnly: true })],
    rows: f.pin(preimages),
  };
  review.rows.bytes = readFileSync(review.rows.path).length;
  const originalCollector = {
    ...review,
    rootReviewed: false,
    readerPin: review.reader,
    rowsPin: review.rows,
    originalsPins: { configMap: review.originals[0] },
    dependencyPin: review.reader,
    sourcePins: Object.fromEntries(
      ['model', 'mongo', 'contracts', 'domain', 'shared'].map((name) => [name, 'a'.repeat(64)]),
    ),
    structuralGuardPassed: true,
    stable: true,
    gatedCommunityAbsent: true,
    metadataOnlyForExistingTenants: true,
    freshatUtc: review.atUtc,
    collection: 'operations_ledger_settings',
    database: 'veyviz_operations_ledger',
    queriedTenants: [...tenants, 'gated-community'].sort(),
    observedTenants: tenants,
    ownerWrites: 0,
    indexInitialization: false,
    readOperations: [
      'find-exact-five-tenants-limit6-majority',
      'find-exact-five-tenants-limit6-majority',
    ],
    independentReads: [0, 1].map(() => ({
      atUtc: review.atUtc,
      sha256: review.rows.sha256,
      bytes: review.rows.bytes,
      clientClosed: true,
    })),
  };
  review.originalCollectorReceipt = f.pin(originalCollector);
  const addition = {
    kind: 'gated-community-operations-bootstrap-addition-v1',
    rootReviewed: true,
    tenantId: 'gated-community',
    entry: structuredClone(operationsAdditionEntry),
    preimageReview: f.pin(review),
    bootstrapEffects: {
      existingTenantIds: tenants,
      existingSemanticFields: 'unchanged-by-proved-preimages',
      updatedFields: ['updatedAt', 'updatedBy'],
      addedTenantId: 'gated-community',
      addedSemanticFields: [
        'enabled',
        'enabledSiteIds',
        'rulePacks',
        'identityEnabled',
        'reportsEnabled',
      ],
      updatedBy: 'helm-bootstrap',
    },
  };
  f.packet.selectedImages.gatewayComponentReuse = {};
  f.packet.selectedImages.unsignedIteration = {};
  f.packet.selectedImages.operationsBootstrapAddition = addition;
  const admitted = assertOperationsBootstrapAddition(f.packet);
  for (const body of f.after) {
    if (
      ['analytics-service', 'api-gateway-core', 'operations-ledger-service'].includes(
        body.metadata.name,
      )
    )
      body.spec.template.metadata.annotations[
        'checksum.veyviz.com/operations-ledger-tenant-config'
      ] = admitted.checksum;
    if (
      ['analytics-service-config', 'api-gateway-core-config', 'operations-ledger-config'].includes(
        body.metadata.name,
      )
    )
      body.data.OPERATIONS_LEDGER_TENANT_CONFIG_JSON = admitted.configJSON;
  }
  const compare = () =>
    assertSelectedResourceCopies({
      packet: f.packet,
      beforeText: f.text(f.before),
      afterText: f.text(f.after),
      ...selected,
    });
  assert.deepEqual(compare().changed, [
    'ConfigMap/analytics-service-config',
    'ConfigMap/api-gateway-core-config',
    'ConfigMap/operations-ledger-config',
    'Deployment/analytics-service',
    'Deployment/api-gateway-alerts',
    'Deployment/api-gateway-core',
    'Deployment/operations-ledger-service',
  ]);
  const annotation = 'checksum.veyviz.com/operations-ledger-tenant-config';
  const alerts = f.after.find((row) => row.metadata.name === 'api-gateway-alerts');
  assert.equal(alerts.spec.template.metadata.annotations[annotation], undefined);
  alerts.spec.template.metadata.annotations[annotation] = admitted.checksum;
  assert.throws(compare, /outside exact selected/);
  delete alerts.spec.template.metadata.annotations[annotation];
  const analytics = f.after.find((row) => row.metadata.name === 'analytics-service');
  assert.equal(
    analytics.spec.template.spec.containers[0].image,
    f.before.find((row) => row.metadata.name === 'analytics-service').spec.template.spec
      .containers[0].image,
  );
  delete analytics.spec.template.metadata.annotations[annotation];
  assert.throws(compare, /Exact selected\/additive effects/);
  analytics.spec.template.metadata.annotations[annotation] = admitted.checksum;
  const heldAlertsConfig = f.after.find((row) => row.metadata.name === 'api-gateway-alerts-config');
  heldAlertsConfig.data.held = 'changed';
  assert.throws(compare, /Unapproved whole-resource effect/);
  heldAlertsConfig.data.held = 'unchanged';
  const ops = f.after.find((row) => row.metadata.name === 'operations-ledger-service');
  const heldImage = ops.spec.template.spec.containers[0].image;
  ops.spec.template.spec.containers[0].image = `${image.repository}@${image.digest}`;
  assert.throws(compare, /outside exact selected/);
  ops.spec.template.spec.containers[0].image = heldImage;
  const map = f.after.find((row) => row.metadata.name === 'operations-ledger-config');
  map.data.held = 'changed';
  assert.throws(compare, /outside exact selected/);
  map.data.held = 'unchanged';
  const changedConfig = JSON.parse(map.data.OPERATIONS_LEDGER_TENANT_CONFIG_JSON);
  changedConfig['bhive-workspace'].enabled = true;
  map.data.OPERATIONS_LEDGER_TENANT_CONFIG_JSON = JSON.stringify(changedConfig);
  assert.throws(compare, /outside exact selected/);
  map.data.OPERATIONS_LEDGER_TENANT_CONFIG_JSON = admitted.configJSON;
  addition.entry.enabledSiteIds.push('foreign-site');
  assert.throws(compare, /sites or feature/);
  addition.entry.enabledSiteIds.pop();
  for (const change of [
    (row) => {
      row.independentReads[0].clientClosed = false;
    },
    (row) => {
      row.ownerWrites = 1;
    },
    (row) => {
      row.indexInitialization = true;
    },
    (row) => {
      row.queriedTenants = tenants;
    },
    (row) => {
      row.metadataOnlyForExistingTenants = false;
    },
    (row) => {
      row.rootReviewed = true;
    },
  ]) {
    const bad = structuredClone(originalCollector);
    change(bad);
    review.originalCollectorReceipt = f.pin(bad);
    addition.preimageReview = f.pin(review);
    assert.throws(compare);
  }
  review.originalCollectorReceipt = f.pin(originalCollector);
  preimages[0].enabled = true;
  review.rows = f.pin(preimages);
  review.rows.bytes = readFileSync(review.rows.path).length;
  originalCollector.rowsPin = review.rows;
  originalCollector.independentReads.forEach((row) => {
    row.sha256 = review.rows.sha256;
    row.bytes = review.rows.bytes;
  });
  review.originalCollectorReceipt = f.pin(originalCollector);
  addition.preimageReview = f.pin(review);
  assert.throws(compare, /semantic bootstrap rewrite/);
});

test('selected source controls cannot substitute digest/origin or omit signed38/native retained proof', (t) => {
  const f = selectedControlFixture(t);
  const result = f.selected();
  assert.equal(Object.keys(result.values.images).length, 38);
  assert.equal(
    result.values.images['fixture-0'].digest,
    f.before[0].spec.template.spec.initContainers[0].image.split('@')[1],
  );
  f.proof.retainedRecords[2].coreProof = false;
  assert.throws(f.selected, /Actual retained core/);
  f.proof.retainedRecords[2].coreProof = true;
  f.proof.currentProof.completed = false;
  assert.throws(f.selected, /complete current signing/);
  f.proof.currentProof.completed = true;
  f.manifest.records[0] = {
    ...f.manifest.records[0],
    imageRef: f.manifest.records[0].imageRef.replace(/.$/, 'f'),
  };
  assert.throws(f.selected, /differs from core proof/);
});
test('selected source controls compare all295 copies including duplicate selected owner and init image', (t) => {
  const f = selectedControlFixture(t);
  assert.equal(f.compare().copiesAfter, 295);
  f.after[4].spec.template.spec.containers[0].image =
    f.before[4].spec.template.spec.containers[0].image;
  // One duplicate did not acquire the authorized image; count/hash labels cannot conceal it.
  assert.throws(f.compare, /Every selected copy/);
});
test('selected source controls reject unrelated body, missing copy and unqualified hook/init image', (t) => {
  const f = selectedControlFixture(t);
  f.after[5].data.synthetic = 'changed';
  assert.throws(f.compare, /Unapproved whole-resource/);
  f.after[5].data.synthetic = 'true';
  f.after[2].spec.template.spec.containers[0].image = 'unqualified@sha256:' + 'f'.repeat(64);
  assert.throws(f.compare, /Hook\/init/);
  f.after[2].spec.template.spec.containers[0].image =
    f.before[2].spec.template.spec.containers[0].image;
  f.after.pop();
  assert.throws(f.compare, /Complete pinned resource copy count/);
});
test('selected source controls reject changes inside policy/index beyond exact reviewed addition', (t) => {
  const f = selectedControlFixture(t);
  f.after[3].spec.ingress[0].ports[0].port = 7002;
  assert.throws(f.compare, /Resource copy changed/);
  f.after[3].spec.ingress[0].ports[0].port = 7001;
  f.after[2].spec.template.spec.containers[0].args[0] += '\nunrelated mutation';
  assert.throws(f.compare, /Migration changed/);
});

test('selected source controls bind actual retained305 metadata without converting it to295', () => {
  const root = 'C:/secure/iam-successor-runtime-9a8f130f-20261008-failure31314-baseline01/';
  const manifest = {
    path: root + 'veyviz-staging.manifest.yaml',
    sha256: '06335cad2151f51d911abecd09bdfcd7f3e1049fceafaa7806a379eb0a66393d',
  };
  const hooks = {
    path: root + 'veyviz-staging.hooks.yaml',
    sha256: 'dc2ef833695868e94ed0b5f20ec7813332e407a6b9b5b2ad132f2b12cfcbaae2',
  };
  const text = readFileSync(manifest.path, 'utf8') + '\n---\n' + readFileSync(hooks.path, 'utf8');
  const baselineCopies = {
    manifest: 258,
    hooks: 47,
    total: 305,
    identities: 304,
    resourcesSHA256: resourceHash(text),
  };
  const packet = { hub: { manifest, hooks }, selectedImages: { baselineCopies } };
  assert.equal(reviewedBaselineCopies(packet, text).total, 305);
  packet.selectedImages.baselineCopies = { ...baselineCopies, total: 295 };
  assert.throws(
    () => reviewedBaselineCopies(packet, text),
    /Pinned complete live resource counts\/bodies/,
  );
});

test('selected source controls preserve explicit bootstrap, absent reconciliation and only public KC fields', (t) => {
  const f = selectedControlFixture(t),
    selected = f.selected();
  assert.equal(selected.values.cleanInstall.enabled, true);
  assert.equal(selected.values.keycloakBootstrap.enabled, true);
  assert.equal(selected.values.tenantClientReconcile.enabled, false);
  assert.deepEqual(selected.values.reviewedKeycloakRuntime.pool, {});
  const original = f.packet.selectedImages.preservation.values;
  const publicValues = JSON.parse(readFileSync(original.path, 'utf8'));
  publicValues.cleanInstall.enabled = false;
  f.packet.selectedImages.preservation.values = f.pin(publicValues);
  assert.throws(() => selectedPreservationValues(f.packet), /explicit live value/);
  publicValues.cleanInstall.enabled = true;
  publicValues.tenantClientReconcile.enabled = true;
  f.packet.selectedImages.preservation.values = f.pin(publicValues);
  assert.throws(() => selectedPreservationValues(f.packet), /Absent live reconciliation/);
  publicValues.tenantClientReconcile.enabled = false;
  publicValues.runtimeConfig = { unauthorized: 'fixture' };
  f.packet.selectedImages.preservation.values = f.pin(publicValues);
  assert.throws(() => selectedPreservationValues(f.packet), /fields missing or unapproved/);
});

test('selected source controls reject bootstrap retirement, reconciliation addition and KC pool/checksum deltas', (t) => {
  const f = selectedControlFixture(t);
  const bootstrap = f.after.findIndex((b) => b.metadata.name === 'keycloak-prod-bootstrap');
  const prior = f.after.splice(bootstrap, 1)[0];
  assert.throws(f.compare, /Complete pinned resource copy count/);
  f.after.splice(bootstrap, 0, prior);
  f.after.push({ ...structuredClone(prior), metadata: { name: 'tenant-client-reconcile' } });
  assert.throws(f.compare, /Complete pinned resource copy count/);
  f.after.pop();
  const config = f.after.find((b) => b.metadata.name === 'keycloak-config');
  config.data.KC_DB_POOL_MAX_SIZE = '10';
  assert.throws(f.compare, /Unapproved whole-resource/);
  delete config.data.KC_DB_POOL_MAX_SIZE;
  f.after.find((b) => b.metadata.name === 'keycloak').spec.template.metadata.annotations[
    'checksum.veyviz.com/configmap-keycloak-config'
  ] = 'sha256:' + 'e'.repeat(64);
  assert.throws(f.compare, /Unapproved whole-resource/);
});

test('selected source controls compare distinct changed duplicates as an order-independent transformed multiset', (t) => {
  const f = selectedControlFixture(t);
  f.before[0].spec.template.spec.containers[0].image =
    f.before[2].spec.template.spec.containers[0].image;
  f.before[0].spec.template.spec.initContainers[0].name = 'a';
  f.before[4].spec.template.spec.initContainers[0].name = 'z';
  for (const i of [0, 4]) {
    f.after[i] = structuredClone(f.before[i]);
    f.after[i].spec.template.spec.containers[0].image = f.manifest.records[0].imageRef;
  }
  f.syncBaseline();
  f.after.reverse();
  assert.equal(f.compare().copiesAfter, f.before.length);
});

test('selected source controls keep chart default KC output and require an explicit reviewed override', () => {
  const code = readFileSync(
    new URL(
      '../../deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
      import.meta.url,
    ),
    'utf8',
  );
  assert.match(code, /\$reviewedKC := \.Values\.reviewedKeycloakRuntime \| default dict/);
  assert.match(
    code,
    /\{\{- else \}\}\s+KC_DB_POOL_INITIAL_SIZE: '1'\s+KC_DB_POOL_MAX_SIZE: '10'\s+KC_DB_POOL_MIN_SIZE: '1'/,
  );
  assert.match(
    code,
    /required "Reviewed live Keycloak checksum is required" \$reviewedKC.checksum/,
  );
  assert.match(
    code,
    /else \}\}sha256:c4d9604974f25dc1cac2c7640221815ea5a4cc1b8d625c21afcfed2139e6fe1d\{\{ end/,
  );
  assert.match(code, /runtimeBundle.profile "cost-cell"/);
  const checker = readFileSync(
    new URL('./assert-reviewed-runtime-custody.mjs', import.meta.url),
    'utf8',
  );
  assert.match(
    checker,
    /assert\(\s*JSON\.parse\(readPin\(packet\.hub\.values\)\)\.keycloakBootstrap\?\.enabled === false,/,
  );
  assert.match(
    checker,
    /Preserved initialized Keycloak bootstrap hook execution is not admitted; lane held/,
  );
});

// Synthetic typed-guard fixture only: it never calls the collector or qualifies initialized auth.
function bootstrapRetirementFixture(t) {
  const f = selectedControlFixture(t);
  f.before.push(
    ...Array.from({ length: 10 }, (_, i) => ({
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: `retirement-fixture-${i}` },
      data: { synthetic: 'true' },
    })),
  );
  const key = (body) =>
    `${body.apiVersion}/${body.kind}/${body.metadata.namespace ?? ''}/${body.metadata.name}`;
  const missing = retiredBootstrapKeys.filter((k) => !f.before.some((body) => key(body) === k));
  for (const [i, name] of missing.entries()) {
    const parts = name.split('/'),
      version = parts.length === 5 ? parts.slice(0, 2).join('/') : parts[0];
    const kind = parts.length === 5 ? parts[2] : parts[1];
    const body = { apiVersion: version, kind, metadata: { name: parts.at(-1) } };
    if (kind === 'Job') {
      body.metadata.annotations = { 'helm.sh/hook': 'post-install,post-upgrade' };
      body.spec = {
        template: {
          spec: {
            containers: [
              { name: 'bootstrap', image: f.before[2].spec.template.spec.containers[0].image },
            ],
          },
        },
      };
    }
    f.before[9 + i] = body;
  }
  const jobNames = retiredBootstrapKeys
    .filter((k) => k.startsWith('batch/v1/Job/'))
    .map((k) => k.split('/').at(-1));
  for (const job of f.before.filter(
    (body) => body.kind === 'Job' && jobNames.includes(body.metadata.name),
  )) {
    const realm =
      job.metadata.name === 'keycloak-prod-bootstrap'
        ? 'kgf-studio'
        : job.metadata.name.slice('keycloak-prod-bootstrap-'.length);
    const env = {
      KEYCLOAK_REALM: realm,
      KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME: realm + '-admin',
      KEYCLOAK_BOOTSTRAP_VIEWER_USERNAME: realm + '-viewer',
      MOBILE_API_V1_ENABLED: realm === 'kgf-studio' ? 'true' : 'false',
    };
    if (realm === 'kgf-studio')
      Object.assign(env, {
        KEYCLOAK_BOOTSTRAP_SHARED_VIEWER_USERNAMES: 'unit-shared-viewer',
        KEYCLOAK_BOOTSTRAP_LNPR_DENIED_USERNAME: 'unit-denied-viewer',
      });
    job.spec.template.spec.containers[0].env = Object.entries(env).map(([name, value]) => ({
      name,
      value,
    }));
  }
  f.before.find((body) => body.kind === 'SecretProviderClass').spec = {
    parameters: { secrets: '[]' },
  };
  f.before[18] = {
    apiVersion: 'networking.k8s.io/v1',
    kind: 'Ingress',
    metadata: { name: 'keycloak-admin-tailscale' },
    spec: { rules: [{ host: 'unit-only.ts.net' }] },
  };
  f.before[19] = {
    apiVersion: 'secrets-store.csi.x-k8s.io/v1',
    kind: 'SecretProviderClass',
    metadata: { name: 'unit-admin-bindings' },
    spec: {
      parameters: {
        secrets: JSON.stringify(
          ['KEYCLOAK_ADMIN', 'KEYCLOAK_ADMIN_PASSWORD'].map((key) => ({
            path: key,
            resourceName:
              'projects/veyviz-staging/secrets/veyviz-staging-premium-cell-' +
              key.toLowerCase() +
              '/versions/latest',
          })),
        ),
      },
    },
  };
  f.syncBaseline = () => {
    const hooks = f.before.filter(
      (body) => body.kind === 'Job' && jobNames.includes(body.metadata.name),
    );
    const manifest = f.before.filter((body) => !hooks.includes(body));
    f.packet.hub.manifest = f.pin(f.text(manifest));
    f.packet.hub.hooks = f.pin(f.text(hooks));
    f.packet.selectedImages.baselineCopies = {
      manifest: manifest.length,
      hooks: hooks.length,
      total: f.before.length,
      identities: new Set(resources(f.text(f.before)).map(([k]) => k)).size,
      resourcesSHA256: resourceHash(f.text(f.before)),
    };
  };
  const migration = structuredClone(f.after[2]),
    policy = structuredClone(f.after[3]);
  const next = structuredClone(f.before).filter(
    (body) => !retiredBootstrapKeys.includes(key(body)),
  );
  for (const body of next)
    if (
      body.kind === 'Deployment' &&
      ['alerts-service', 'watchlist-service'].includes(body.metadata.name)
    )
      body.spec.template.spec.containers[0].image = f.manifest.records.find(
        (r) => r.key === body.metadata.name,
      ).imageRef;
  next[next.findIndex((body) => body.metadata.name === 'mongodb-index-migrations')] = migration;
  next[next.findIndex((body) => body.metadata.name === 'alerts-ingress-boundary')] = policy;
  f.after.splice(0, f.after.length, ...next);
  f.syncBaseline();
  Object.assign(f.packet, {
    project: 'veyviz-staging',
    namespace: 'veyviz-staging',
    release: 'veyviz-staging',
  });
  f.packet.hub.revision = 141;
  Object.assign(f.packet.tailscale, { revision: 99, manifest: f.pin(''), hooks: f.pin('') });
  const booleans = JSON.parse(
    readFileSync(f.packet.selectedImages.preservation.values.path, 'utf8'),
  );
  booleans.keycloakBootstrap.enabled = false;
  f.packet.selectedImages.preservation.values = f.pin(booleans);
  const list = (items) => ({
    apiVersion: 'v1',
    kind: 'List',
    metadata: { resourceVersion: '1' },
    items: items.map((item) => ({
      apiVersion: item.kind === 'Job' ? 'batch/v1' : item.kind === 'Deployment' ? 'apps/v1' : 'v1',
      ...item,
    })),
  });
  const observation = {
    sourceControlOnly: true,
    kind: 'fresh-helm-auth-hook-retirement-observation-v1',
    completed: true,
    atUtc: new Date().toISOString(),
    finishedUtc: new Date().toISOString(),
    leaseReleased: true,
    remainingOwnedChildren: [],
    project: f.packet.project,
    namespace: f.packet.namespace,
    cluster: 'veyviz-staging-gke-asia-south1',
    context: 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1',
    mutations: 0,
    masterLogins: 0,
    humanLoginFlows: 0,
    commands: [
      {
        stem: 'synthetic-unit-only',
        pid: 1,
        birthUtc: new Date().toISOString(),
        exitCode: 0,
        independentlyAbsent: true,
      },
    ],
    children: [{ pid: 1, birthUtc: new Date().toISOString() }],
    initializedAuthQualified: false,
    accepted: false,
    captures: [
      ['veyviz-staging', f.packet.hub],
      ['tailscale-operator', f.packet.tailscale],
    ].map(([release, scope]) => {
      const history = f.pin([{ revision: scope.revision, status: 'deployed' }]),
        namespace = release === 'veyviz-staging' ? 'veyviz-staging' : 'tailscale';
      return {
        release,
        namespace,
        revision: scope.revision,
        pins: {
          values: scope.values,
          manifest: scope.manifest,
          hooks: scope.hooks,
          history,
          endHistory: history,
          status: f.pin({
            name: release,
            namespace,
            version: scope.revision,
            info: { status: 'deployed' },
          }),
        },
      };
    }),
    native: { jobs: f.pin(list([])), pods: f.pin(list([])), workloads: f.pin(list([])) },
  };
  f.packet.selectedImages.bootstrapRetirement = {
    schema: 1,
    kind: 'reviewed-keycloak-bootstrap-seven-retirement',
    rootReviewed: true,
    expiresAt: '2099-01-01T00:00:00Z',
    baseline: {
      values: f.packet.hub.values,
      manifest: f.packet.hub.manifest,
      hooks: f.packet.hub.hooks,
    },
    retirements: retiredBootstrapKeys.map((k) => ({
      key: k,
      copies: 1,
      bodySHA256: [f.bodyHash(f.before.find((body) => key(body) === k))],
    })),
  };
  let owner;
  const syncObservation = () => {
    f.packet.selectedImages.bootstrapRetirement.nativeObservation = f.pin(observation);
    owner?.syncOwnerEvidence();
  };
  syncObservation();
  owner = initializedOwnerFixture(f, observation);
  return { ...f, observation, list, syncObservation, ...owner };
}

function initializedOwnerFixture(f, capture) {
  const preparation =
    'E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/resume-20261008/release-auth-hook-observation01/';
  const filePin = (target) => ({
    path: target,
    sha256: crypto.createHash('sha256').update(readFileSync(target)).digest('hex'),
  });
  const reader = filePin(preparation + 'initialized-auth-read01.cjs');
  const privateDirectory = path.join(f.packet.chart.path, 'private-native-responses');
  mkdirSync(privateDirectory);
  capture.privateAcl = { directory: privateDirectory, protected: true };
  const priorAccounting = filePin(preparation + 'accounting-review01.json');
  const admission = {
    sourceControlOnly: true,
    kind: 'purpose-bounded-current-keycloak-owner-observation-admission-v1',
    rootReviewed: true,
    maxAdminTokenExchangeAttempts: 1,
    maxGets: 96,
    numericRemainingAuthority: 'unknown',
    observerQualification: 'retained-read-observer-only',
    realms: ['bhive-workspace', 'kgf-studio', 'pukalakkatt-builders', 'sparemate'],
    accountingReview: priorAccounting,
    originalReader: filePin(
      'E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/iam-successor-runtime-20261008/final-current-GDC-realm04-readonly.cjs',
    ),
    privateDirectory,
    credentialSource: {
      kind: 'native-staging-secret-manager-bindings',
      usernameResource:
        'projects/veyviz-staging/secrets/veyviz-staging-premium-cell-keycloak_admin/versions/latest',
      passwordResource:
        'projects/veyviz-staging/secrets/veyviz-staging-premium-cell-keycloak_admin_password/versions/latest',
    },
  };
  const ownerResult = {
    sourceControlOnly: true,
    kind: 'current-keycloak-initialized-owner-presence-observation-v1',
    atUtc: new Date().toISOString(),
    finishedUtc: new Date().toISOString(),
    observer: {
      ...filePin('E:/vw/veyviz-mobile-app-v2/services/iam/dist/clients/keycloak-admin.service.js'),
      qualification: 'retained-read-observer-only',
      releaseRuntimeEquivalenceClaimed: false,
    },
    priorAccounting,
    numericRemainingAuthority: 'unknown',
    adminTokenExchangeAttempts: 1,
    adminTokenExchangesSucceeded: 1,
    tokenExchangeIsGenuineAuthEffect: true,
    adminSessionCleanup:
      'No token persisted or revocation write; ordinary expiry requires root admission',
    gets: 0,
    readOnlyGets: [],
    ownerConfigurationWrites: 0,
    retries: 0,
    secretReads: 0,
    humanSignIns: 0,
    tokenPayloadPersisted: false,
    secretsPrinted: false,
    configuredRealms: admission.realms,
    configuredStatePresent: true,
    humanCredentialsValidated: false,
    completed: true,
    accepted: false,
    credentialEnvironmentRestored: true,
    realms: [],
  };
  const rawBodies = [];
  const get = (route, value) => {
    const ordinal = rawBodies.length + 1,
      file = path.join(
        privateDirectory,
        'initialized-auth-read01-' + String(ordinal).padStart(3, '0') + '.json',
      );
    writeFileSync(file, JSON.stringify(value));
    const record = {
      ordinal,
      pathHash: crypto
        .createHash('sha256')
        .update('/keycloak/admin/' + route)
        .digest('hex'),
      status: 200,
      body: { ...filePin(file), bytes: readFileSync(file).length },
    };
    ownerResult.readOnlyGets.push(record);
    rawBodies.push({ route, value, record });
  };
  // Match the genuine reader's original YAML order, including mobile/shared/denied identities and email fallback.
  const names = retiredBootstrapKeys
    .filter((k) => k.startsWith('batch/v1/Job/'))
    .map((k) => k.split('/').at(-1));
  for (const job of f.before.filter(
    (body) => body.kind === 'Job' && names.includes(body.metadata.name),
  )) {
    const env = Object.fromEntries(
        job.spec.template.spec.containers[0].env.map((row) => [row.name, row.value]),
      ),
      realm = env.KEYCLOAK_REALM,
      prefix = 'realms/' + realm;
    const summary = { realm, enabled: true, clients: [], roles: [], configuredUsers: 0 };
    get(prefix, { realm, enabled: true });
    for (const id of [
      'hub-api',
      'hub-bridge',
      'hub-web',
      ...(env.MOBILE_API_V1_ENABLED === 'true' ? ['hub-mobile'] : []),
      'hub-e2e',
      'hub-mobile-native-direct',
    ]) {
      get(prefix + '/clients?' + new URLSearchParams({ clientId: id }), [
        { clientId: id, enabled: true },
      ]);
      summary.clients.push({ clientId: id, present: true, enabled: true });
    }
    for (const name of ['admin', 'viewer']) {
      get(prefix + '/roles/' + name, { name });
      summary.roles.push({ name, present: true });
    }
    const users = [
      { name: env.KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME, role: 'admin' },
      { name: env.KEYCLOAK_BOOTSTRAP_VIEWER_USERNAME, role: 'viewer' },
      ...String(env.KEYCLOAK_BOOTSTRAP_SHARED_VIEWER_USERNAMES || '')
        .split(',')
        .filter(Boolean)
        .map((name) => ({ name, role: 'viewer' })),
    ];
    if (env.KEYCLOAK_BOOTSTRAP_LNPR_DENIED_USERNAME)
      users.push({ name: env.KEYCLOAK_BOOTSTRAP_LNPR_DENIED_USERNAME, role: 'viewer' });
    for (const [index, user] of users.entries()) {
      const id = realm + '-unit-user-' + index,
        fallback = realm === 'kgf-studio' && index === 1;
      get(
        prefix + '/users?' + new URLSearchParams({ username: user.name, exact: 'true', max: '2' }),
        fallback ? [] : [{ username: user.name, enabled: true, id }],
      );
      if (fallback)
        get(
          prefix +
            '/users?' +
            new URLSearchParams({ email: user.name + '@veyviz.com', exact: 'true', max: '2' }),
          [{ email: user.name + '@veyviz.com', enabled: true, id }],
        );
      get(prefix + '/users/' + id + '/role-mappings/realm', [{ name: user.role }]);
      summary.configuredUsers++;
    }
    ownerResult.realms.push(summary);
  }
  ownerResult.gets = rawBodies.length;
  const attempt = {
    sourceControlOnly: true,
    kind: 'one-new-purpose-master-exchange-attempt',
    atUtc: ownerResult.atUtc,
    attempt: 1,
    numericRemainingAuthority: 'unknown',
    noUnusedBudgetClaim: true,
    priorAccounting,
  };
  const owningLauncher = f.pin('// Synthetic non-executable launcher custody fixture.');
  const closure = {
    sourceControlOnly: true,
    kind: 'root-independent-initialized-auth-observer-process-handback-v1',
    checkedAtUtc: new Date().toISOString(),
    recordedObserverVectorComplete: true,
    historicalDescendantCensusComplete: false,
    owningLauncherAbsent: true,
    physicalMutexAcquired: true,
    resourceHandbackQualified: true,
    postTerminalResidualChildCount: 0,
    observedExactIdentities: [
      {
        pid: 1,
        kernelBirthUtc: ownerResult.atUtc,
        resolvedImagePath: path.resolve(process.execPath),
        currentAbsent: true,
      },
    ],
  };
  const syncOwnerEvidence = () => {
    const native = (f.packet.selectedImages.bootstrapRetirement.nativeObservation = f.pin(capture));
    admission.capture = native;
    admission.independentClosure = f.pin({
      sourceControlOnly: true,
      kind: 'independent-auth-hook-readonly-child-closure',
      source: native,
      atUtc: new Date().toISOString(),
      accepted: false,
      mutations: 0,
      children: capture.children.map((row) => ({ ...row, sameBirthPresent: false })),
      originalChildrenAbsent: true,
      mutexIndependentlyUnheld: true,
    });
    ownerResult.capture = native;
    ownerResult.admission = f.pin(admission);
    attempt.admission = ownerResult.admission;
    const result = f.pin(ownerResult),
      attemptPin = f.pin(attempt);
    Object.assign(closure, {
      resultPath: result.path,
      resultSha256: result.sha256,
      attemptJournalPath: attemptPin.path,
      attemptJournalSha256: attemptPin.sha256,
      owningLauncherPath: owningLauncher.path,
      owningLauncherSha256: owningLauncher.sha256,
      reader,
      admission: ownerResult.admission,
      capture: native,
    });
    f.packet.selectedImages.bootstrapRetirement.initializedAuthObservation = {
      result,
      reader,
      attempt: attemptPin,
      owningLauncher,
      independentClosure: f.pin(closure),
    };
  };
  const repinRaw = (row) => {
    writeFileSync(row.record.body.path, JSON.stringify(row.value));
    Object.assign(row.record.body, filePin(row.record.body.path), {
      bytes: readFileSync(row.record.body.path).length,
    });
  };
  syncOwnerEvidence();
  return {
    ownerResult,
    ownerAdmission: admission,
    ownerAttempt: attempt,
    ownerClosure: closure,
    rawBodies,
    syncOwnerEvidence,
    repinRaw,
  };
}

test('selected source controls contain recursive cleanup within real task-owned temp directories', (t) => {
  const directory = makeSelectedControlDirectory('selected-source-control-');
  t.after(() => {
    if (ownedSelectedControlPaths.has(directory)) cleanupSelectedControlDirectory(directory);
  });
  assert.throws(() => cleanupSelectedControlDirectory(tmpdir()), /task-owned real temp child/);
  assert.throws(
    () => cleanupSelectedControlDirectory(path.join(directory, '..')),
    /task-owned real temp child/,
  );
  cleanupSelectedControlDirectory(directory);
  assert.throws(() => cleanupSelectedControlDirectory(directory), /task-owned real temp child/);
});

test('selected source controls refuse recursive cleanup after owned temp path becomes a junction', (t) => {
  const target = makeSelectedControlDirectory('selected-source-control-');
  const alias = makeSelectedControlDirectory('selected-resume-source-control-');
  cleanupSelectedControlDirectory(alias);
  t.after(() => {
    if (existsSync(alias)) unlinkSync(alias);
    ownedSelectedControlPaths.delete(alias);
    cleanupSelectedControlDirectory(target);
  });
  symlinkSync(target, alias, process.platform === 'win32' ? 'junction' : 'dir');
  ownedSelectedControlPaths.add(alias); // Simulate drift after this task allocated the exact path.
  assert.throws(() => cleanupSelectedControlDirectory(alias), /reparse\/path drift/);
  assert(lstatSync(target).isDirectory());
});

test('selected source controls permit only the typed seven-body305-to298 retirement', (t) => {
  const f = bootstrapRetirementFixture(t),
    result = f.compare();
  assert.equal(result.copiesBefore, 305);
  assert.equal(result.copiesAfter, 298);
  assert.deepEqual(result.retiredKeys, retiredBootstrapKeys);
  assert.equal(f.selected().values.cleanInstall.enabled, true);
  assert.equal(f.selected().values.keycloakBootstrap.enabled, false);
  assert.equal(f.selected().values.tenantClientReconcile.enabled, false);
  assert.equal(f.observation.initializedAuthQualified, false);
  assert.deepEqual(assertInitializedAuthObservation(f.packet, f.observation), {
    configuredStatePresent: true,
    accepted: false,
    humanCredentialsValidated: false,
  });
});

test('frozen initialized owner reader refuses unrepresented transport rewrites', (t) => {
  const f = bootstrapRetirementFixture(t);
  f.ownerAdmission.transport = { kind: 'owned-keycloak-service-loopback-transport-v1' };
  f.ownerResult.transport = f.ownerAdmission.transport;
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /Frozen reader cannot qualify/);
});

function loopbackTransportFixture(t) {
  // Typed guard fixture only: synthetic Service/PID data never qualifies live state.
  const dir = mkdtempSync(path.join(tmpdir(), 'loopback-transport-control-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let next = 0;
  const filePin = (file) => ({
    path: file,
    sha256: crypto.createHash('sha256').update(readFileSync(file)).digest('hex'),
  });
  const pin = (value) => {
    const file = path.join(dir, `${next++}.json`);
    writeFileSync(file, JSON.stringify(value));
    return filePin(file);
  };
  const root =
    'E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/resume-20261010/unsigned-runtime/';
  const custody = {
    reader: filePin(root + 'initialized-auth-loopback01.cjs'),
    owningLauncher: filePin(root + 'invoke-loopback-owner-v2.ps1'),
  };
  const now = new Date().toISOString(),
    uid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const service = {
    name: 'keycloak',
    namespace: 'veyviz-staging',
    port: 8080,
    uid,
    native: pin({
      sourceControlOnly: true,
      metadata: { name: 'keycloak', namespace: 'veyviz-staging', uid },
      spec: { ports: [{ port: 8080 }] },
    }),
  };
  const transport = {
    kind: 'owned-keycloak-service-loopback-transport-v1',
    project: 'veyviz-staging',
    context: 'gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1',
    namespace: 'veyviz-staging',
    logicalOrigin: 'https://control.ts.net',
    actualOrigin: 'http://127.0.0.1:18080',
    privateTlsRouteQualified: false,
    service,
    launcher: custody.owningLauncher,
    kubeconfig: filePin(
      'C:/secure/iam-audit-selected-runtime-20261008-baseline05/staging-adc.kubeconfig.json',
    ),
  };
  const startup = {
    sourceControlOnly: true,
    kind: 'owned-keycloak-loopback-startup-v1',
    preexistingListener: false,
    ready: true,
    readyUtc: now,
    resourceMutations: 0,
    actualOrigin: transport.actualOrigin,
    service,
    launcher: transport.launcher,
    kubeconfig: transport.kubeconfig,
    bridge: { pid: 1, birthUtc: now },
  };
  const admission = {
      sourceControlOnly: true,
      baseURL: 'https://control.ts.net/keycloak',
      transport,
    },
    result = {
      sourceControlOnly: true,
      atUtc: now,
      finishedUtc: now,
      transport,
      privateTlsRouteQualified: false,
      capture: pin('synthetic capture'),
    };
  const identity = { pid: 1, kernelBirthUtc: now, resolvedImagePath: process.execPath };
  const terminal = {
    sourceControlOnly: true,
    kind: 'owned-keycloak-loopback-owner-terminal-v1',
    completed: true,
    ownerExitCode: 0,
    resourceMutations: 0,
    listenerAbsent: true,
    physicalLeaseReleased: true,
    postTerminalResidualChildCount: 0,
    startedUtc: now,
    finishedUtc: now,
    observedExactIdentities: [identity],
    owningLauncherIdentity: { ...identity, pid: 2 },
  };
  const independent = {
    sourceControlOnly: true,
    kind: 'independent-owned-loopback-transport-closure-v1',
    listenerAbsent: true,
    physicalMutexAcquired: true,
    allRecordedBirthsAbsent: true,
    resourceMutations: 0,
    checkedAtUtc: now,
    identities: [identity, { ...identity, pid: 2 }].map((row) => ({ ...row, currentAbsent: true })),
  };
  const sync = () => {
    transport.startup = pin(startup);
    result.admission = pin(admission);
    Object.assign(terminal, {
      reader: custody.reader,
      launcher: custody.owningLauncher,
      capture: result.capture,
      admission: result.admission,
      startup: transport.startup,
    });
    custody.transportTerminal = pin(terminal);
    independent.terminal = custody.transportTerminal;
    custody.transportClosure = pin(independent);
  };
  sync();
  return { custody, result, admission, transport, startup, terminal, independent, sync, pin };
}

test('loopback initialized owner controls require exact source, transport and independent closure', (t) => {
  const f = loopbackTransportFixture(t);
  assert.doesNotThrow(() => assertLoopbackAuthTransport(f.custody, f.result, f.admission));
  const cases = [
    () => {
      f.transport.actualOrigin = 'http://127.0.0.1:18081';
    },
    () => {
      f.transport.service.name = 'api-gateway-core';
    },
    () => {
      f.transport.service.port = 3001;
    },
    () => {
      f.transport.privateTlsRouteQualified = true;
    },
    () => {
      f.startup.preexistingListener = true;
    },
    () => {
      f.startup.readyUtc = '2020-01-01T00:00:00Z';
    },
    () => {
      f.terminal.listenerAbsent = false;
    },
    () => {
      f.terminal.finishedUtc = '2020-01-01T00:00:00Z';
    },
    () => {
      f.independent.identities[0].currentAbsent = false;
    },
    () => {
      f.independent.physicalMutexAcquired = false;
    },
    () => {
      f.independent.identities.pop();
    },
    () => {
      f.custody.owningLauncher = { ...f.custody.owningLauncher, sha256: '0'.repeat(64) };
    },
  ];
  for (const mutate of cases) {
    const row = loopbackTransportFixture(t);
    const saved = f;
    Object.assign(f, row);
    mutate();
    f.sync();
    assert.throws(() => assertLoopbackAuthTransport(f.custody, f.result, f.admission));
    Object.assign(f, saved);
  }
});

test('initialized owner response names bind the exact pinned native reader', () => {
  const root =
    'E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/resume-20261010/unsigned-runtime/';
  const filePin = (file) => ({
    sha256: crypto.createHash('sha256').update(readFileSync(file)).digest('hex'),
  });
  const direct = filePin(
    'E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/resume-20261008/release-auth-hook-observation01/initialized-auth-read01.cjs',
  );
  const loopback = filePin(root + 'initialized-auth-loopback01.cjs');
  assert.equal(initializedAuthBodyName(direct.sha256, 1), 'initialized-auth-read01-001.json');
  assert.equal(
    initializedAuthBodyName(loopback.sha256, 58),
    'initialized-auth-loopback01-058.json',
  );
  assert.throws(() => initializedAuthBodyName('0'.repeat(64), 1));
  assert.throws(() => initializedAuthBodyName(loopback.sha256, 97));
});

test('loopback closure preserves exact birth precision across native JSON serialization', (t) => {
  const f = loopbackTransportFixture(t);
  const precise = f.startup.bridge.birthUtc.replace(/\.\d+Z$/, '.1234560Z');
  f.startup.bridge.birthUtc = precise;
  f.terminal.observedExactIdentities[0].kernelBirthUtc = precise;
  f.independent.identities[0].kernelBirthUtc = precise.replace('.1234560Z', '.123456Z');
  f.sync();
  f.independent.terminal = {
    sha256: f.custody.transportTerminal.sha256,
    path: f.custody.transportTerminal.path,
  };
  f.custody.transportClosure = f.pin(f.independent);
  assert.doesNotThrow(() => assertLoopbackAuthTransport(f.custody, f.result, f.admission));
  f.independent.identities[0].kernelBirthUtc = precise.replace('.1234560Z', '.1234561Z');
  f.custody.transportClosure = f.pin(f.independent);
  assert.throws(
    () => assertLoopbackAuthTransport(f.custody, f.result, f.admission),
    /identity vector changed/,
  );
});

test('initialized owner controls do not borrow projected acceptance or initialization flags', (t) => {
  const f = bootstrapRetirementFixture(t);
  for (const [object, key] of [
    [f.observation, 'initializedAuthQualified'],
    [f.observation, 'accepted'],
    [f.ownerResult, 'accepted'],
    [f.ownerResult, 'humanCredentialsValidated'],
  ]) {
    object[key] = true;
    f.syncOwnerEvidence();
    assert.throws(() => assertBootstrapRetirement(f.packet), /must not be relabeled/);
    object[key] = false;
  }
  f.ownerResult.configuredStatePresent = false;
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /Complete configured-owner/);
});

test('initialized owner controls require exact durable one-exchange zero-write accounting', (t) => {
  const f = bootstrapRetirementFixture(t);
  for (const [key, bad] of [
    ['adminTokenExchangeAttempts', 2],
    ['adminTokenExchangesSucceeded', 0],
    ['ownerConfigurationWrites', 1],
    ['retries', 1],
    ['secretReads', 1],
    ['humanSignIns', 1],
    ['tokenPayloadPersisted', true],
    ['credentialEnvironmentRestored', false],
  ]) {
    const saved = f.ownerResult[key];
    f.ownerResult[key] = bad;
    f.syncOwnerEvidence();
    assert.throws(() => assertBootstrapRetirement(f.packet), /one-exchange\/zero-write/);
    f.ownerResult[key] = saved;
  }
  f.ownerAttempt.attempt = 0;
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /Durable before-dispatch/);
  f.ownerAttempt.attempt = 1;
  f.ownerAttempt.priorAccounting = f.pin({ falseUnusedAllowance: 1 });
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /Attempt journal accounting changed/);
});

test('initialized owner controls bind original accounting and independent birth/lease closure', (t) => {
  const f = bootstrapRetirementFixture(t);
  f.ownerClosure.observedExactIdentities[0].resolvedImagePath = null;
  f.syncOwnerEvidence();
  assertBootstrapRetirement(f.packet);
  f.ownerClosure.historicalDescendantCensusComplete = true;
  f.syncOwnerEvidence();
  assert.throws(
    () => assertBootstrapRetirement(f.packet),
    /Independent owner read closure missing/,
  );
  f.ownerClosure.historicalDescendantCensusComplete = false;
  for (const key of [
    'recordedObserverVectorComplete',
    'owningLauncherAbsent',
    'physicalMutexAcquired',
    'resourceHandbackQualified',
  ]) {
    f.ownerClosure[key] = false;
    f.syncOwnerEvidence();
    assert.throws(
      () => assertBootstrapRetirement(f.packet),
      /Independent owner read closure missing/,
    );
    f.ownerClosure[key] = true;
  }
  f.ownerClosure.observedExactIdentities[0].currentAbsent = false;
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /exact-birth child closure/);
  f.ownerClosure.observedExactIdentities[0].currentAbsent = true;
  f.ownerAdmission.accountingReview = f.pin({
    kind: 'bounded-master-auth-attempt-accounting-source-review',
    numericRemainingAuthority: 'unknown',
  });
  f.ownerResult.priorAccounting = f.ownerAdmission.accountingReview;
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /Bounded prior attempt accounting/);
});

test('initialized owner controls reparse every configured realm/client/role/user/membership GET', (t) => {
  const f = bootstrapRetirementFixture(t);
  const changes = [
    [
      (row) => row.route === 'realms/kgf-studio',
      { realm: 'kgf-studio', enabled: false },
      /Configured realm missing/,
    ],
    [
      (row) => row.route.endsWith('clients?clientId=hub-mobile'),
      [{ clientId: 'hub-mobile', enabled: false }],
      /Exact configured client/,
    ],
    [(row) => row.route.endsWith('/roles/admin'), { name: 'viewer' }, /Configured realm role/],
    [
      (row) => row.route.includes('users?username=') && row.value.length,
      [{ username: 'unconfigured', enabled: true, id: 'unit-wrong' }],
      /Configured username differs/,
    ],
    [
      (row) => row.route.includes('users?email='),
      [{ email: 'wrong@veyviz.com', enabled: true, id: 'unit-wrong' }],
      /Configured email fallback/,
    ],
    [
      (row) => row.route.endsWith('/role-mappings/realm'),
      [{ name: 'wrong' }],
      /Configured user realm membership/,
    ],
  ];
  for (const [predicate, wrong, expected] of changes) {
    const row = f.rawBodies.find(predicate),
      saved = row.value;
    assert(row, 'Synthetic graph fixture must reach branch');
    row.value = wrong;
    f.repinRaw(row);
    f.syncOwnerEvidence();
    assert.throws(() => assertBootstrapRetirement(f.packet), expected);
    row.value = saved;
    f.repinRaw(row);
  }
  f.syncOwnerEvidence();
  assertBootstrapRetirement(f.packet);
});

test('initialized owner controls reject missing/extra/reordered/wrong-path GETs and summary-only success', (t) => {
  const f = bootstrapRetirementFixture(t),
    records = f.ownerResult.readOnlyGets;
  records[0].pathHash = 'e'.repeat(64);
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /exact path differs/);
  records[0].pathHash = crypto
    .createHash('sha256')
    .update('/keycloak/admin/' + f.rawBodies[0].route)
    .digest('hex');
  [records[0], records[1]] = [records[1], records[0]];
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /ordinal\/status\/exact path/);
  [records[0], records[1]] = [records[1], records[0]];
  const last = records.pop();
  f.ownerResult.gets--;
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /exact path differs/);
  records.push(last, { ...last });
  f.ownerResult.gets += 2;
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /Unexpected extra native GET/);
  records.pop();
  f.ownerResult.gets--;
  f.ownerResult.realms[0].configuredUsers = 99;
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /Projected owner summary differs/);
});

test('initialized owner controls bind fresh native status/capture/secret bridge and private response bytes', (t) => {
  const f = bootstrapRetirementFixture(t),
    status = f.observation.captures[0].pins.status;
  f.observation.captures[0].pins.status = f.pin({
    name: 'veyviz-staging',
    namespace: 'veyviz-staging',
    version: 140,
    info: { status: 'deployed' },
  });
  f.syncObservation();
  assert.throws(() => assertBootstrapRetirement(f.packet), /Helm status\/revision/);
  f.observation.captures[0].pins.status = status;
  f.ownerAdmission.credentialSource.usernameResource =
    'projects/veyviz-staging/secrets/unrelated/versions/latest';
  f.syncObservation();
  assert.throws(() => assertBootstrapRetirement(f.packet), /native secret binding/);
  f.ownerAdmission.credentialSource.usernameResource =
    'projects/veyviz-staging/secrets/veyviz-staging-premium-cell-keycloak_admin/versions/latest';
  f.ownerResult.readOnlyGets[0].body.bytes++;
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /raw GET body bound/);
  f.ownerResult.readOnlyGets[0].body.bytes--;
  f.ownerResult.readOnlyGets[0].body.sha256 = 'e'.repeat(64);
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /Runtime custody input pin changed/);
});

test('observed owner closure controls refuse missing real kernel birth and duplicate exact identities', (t) => {
  const f = bootstrapRetirementFixture(t),
    identity = f.ownerClosure.observedExactIdentities[0];
  identity.birthUtc = identity.kernelBirthUtc;
  delete identity.kernelBirthUtc;
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /exact-birth child closure incomplete/);
  identity.kernelBirthUtc = identity.birthUtc;
  delete identity.birthUtc;
  f.ownerClosure.observedExactIdentities.push({ ...identity });
  f.syncOwnerEvidence();
  assert.throws(() => assertBootstrapRetirement(f.packet), /exact-birth child closure incomplete/);
});

test('observed owner closure controls refuse residual children without inventing executable paths', (t) => {
  const f = bootstrapRetirementFixture(t);
  f.ownerClosure.observedExactIdentities[0].resolvedImagePath = null;
  f.syncOwnerEvidence();
  assertBootstrapRetirement(f.packet);
  f.ownerClosure.postTerminalResidualChildCount = 1;
  f.syncOwnerEvidence();
  assert.throws(
    () => assertBootstrapRetirement(f.packet),
    /Independent owner read closure missing/,
  );
  delete f.ownerClosure.postTerminalResidualChildCount;
  f.syncOwnerEvidence();
  assert.throws(
    () => assertBootstrapRetirement(f.packet),
    /Independent owner read closure missing/,
  );
});

test('observed owner closure controls refuse disconnected real source/result/admission chain', (t) => {
  const f = bootstrapRetirementFixture(t),
    custody = f.packet.selectedImages.bootstrapRetirement.initializedAuthObservation;
  const closure = JSON.parse(readFileSync(custody.independentClosure.path, 'utf8'));
  closure.capture = f.pin({ sourceControlOnly: true, wrongCapture: true });
  custody.independentClosure = f.pin(closure);
  assert.throws(
    () => assertBootstrapRetirement(f.packet),
    /Owner closure input\/source binding changed/,
  );
  f.syncOwnerEvidence();
  const fresh = f.packet.selectedImages.bootstrapRetirement.initializedAuthObservation;
  const disconnected = JSON.parse(readFileSync(fresh.independentClosure.path, 'utf8'));
  disconnected.resultSha256 = 'e'.repeat(64);
  fresh.independentClosure = f.pin(disconnected);
  assert.throws(
    () => assertBootstrapRetirement(f.packet),
    /Owner closure result\/attempt\/launcher pin changed/,
  );
});

test('selected source controls refuse wrong seven, missing native and missing initialized-auth qualification', (t) => {
  const f = bootstrapRetirementFixture(t),
    admission = f.packet.selectedImages.bootstrapRetirement;
  admission.retirements[0].key = 'v1/ServiceAccount//unrelated';
  assert.throws(() => assertBootstrapRetirement(f.packet), /Only exact seven/);
  admission.retirements[0].key = retiredBootstrapKeys[0];
  const body = admission.retirements[0].bodySHA256[0];
  admission.retirements[0].bodySHA256[0] = 'f'.repeat(64);
  assert.throws(() => assertBootstrapRetirement(f.packet), /Only exact seven/);
  admission.retirements[0].bodySHA256[0] = body;
  const jobs = f.observation.native.jobs;
  delete f.observation.native.jobs;
  f.syncObservation();
  assert.throws(() => assertBootstrapRetirement(f.packet), /Runtime custody input pin missing/);
  f.observation.native.jobs = jobs;
  f.syncObservation();
  delete admission.initializedAuthObservation;
  assert.throws(
    () => assertBootstrapRetirement(f.packet),
    /Separate initialized-auth observation pins missing/,
  );
});

test('selected source controls refuse existing hook jobs/pods, dependencies and extra auth/resource effects', (t) => {
  const f = bootstrapRetirementFixture(t),
    jobs = f.observation.native.jobs,
    pods = f.observation.native.pods,
    workloads = f.observation.native.workloads;
  const meta = (name) => ({
    name,
    namespace: 'veyviz-staging',
    uid: '00000000-0000-0000-0000-000000000001',
  });
  f.observation.native.jobs = f.pin(
    f.list([{ kind: 'Job', metadata: meta('keycloak-prod-bootstrap'), spec: {} }]),
  );
  f.syncObservation();
  assert.throws(() => assertBootstrapRetirement(f.packet), /Job still exists/);
  f.observation.native.jobs = jobs;
  f.observation.native.pods = f.pin(
    f.list([{ kind: 'Pod', metadata: meta('keycloak-prod-bootstrap-fixture'), spec: {} }]),
  );
  f.syncObservation();
  assert.throws(() => assertBootstrapRetirement(f.packet), /pod still exists/);
  f.observation.native.pods = pods;
  f.observation.native.workloads = f.pin(
    f.list([
      {
        kind: 'Deployment',
        metadata: meta('unrelated'),
        spec: { template: { spec: { serviceAccountName: 'keycloak-bootstrap-sparemate' } } },
      },
    ]),
  );
  f.syncObservation();
  assert.throws(() => assertBootstrapRetirement(f.packet), /depends on retired/);
  f.observation.native.workloads = workloads;
  f.syncObservation();
  f.observation.native.workloads = f.pin(
    f.list([
      {
        kind: 'Deployment',
        metadata: { ...meta('unrelated'), namespace: 'other-namespace' },
        spec: {},
      },
    ]),
  );
  f.syncObservation();
  assert.throws(() => assertBootstrapRetirement(f.packet), /kind\/UID\/namespace/);
  f.observation.native.workloads = workloads;
  f.syncObservation();
  f.after.find((body) => body.metadata.name === 'keycloak-config').data.KC_DB_POOL_MAX_SIZE = '10';
  assert.throws(f.compare, /Unapproved whole-resource/);
  delete f.after.find((body) => body.metadata.name === 'keycloak-config').data.KC_DB_POOL_MAX_SIZE;
  const removed = f.after.pop();
  f.after.push({ ...removed, metadata: { name: 'unrelated-new' } });
  assert.throws(f.compare, /Resource duplicate copy count/); // Same total does not authorize another retirement/addition.
  f.after.pop();
  assert.throws(f.compare, /Complete pinned resource copy count/);
});
test('selected source controls retain full signed38 and late overlay/checks in the actual controller', () => {
  const code = readFileSync(
    new URL('./invoke-veyviz-product-greenfield-deploy.ps1', import.meta.url),
    'utf8',
  );
  assert.match(code, /Invoke-SigningContinuationReadback -Continuation \$historical/);
  assert.match(
    code,
    /Invoke-StrictRuntimeImageSelection -Mode prepare -InvocationId prepare\s+Invoke-ReviewedRuntimeImageSelection/,
  );
  assert.match(
    code,
    /\$imageOverlayPath\) \+ \$script:reviewedSelectedImageArguments \+ \$reviewedRuntimeOverrides/,
  );
  assert.match(
    code,
    /Assert-ReviewedSelectedDeployment\s+Invoke-StrictRuntimeImageSelection -Mode after-helm/,
  );
  assert.match(
    code,
    /Selected Runtime source changed outside exact four reviewed control\/chart files/,
  );
  assert.match(code, /--assert-rendered/);
});

test('selected source controls execute isolated actual source-resume guard against unauthorized files/config/source', async (t) => {
  const { componentControlFiles } = await import('./reports-component-reuse.mjs');
  assert.equal(componentControlFiles.length, 7);
  assert.deepEqual(componentControlFiles.slice(-2), [
    'tools/deploy/render-helm-runtime-bundle.mjs',
    'tools/deploy/helm-runtime-bundle-parity.test.mjs',
  ]);
  const directory = makeSelectedControlDirectory('selected-resume-source-control-');
  t.after(() => cleanupSelectedControlDirectory(directory));
  const controller = new URL('./invoke-veyviz-product-greenfield-deploy.ps1', import.meta.url);
  const controlFile = path.join(directory, 'control.ps1');
  const sourcePath = path.resolve(
    decodeURIComponent(controller.pathname).replace(/^\/(.:\/)/, '$1'),
  );
  writeFileSync(
    controlFile,
    `$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile('${sourcePath.replaceAll("'", "''")}',[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Candidate controller parse errors'}
$fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq 'Assert-SelectedRuntimeControlResume')
if($fn.Count -ne 1){throw 'Exact guard missing'}
Set-Item Function:Assert-SelectedRuntimeControlResume $fn[0].Body.GetScriptBlock()
function ConvertTo-SigningContinuationCanonicalJson($v){ConvertTo-Json -InputObject $v -Depth 30 -Compress}
function Get-SigningContinuationHash($p){'a'*64}
function git { $global:LASTEXITCODE=0; if($args -contains 'diff'){$script:changed} }
$repoRoot='${directory.replaceAll("'", "''")}';$RuntimeValuesPath=Join-Path $repoRoot 'source-control-only-values.json'
$selectedPhases=@('Runtime');$RuntimeRetainedClosurePath='';$PreserveAdminRuntime=$true;$SkipImageSigning=$false;$AllowOrchestratorOnlyResume=$false;$AllowInfrastructureOnlyResume=$false
$allowed=@('deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml','tools/deploy/assert-reviewed-runtime-custody.mjs','tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1','tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs')
$hashes=@{};foreach($name in $allowed){$hashes[$name]='a'*64}
$source='400a92a6420b3aa30bbd863b5aca9210836048e7';$executor='c'*40
$existing=[pscustomobject]@{source=[pscustomobject]@{commit=$source};config=[pscustomobject]@{files=@()}}
$currentSource=[pscustomobject]@{commit=$executor};$currentConfig=[pscustomobject]@{files=@()}
$custody=[pscustomobject]@{selectedImages=[pscustomobject]@{sourceControl=[pscustomobject]@{imageSourceCommit=$source;executorCommit=$executor;allowedFiles=$allowed;fileHashes=[pscustomobject]$hashes}}}
$script:changed=$allowed
Assert-SelectedRuntimeControlResume $null $existing $currentSource $currentConfig $custody
foreach($bad in @('services/alerts/src/app.service.ts','.dockerignore','deploy/helm/veyviz-hub/values.yaml')){
 $script:changed=@($bad);$refused=$false
 try{Assert-SelectedRuntimeControlResume $null $existing $currentSource $currentConfig $custody}catch{$refused=$true}
 if(-not $refused){throw 'Unauthorized changed file admitted'}
}
$script:changed=$allowed;$currentSource.commit='d'*40;$refused=$false
try{Assert-SelectedRuntimeControlResume $null $existing $currentSource $currentConfig $custody}catch{$refused=$true}
if(-not $refused){throw 'Wrong executor source admitted'}
$currentSource.commit=$executor;$currentConfig.files=@([pscustomobject]@{path='deploy/terraform/modules/tenant-cell/main.tf';sha256='e'*64});$refused=$false
try{Assert-SelectedRuntimeControlResume $null $existing $currentSource $currentConfig $custody}catch{$refused=$true}
if(-not $refused){throw 'Unrelated release config admitted'}
$currentConfig.files=@();$currentSource.commit=$executor
$componentFn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq 'Assert-ReportsComponentSourceResume')
if($componentFn.Count -ne 1){throw 'Exact component source guard missing'}
Set-Item Function:Assert-ReportsComponentSourceResume $componentFn[0].Body.GetScriptBlock()
# Match the existing synthetic git/hash seams; real source-delta verification has its own component controls.
function node { $global:LASTEXITCODE=0 }
$componentAllowed=@(${componentControlFiles.map((name) => "'" + name.replaceAll("'", "''") + "'").join(',')})
$componentHashes=@{};foreach($name in $componentAllowed){$componentHashes[$name]='a'*64}
$control=[pscustomobject]@{imageSourceCommit=$source;executorCommit=$executor;allowedFiles=$componentAllowed;fileHashes=[pscustomobject]$componentHashes}
$component=[pscustomobject]@{kind='reports-perl-security-component-reuse-v1';rootReviewed=$true;expiresAt=[DateTimeOffset]::UtcNow.AddMinutes(1).ToString('o');baseSourceCommit=$source;reportsSourceCommit='e5626dad2e816b6472c4824b217e11e905fed481';executorCommit=$executor;helper=[pscustomobject]@{sha256='a'*64};sourceDeltaProof=[pscustomobject]@{path=(Join-Path $repoRoot 'proof.json');sha256='a'*64};sourceControl=$control}
$continuation=[pscustomobject]@{reportsComponentReuse=$component}
$custody.selectedImages.sourceControl=$control
Add-Member -InputObject $custody.selectedImages -NotePropertyName reportsComponentReuse -NotePropertyValue $component
$script:changed=$componentAllowed
Assert-ReportsComponentSourceResume $component $control $currentSource
Assert-SelectedRuntimeControlResume $continuation $existing $currentSource $currentConfig $custody
foreach($bad in @('services/alerts/src/app.service.ts','.dockerignore','deploy/helm/veyviz-hub/values.yaml','tools/deploy/unrelated-control.mjs')){
 $script:changed=@($bad);$refused=$false
 try{Assert-SelectedRuntimeControlResume $continuation $existing $currentSource $currentConfig $custody}catch{$refused=$true}
 if(-not $refused){throw 'Unauthorized component path admitted'}
}
$script:changed=$componentAllowed;$control.allowedFiles=$componentAllowed+@('tools/deploy/unrelated-control.mjs');$refused=$false
try{Assert-ReportsComponentSourceResume $component $control $currentSource}catch{$refused=$true}
if(-not $refused){throw 'Extra component allowlist path admitted'}
$control.allowedFiles=$componentAllowed
Add-Member -InputObject $control.fileHashes -NotePropertyName 'tools/deploy/unrelated-control.mjs' -NotePropertyValue ('a'*64)
$refused=$false;try{Assert-ReportsComponentSourceResume $component $control $currentSource}catch{$refused=$true}
if(-not $refused){throw 'Extra component hash key admitted'}
$control.fileHashes.PSObject.Properties.Remove('tools/deploy/unrelated-control.mjs')
$refused=$false;$currentSource.commit='d'*40
try{Assert-SelectedRuntimeControlResume $continuation $existing $currentSource $currentConfig $custody}catch{$refused=$true}
if(-not $refused){throw 'Wrong component executor source admitted'}
$currentSource.commit=$executor;$currentConfig.files=@([pscustomobject]@{path='deploy/terraform/modules/tenant-cell/main.tf';sha256='e'*64});$refused=$false
try{Assert-SelectedRuntimeControlResume $continuation $existing $currentSource $currentConfig $custody}catch{$refused=$true}
if(-not $refused){throw 'Unrelated component release config admitted'}
$currentConfig.files=@()
$stage=[pscustomobject]@{kind='native-pre-effect-and-retained-tail-health-v1';rootReviewed=$true}
Add-Member -InputObject $component -NotePropertyName runtimeStageAdmission -NotePropertyValue $stage
$healthFiles=@('tools/deploy/assert-release-workloads-live.mjs','tools/deploy/assert-release-workloads-live.test.mjs')
$stageAllowed=$componentAllowed+$healthFiles;$stageHashes=@{};foreach($name in $stageAllowed){$stageHashes[$name]='a'*64}
$control.allowedFiles=$stageAllowed;$control.fileHashes=[pscustomobject]$stageHashes;$script:changed=$stageAllowed
Assert-ReportsComponentSourceResume $component $control $currentSource
$control.allowedFiles=$componentAllowed;$refused=$false
try{Assert-ReportsComponentSourceResume $component $control $currentSource}catch{$refused=$true}
if(-not $refused){throw 'Typed stage admitted truncated health allowlist'}
$control.allowedFiles=$stageAllowed;$script:changed=$stageAllowed+@('services/api-gateway/unapproved.ts');$refused=$false
try{Assert-ReportsComponentSourceResume $component $control $currentSource}catch{$refused=$true}
if(-not $refused){throw 'Typed stage admitted unrelated product source'}
Write-Output 'isolated-source-resume-controls-pass; no product or transport execution'
`,
  );
  const actual = spawnSync('pwsh', ['-NoProfile', '-File', controlFile], {
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 65536,
  });
  assert.equal(actual.status, 0, actual.stderr);
  assert.match(actual.stdout, /isolated-source-resume-controls-pass/);
});

// Synthetic component controls cannot qualify native signing or runtime evidence.
{
  const {
    SOURCE400,
    REPORTS_SOURCE,
    proveReportsSourceDelta,
    retainedBaseline,
    componentSigningBatch,
    componentQueue,
    effectiveProofLedger,
    assertComponentRuntimeManifest,
    resolvedComponentOrigin,
  } = await import('./reports-component-reuse.mjs');
  const reportsCommit = REPORTS_SOURCE;
  const registry = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/';
  function sourceFixture() {
    const install =
      '  && apt-get install -y --no-install-recommends ca-certificates libssl3 fonts-freefont-ttf fonts-dejavu-core';
    const browser =
      '  && node node_modules/playwright/cli.js install --with-deps --only-shell chromium \\\n';
    const guard =
      "  && dpkg --compare-versions \"$(dpkg-query -W -f='${Version}' perl-base)\" ge '5.36.0-7+deb12u4' \\\n";
    const before = `${install} \\\n${browser}`;
    const after = before
      .replace(install, `${install} perl-base`)
      .replace(browser, `${browser}${guard}`);
    const mutable = {
      changed: 'services/reports/Dockerfile',
      numstat: '2\t1\tservices/reports/Dockerfile',
      after,
      commonChanged: false,
      sharedChanged: false,
    };
    const git = (args) => {
      if (args[0] === 'merge-base') return Buffer.alloc(0);
      if (args[0] === 'diff')
        return Buffer.from(args.includes('--numstat') ? mutable.numstat : mutable.changed);
      if (args[0] === 'ls-tree')
        return Buffer.from(
          mutable.sharedChanged && args.includes(reportsCommit)
            ? 'changed-blob'
            : 'unchanged-shared-blob-inventory',
        );
      const revisionPath = args[1];
      if (revisionPath.endsWith(':services/reports/Dockerfile'))
        return Buffer.from(revisionPath.startsWith(SOURCE400) ? before : mutable.after);
      return Buffer.from(
        mutable.commonChanged && revisionPath.startsWith(reportsCommit)
          ? 'changed-common-bytes'
          : 'common-bytes',
      );
    };
    return { mutable, git };
  }

  test('exact Reports patch produces common byte pins; altered patch/numstat/common/shared inputs refuse', () => {
    const f = sourceFixture();
    const proof = proveReportsSourceDelta(reportsCommit, f.git);
    assert.equal(proof.commonInputs.length, 8);
    assert.ok(proof.commonInputs.every((p) => p.beforeSHA256 === p.afterSHA256));
    assert.equal(proof.imageQualified, false);
    f.mutable.after += '\nRUN apt-get dist-upgrade\n';
    assert.throws(() => proveReportsSourceDelta(reportsCommit, f.git), /patch-bytes/);
    const f2 = sourceFixture();
    f2.mutable.numstat = '3\t1\tservices/reports/Dockerfile';
    assert.throws(() => proveReportsSourceDelta(reportsCommit, f2.git), /two-insertions/);
    const f3 = sourceFixture();
    f3.mutable.commonChanged = true;
    assert.throws(() => proveReportsSourceDelta(reportsCommit, f3.git), /common-input/);
    const f4 = sourceFixture();
    f4.mutable.sharedChanged = true;
    assert.throws(() => proveReportsSourceDelta(reportsCommit, f4.git), /shared-library/);
  });

  test('unrelated changed path or original Reports source cannot qualify component reuse', () => {
    const f = sourceFixture();
    f.mutable.changed += '\npnpm-lock.yaml';
    assert.throws(() => proveReportsSourceDelta(reportsCommit, f.git), /Dockerfile-only/);
    assert.throws(() => proveReportsSourceDelta(SOURCE400, f.git), /commit-required/);
  });

  test('retained baseline is truthful native source400, explicitly never deployed', () => {
    const keys = ['reports-service', ...Array.from({ length: 26 }, (_, i) => `component-${i}`)];
    const native = {
      id: '00000000-0000-0000-0000-000000000001',
      status: 'SUCCESS',
      projectId: 'veyviz-staging',
      source: { connectedRepository: { revision: SOURCE400 } },
      substitutions: {
        _SOURCE_REVISION: SOURCE400,
        _RELEASE_CONFIG_DIGEST: `sha256:${'1'.repeat(64)}`,
      },
      results: {
        images: keys.map((key) => ({
          name: `${registry}${key}:old`,
          digest: `sha256:${'2'.repeat(64)}`,
        })),
      },
    };
    const baseline = retainedBaseline(native, keys);
    assert.equal(baseline.deployedBaseline, false);
    assert.ok(
      Object.values(baseline.images).every(
        (v) => v.sourceRevision === SOURCE400 && v.originBuildId === native.id,
      ),
    );
    assert.throws(
      () => retainedBaseline({ ...native, status: 'FAILURE' }, keys),
      /success-required/,
    );
    assert.throws(() => retainedBaseline({ ...native, imageOrigins: {} }, keys), /must-be-native/);
    const bad = structuredClone(native);
    bad.results.images[0].name = `${registry}wrong-component:old`;
    assert.throws(() => retainedBaseline(bad, keys), /image-invalid/);
  });

  function signingFixture() {
    const keys = ['reports-service', ...Array.from({ length: 37 }, (_, i) => `component-${i}`)];
    const originalRecords = keys.map((key) => ({
      key,
      classification: 'first-party',
      mirroredSource: 'NONE',
      sourceRevision: SOURCE400,
      originBuildId: 'old-origin',
      releaseConfigDigest: `sha256:${'1'.repeat(64)}`,
      imageRef: `${registry}${key}@sha256:${'2'.repeat(64)}`,
    }));
    const effectiveRecords = structuredClone(originalRecords);
    Object.assign(effectiveRecords[0], {
      sourceRevision: reportsCommit,
      originBuildId: 'new-origin',
      imageRef: `${registry}reports-service@sha256:${'3'.repeat(64)}`,
    });
    const originalJobs = originalRecords
      .slice(0, 30)
      .map((record, i) => ({ id: `old-signing-${i}`, key: record.key, record }));
    const originalNativeStatuses = originalJobs.map((j) => ({
      id: j.id,
      key: j.key,
      status: j.key === 'reports-service' ? 'FAILURE' : 'SUCCESS',
    }));
    return { originalRecords, effectiveRecords, originalJobs, originalNativeStatuses };
  }

  test('29 successes plus historical Reports failure and8 unsubmitted remain exact; replacement first budget1', () => {
    const f = signingFixture();
    const batch = componentSigningBatch({
      ...f,
      phase: 'reports-replacement',
      batchKeys: ['reports-service'],
    });
    assert.equal(batch.submissionBudget, 1);
    assert.equal(batch.originalUnsubmittedKeys.length, 8);
    assert.equal(batch.deferredKeys.length, 37);
    assert.equal(batch.finalEffectiveProofCountRequired, 38);
    assert.equal(batch.historicalAttemptCountAfterCompletion, 39);
    assert.deepEqual(batch.retryBuildIds, []);
    assert.equal(batch.imageQualified, false);
  });

  test('unaffected origin relabel, hidden failed prior, or fake old Reports success refuses', () => {
    const f = signingFixture();
    f.effectiveRecords[1].sourceRevision = reportsCommit;
    assert.throws(
      () =>
        componentSigningBatch({
          ...f,
          phase: 'reports-replacement',
          batchKeys: ['reports-service'],
        }),
      /relabel/,
    );
    const f2 = signingFixture();
    f2.originalNativeStatuses[1].status = 'FAILURE';
    assert.throws(
      () =>
        componentSigningBatch({
          ...f2,
          phase: 'reports-replacement',
          batchKeys: ['reports-service'],
        }),
      /29-success/,
    );
    const f3 = signingFixture();
    f3.originalNativeStatuses[0].status = 'SUCCESS';
    assert.throws(
      () =>
        componentSigningBatch({
          ...f3,
          phase: 'reports-replacement',
          batchKeys: ['reports-service'],
        }),
      /29-success/,
    );
  });

  test('only previously unsubmitted exact keys may enter later batches of at most2', () => {
    const f = signingFixture();
    const keys = f.originalRecords.slice(30, 32).map((r) => r.key);
    assert.equal(
      componentSigningBatch({ ...f, phase: 'remaining-eight', batchKeys: keys }).submissionBudget,
      2,
    );
    for (const batchKeys of [
      ['reports-service'],
      [f.originalJobs[1].key],
      [...keys, f.originalRecords[32].key],
      [keys[0], keys[0]],
    ]) {
      assert.throws(() => componentSigningBatch({ ...f, phase: 'remaining-eight', batchKeys }));
    }
  });

  test('component queue separates old failed Reports from new effective signing; exact attempt cannot retry', () => {
    const f = signingFixture();
    const request = {
      records: f.effectiveRecords,
      jobs: f.originalJobs,
      readbacks: f.originalNativeStatuses.map((n) => ({
        buildId: n.id,
        key: n.key,
        status: n.status,
      })),
      eligibleKeys: ['reports-service'],
      deferredKeys: f.effectiveRecords.slice(1).map((r) => r.key),
      readOnly: false,
    };
    assert.deepEqual(componentQueue(request).toSubmit, [f.effectiveRecords[0]]);
    const replacement = {
      id: 'new-reports-signing',
      key: 'reports-service',
      record: f.effectiveRecords[0],
    };
    request.jobs.push(replacement);
    request.readbacks.push({ buildId: replacement.id, key: replacement.key, status: 'QUEUED' });
    assert.deepEqual(componentQueue(request).toSubmit, []);
    assert.ok(componentQueue(request).pending.includes('reports-service'));
    request.readbacks.at(-1).status = 'FAILURE';
    assert.throws(() => componentQueue(request), /existing-attempt-no-retry/);
    request.readbacks.at(-1).status = 'EXPIRED';
    assert.throws(() => componentQueue(request), /existing-attempt-no-retry/);
    request.readbacks.pop();
    assert.throws(() => componentQueue(request), /fresh-native-readback/);
  });

  test('actual component controller queue executes old-failure/new-record and remaining-proof guards without SDK', (t) => {
    const directory = makeSelectedControlDirectory('selected-resume-source-control-');
    t.after(() => cleanupSelectedControlDirectory(directory));
    const controller = path.resolve(
      decodeURIComponent(
        new URL('./invoke-veyviz-product-greenfield-deploy.ps1', import.meta.url).pathname,
      ).replace(/^\/(.:\/)/, '$1'),
    );
    const repo = path.resolve(path.dirname(controller), '../..');
    const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
    const control = path.join(directory, 'component-queue.ps1');
    writeFileSync(
      control,
      `$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile(${quote(controller)},[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'controller parse errors'}
foreach($name in @('Invoke-ReportsComponentQueue','Get-SigningContinuationHash')){
  $fn=@($ast.FindAll({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst]},$true)|Where-Object Name -eq $name)
  if($fn.Count-ne 1){throw 'queue function missing'};Set-Item -LiteralPath ('Function:'+$name) -Value $fn[0].Body.GetScriptBlock()
}
function ConvertTo-SigningContinuationCanonicalJson($v){ConvertTo-Json -InputObject $v -Depth 30 -Compress}
function Write-SigningContinuationImmutable($p,$v){if(Test-Path -LiteralPath $p){throw 'collision'};[IO.File]::WriteAllText($p,($v|ConvertTo-Json -Depth 30),[Text.UTF8Encoding]::new($false))}
$repoRoot=${quote(repo)};$directory=${quote(directory)}
$old=[pscustomobject]@{key='reports-service';imageRef='old'};$new=[pscustomobject]@{key='reports-service';imageRef='new'}
$job=[pscustomobject]@{id='old-failed-ID';key='reports-service';record=$old}
$rows=@([pscustomobject]@{buildId=$job.id;status='FAILURE'})
$c=[pscustomobject]@{originalSourceCommit='${SOURCE400}';effectiveRecords=@($new);newEligibleKeys=@('reports-service');deferredKeys=@();reportsComponentReuse=[pscustomobject]@{helper=[pscustomobject]@{sha256=(Get-SigningContinuationHash (Join-Path $repoRoot 'tools/deploy/reports-component-reuse.mjs'))};signingBatch=[pscustomobject]@{phase='reports-replacement'}}}
$queue=Invoke-ReportsComponentQueue $c @($job) $rows $false $directory 'first'
if(@($queue.toSubmit).Count-ne 1 -or $queue.toSubmit[0].imageRef-cne 'new'){throw 'old failure selected as retry'}
$next=[pscustomobject]@{id='new-queued-ID';key='reports-service';record=$new}
$rows+=([pscustomobject]@{buildId=$next.id;status='QUEUED'})
$queue=Invoke-ReportsComponentQueue $c @($job,$next) $rows $false $directory 'queued'
if(@($queue.toSubmit).Count -or $queue.pending[0]-cne 'reports-service'){throw 'queued attempt resubmitted'}
$c.reportsComponentReuse.signingBatch.phase='remaining-eight'
try{Invoke-ReportsComponentQueue $c @($job,$next) $rows $false $directory 'held'|Out-Null;throw 'missing security proof accepted'}catch{if($_.Exception.Message -notlike '*actual new Reports authenticated security proof first*'){throw}}
Write-Output 'component-actual-queue-controls-pass'
`,
    );
    const run = spawnSync('powershell.exe', ['-NoProfile', '-File', control], {
      encoding: 'utf8',
      timeout: 30000,
      maxBuffer: 512 * 1024,
    });
    if (run.error?.code === 'ENOENT') return t.skip('Requires Windows PowerShell');
    assert.equal(run.status, 0, run.stderr || run.stdout);
    assert.match(run.stdout, /component-actual-queue-controls-pass/);
  });

  test('component effective38 ledger preserves failed history and binds distinct actual signing IDs', () => {
    const f = signingFixture();
    const jobs = [
      ...f.originalJobs,
      ...f.effectiveRecords
        .filter((r) => r.key === 'reports-service' || !f.originalJobs.some((j) => j.key === r.key))
        .map((record, i) => ({ id: `new-${i}`, key: record.key, record })),
    ];
    for (const job of jobs) {
      job.signingConfigDigest = `sha256:${'8'.repeat(64)}`;
      job.substitutions = { _KMS_KEY_REF: 'fixture-kms' };
    }
    const proofs = f.effectiveRecords.map((record) => {
      const job = jobs.find((j) => JSON.stringify(j.record) === JSON.stringify(record));
      return {
        key: record.key,
        status: 'SUCCESS',
        buildId: job.id,
        imageRef: record.imageRef,
        originBuildId: record.originBuildId,
        sourceRevision: record.sourceRevision,
        releaseConfigDigest: job.signingConfigDigest,
        kmsKey: job.substitutions._KMS_KEY_REF,
      };
    });
    const ledger = effectiveProofLedger(f.effectiveRecords, jobs, proofs, SOURCE400);
    assert.equal(jobs.length, 39);
    assert.equal(ledger.length, 38);
    assert.equal(jobs[0].id, 'old-signing-0');
    assert.equal(ledger.find((r) => r.key === 'reports-service').signingBuildId, 'new-0');
    const duplicate = structuredClone(proofs);
    duplicate[1].buildId = duplicate[0].buildId;
    assert.throws(
      () => effectiveProofLedger(f.effectiveRecords, jobs, duplicate, SOURCE400),
      /distinct-proofs/,
    );
    const relabel = structuredClone(proofs);
    relabel[1].sourceRevision = REPORTS_SOURCE;
    assert.throws(
      () => effectiveProofLedger(f.effectiveRecords, jobs, relabel, SOURCE400),
      /record-mismatch/,
    );
    const old = structuredClone(proofs);
    old[0].buildId = f.originalJobs[0].id;
    assert.throws(
      () => effectiveProofLedger(f.effectiveRecords, jobs, old, SOURCE400),
      /record-mismatch/,
    );
    const wrongConfig = structuredClone(proofs);
    wrongConfig[1].releaseConfigDigest = `sha256:${'9'.repeat(64)}`;
    assert.throws(
      () => effectiveProofLedger(f.effectiveRecords, jobs, wrongConfig, SOURCE400),
      /record-mismatch/,
    );
  });

  test('component runtime resolves old blank first-party origins without changing derived or original records', () => {
    const f = signingFixture();
    const config = f.originalRecords[0].releaseConfigDigest;
    for (const record of f.effectiveRecords.slice(1)) {
      record.sourceRevision = '';
      record.releaseConfigDigest = '';
    }
    Object.assign(f.effectiveRecords.at(-1), {
      classification: 'derived-support',
      sourceRevision: '5abc28be4b533acf6c14b9a12f7a6ac705ba3c1a',
      releaseConfigDigest: `sha256:${'7'.repeat(64)}`,
      baseImageRef: 'fixture-base',
    });
    const build = {
      imageOrigins: Object.fromEntries(
        f.effectiveRecords
          .filter((r) => r.classification === 'first-party')
          .map((r) => [
            r.key,
            {
              buildId: r.originBuildId,
              sourceRevision: r.sourceRevision || SOURCE400,
              releaseConfigDigest: r.releaseConfigDigest || config,
            },
          ]),
      ),
    };
    const rendered = f.effectiveRecords.map((r) =>
      r.classification === 'first-party'
        ? {
            ...r,
            sourceRevision: r.sourceRevision || SOURCE400,
            releaseConfigDigest: r.releaseConfigDigest || config,
          }
        : { ...r },
    );
    const before = JSON.stringify(f.effectiveRecords);
    assertComponentRuntimeManifest(rendered, f.effectiveRecords, build, SOURCE400, config);
    assert.equal(JSON.stringify(f.effectiveRecords), before);
    assert.equal(
      resolvedComponentOrigin(f.effectiveRecords[1], build, SOURCE400, config).sourceRevision,
      SOURCE400,
    );
    const bad = structuredClone(rendered);
    bad.at(-1).sourceRevision = SOURCE400;
    assert.throws(
      () => assertComponentRuntimeManifest(bad, f.effectiveRecords, build, SOURCE400, config),
      /origin-or-record/,
    );
    const wrong = structuredClone(build);
    wrong.imageOrigins[f.effectiveRecords[1].key].buildId = 'new-origin';
    assert.throws(
      () => assertComponentRuntimeManifest(rendered, f.effectiveRecords, wrong, SOURCE400, config),
      /origin-relabel/,
    );
    assert.equal(
      componentSigningBatch({ ...signingFixture(), phase: 'runtime-complete', batchKeys: [] })
        .submissionBudget,
      0,
    );
  });
}

test('selected control hash inventory accepts exact seven paths regardless of insertion order', async () => {
  const { componentControlFiles } = await import('./reports-component-reuse.mjs');
  const hashes = Object.fromEntries(componentControlFiles.map((name) => [name, '1'.repeat(64)]));
  assert.doesNotThrow(() => assertControlHashInventory(hashes, componentControlFiles));
  assert.throws(() =>
    assertControlHashInventory(
      { ...hashes, 'tools/deploy/unapproved.mjs': '1'.repeat(64) },
      componentControlFiles,
    ),
  );
  delete hashes[componentControlFiles[0]];
  assert.throws(() => assertControlHashInventory(hashes, componentControlFiles));
});

test('held Tailscale images follow their own release scope with exact native origins', () => {
  const image = {
    repository: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/tailscale-operator',
    digest: 'sha256:' + '1'.repeat(64),
    tag: '',
    pullPolicy: 'Always',
  };
  const proxy = {
    ...image,
    repository: image.repository.replace('operator', 'proxy'),
    digest: 'sha256:' + '2'.repeat(64),
  };
  const live = {
    'tailscale-operator': { operatorConfig: { image }, proxyConfig: { image: proxy } },
  };
  const qualified = new Map([
    [image.repository + '@' + image.digest, { key: 'tailscale-operator' }],
    [proxy.repository + '@' + proxy.digest, { key: 'tailscale-proxy' }],
  ]);
  assert.deepEqual(heldTailscaleValues(live, qualified), live);
  assert.throws(() => heldTailscaleValues(live, new Map()), /origin changed/);
  qualified.get(image.repository + '@' + image.digest).key = 'tailscale-proxy';
  assert.throws(() => heldTailscaleValues(live, qualified), /origin changed/);
});

async function unsignedNativeOriginFixture(t) {
  const { EXPECTED_IMAGES } = await import('./validate-cloudbuild-images.mjs');
  const { EXTERNAL_IMAGES, EXPECTED_EXTERNAL_SOURCES } = await import(
    './generate-helm-image-values.mjs'
  );
  const directory = mkdtempSync(path.join(tmpdir(), 'unsigned-origin-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');
  const pin = (name, value) => {
    const file = path.join(directory, name);
    const bytes = JSON.stringify(value);
    writeFileSync(file, bytes);
    return { path: file, sha256: sha(bytes) };
  };
  const revision = '400a92a6420b3aa30bbd863b5aca9210836048e7',
    config = 'sha256:' + '5'.repeat(64);
  const registry = 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz';
  const native = (id, keys) => ({
    id,
    status: 'SUCCESS',
    projectId: 'veyviz-staging',
    source: { connectedRepository: { revision } },
    substitutions: { _SOURCE_REVISION: revision, _RELEASE_CONFIG_DIGEST: config },
    results: {
      images: keys.map((key) => ({
        name: `${registry}/${key}:test`,
        digest: 'sha256:' + sha(key),
      })),
    },
  });
  const first = native('11111111-1111-1111-1111-111111111111', EXPECTED_IMAGES);
  const external = native('22222222-2222-2222-2222-222222222222', EXTERNAL_IMAGES);
  delete external.source;
  external.images = external.results.images.map((image) => image.name);
  external.steps = EXTERNAL_IMAGES.flatMap((key) => [
    {
      id: 'pull-' + key,
      args: ['pull', '--platform=linux/amd64', EXPECTED_EXTERNAL_SOURCES.get(key)],
    },
    {
      id: 'tag-' + key,
      args: ['tag', EXPECTED_EXTERNAL_SOURCES.get(key), `${registry}/${key}:test`],
    },
  ]);
  const externalEvidence = {
    images: Object.fromEntries(
      EXTERNAL_IMAGES.map((key) => [
        key,
        {
          repository: `${registry}/${key}`,
          digest: 'sha256:' + sha(key),
          originBuildId: external.id,
          source: EXPECTED_EXTERNAL_SOURCES.get(key),
        },
      ]),
    ),
  };
  const set = {
    sourceRevision: revision,
    releaseConfigDigest: config,
    inputs: {
      firstPartyBuild: pin('first.json', first),
      externalBuild: pin('external.json', external),
      externalEvidence: pin('evidence.json', externalEvidence),
    },
    nativeBuilds: [pin('native-first.json', first), pin('native-external.json', external)],
  };
  const admission = { originSets: [set] };
  return { admission, first, external, pin };
}

test('unsigned native admission binds every selected and held origin without scan/signing receipts', async (t) => {
  const { admission, first, external, pin } = await unsignedNativeOriginFixture(t);
  assert.equal(unsignedNativeOrigins(admission).size, 38);
  for (const [name, mutate, expected] of [
    [
      'failed',
      (value) => {
        value.status = 'FAILURE';
      },
      /Successful actual native/,
    ],
    [
      'digest',
      (value) => {
        value.results.images[0].digest = 'sha256:' + '0'.repeat(64);
      },
      /digest mismatch/,
    ],
    [
      'source',
      (value) => {
        value.substitutions._SOURCE_REVISION = '6'.repeat(40);
        value.source.connectedRepository.revision = '6'.repeat(40);
      },
      /source\/config mismatch/,
    ],
    [
      'config',
      (value) => {
        value.substitutions._RELEASE_CONFIG_DIGEST = 'sha256:' + '7'.repeat(64);
      },
      /source\/config mismatch/,
    ],
    [
      'synthetic',
      (value) => {
        value.evidenceType = 'merged';
      },
      /Successful actual native/,
    ],
  ]) {
    const bad = structuredClone(admission),
      changed = structuredClone(first);
    mutate(changed);
    bad.originSets[0].nativeBuilds[0] = pin(name + '.json', changed);
    assert.throws(() => unsignedNativeOrigins(bad), expected, name);
  }
  const wrongMirror = structuredClone(admission),
    wrongExternal = structuredClone(external);
  wrongExternal.steps[0].args[2] = 'docker.io/unapproved/image:latest';
  wrongMirror.originSets[0].nativeBuilds[1] = pin('wrong-mirror.json', wrongExternal);
  assert.throws(() => unsignedNativeOrigins(wrongMirror), /mirrored upstream changed/);
  const duplicate = structuredClone(admission);
  duplicate.originSets[0].nativeBuilds.push(duplicate.originSets[0].nativeBuilds[0]);
  assert.throws(() => unsignedNativeOrigins(duplicate), /Duplicate native/);
  const forged = structuredClone(admission);
  forged.originSets[0].inputs.firstPartyBuild.sha256 = '0'.repeat(64);
  assert.throws(() => unsignedNativeOrigins(forged), /input pin changed/);
});

test('unsigned runtime keeps signed continuation and whole-resource preservation gates', () => {
  assert.match(
    source,
    /\$SigningContinuationPath -and \(@\(\$selectedPhases\)\.Count[\s\S]*?\$SkipImageSigning\)/,
  );
  assert.match(
    source,
    /\$SkipImageSigning -and -not \$RuntimeIterationPath\) -or -not \$script:retainedDerivedSelectionPin/,
  );
  assert.match(source, /Assert-SelectedRuntimeControlResume -Continuation \$admission/);
  assert.match(
    source,
    /if \(\$preview -or \$SigningContinuationPath -or \$RuntimeIterationPath\) \{ return \}/,
  );
  assert.match(source, /\$script:runtimeNativeOriginComplete = \$true/);
  const unsigned = source.slice(
    source.indexOf('function Invoke-UnsignedRuntimeImages'),
    source.indexOf('function Assert-SelectedRuntimeControlResume'),
  );
  assert.doesNotMatch(unsigned, /runtimeSigningProofComplete\s*=\s*\$true/);
  assert.throws(
    () =>
      assertUnsignedIteration(
        {},
        {
          kind: 'unsigned-staging-runtime-iteration-v1',
          schema: 1,
          rootReviewed: true,
          expiresAt: '2000-01-01T00:00:00Z',
        },
      ),
    /Fresh unsigned/,
  );
});

test('native stage admission binds current invocation, immutable inputs and actual next revision without extending pre-effect freshness', (t) => {
  const f = selectedControlFixture(t),
    now = Date.now();
  const nativeParent = nativeRuntimeParentIdentity();
  const chart = path.join(path.dirname(f.packet.hub.values.path), 'stage-chart');
  mkdirSync(chart);
  writeFileSync(path.join(chart, 'Chart.yaml'), 'apiVersion: v2\nname: bounded\nversion: 1.0.0\n');
  const packet = {
    ...f.packet,
    chart: { path: chart, files: chartFiles(chart) },
    release: 'veyviz-staging',
    namespace: 'veyviz-staging',
    tailscale: { revision: 19 },
    hub: { ...f.packet.hub, revision: 142, candidateResourcesSha256: 'a'.repeat(64) },
    selectedImages: { sourceControl: { executorCommit: 'e'.repeat(40) } },
  };
  const custodyPin = f.pin(packet),
    iterationPin = f.pin({
      attempt: 'stage-current',
      expiresAt: new Date(now + 60000).toISOString(),
    });
  const attemptPin = f.pin({
    kind: 'unsigned-staging-runtime-attempt',
    admission: iterationPin,
    invocation: { pid: process.ppid, startedUtc: nativeParent.startedUtc },
  });
  const bindings = { selectedOverlay: 'strict-pin' },
    receipt = {
      kind: 'native-pre-effect-runtime-admission-v1',
      completed: true,
      accepted: false,
      runtimeExecuted: false,
      admittedUtc: new Date(now).toISOString(),
      attempt: 'stage-current',
      custody: custodyPin,
      iteration: iterationPin,
      attemptJournal: attemptPin,
      bindings,
      parentPid: process.ppid,
      parentStartedUtc: nativeParent.startedUtc,
      executorCommit: 'e'.repeat(40),
      candidateResourcesSha256: 'a'.repeat(64),
      hubRevision: 142,
      tailRevision: 19,
      inputPins: [custodyPin, iterationPin, attemptPin],
      selected: { values: { images: {} } },
      hookJobs: [],
    };
  const options = {
    custodyPin,
    iterationPin,
    attemptPin,
    bindings,
    git: (args) => Buffer.from(args[0] === 'rev-parse' ? 'e'.repeat(40) : ''),
  };
  assert.doesNotThrow(() => assertRuntimeAdmissionReceipt(receipt, options));
  assert.doesNotThrow(() => assertNativeRuntimeParentIdentity({ invocation: nativeParent }));
  const fractionalParent = { pid: process.ppid, startedUtc: '2026-10-09T23:00:00.1234567Z' };
  assert.equal(Date.parse(fractionalParent.startedUtc), Date.parse('2026-10-09T23:00:00.1234568Z'));
  assert.throws(
    () =>
      assertNativeRuntimeParentIdentity({ invocation: fractionalParent }, () => ({
        pid: process.ppid,
        startedUtc: '2026-10-09T23:00:00.1234568Z',
      })),
    /kernel parent PID\/birth/,
  );
  assert.throws(
    () =>
      assertNativeRuntimeParentIdentity({ invocation: nativeParent }, () => ({
        ...nativeParent,
        pid: process.ppid + 1,
      })),
    /kernel parent PID\/birth/,
  );
  const oldAttemptPin = f.pin({
    kind: 'unsigned-staging-runtime-attempt',
    admission: iterationPin,
    invocation: fractionalParent,
  });
  const oldReceipt = {
    ...receipt,
    parentStartedUtc: fractionalParent.startedUtc,
    attemptJournal: oldAttemptPin,
  };
  assert.throws(
    () => assertRuntimeAdmissionReceipt(oldReceipt, { ...options, attemptPin: oldAttemptPin }),
    /kernel parent PID\/birth/,
  );

  for (const change of [
    (r) => {
      r.admittedUtc = new Date(now - 36 * 60000).toISOString();
    },
    (r) => {
      r.parentPid++;
    },
    (r) => {
      r.attempt = 'old-attempt';
    },
    (r) => {
      r.candidateResourcesSha256 = 'b'.repeat(64);
    },
    (r) => {
      r.bindings = {};
    },
    (r) => {
      r.executorCommit = 'f'.repeat(40);
    },
  ]) {
    const bad = structuredClone(receipt);
    change(bad);
    assert.throws(() => assertRuntimeAdmissionReceipt(bad, options));
  }
  const status = {
    name: packet.release,
    namespace: packet.namespace,
    version: 143,
    info: { status: 'deployed', last_deployed: new Date(now).toISOString() },
    hooks: [],
  };
  assert.doesNotThrow(() => assertAdmittedDeploymentStatus(receipt, packet, status));
  for (const change of [
    (s) => {
      s.version = 144;
    },
    (s) => {
      s.info.status = 'failed';
    },
    (s) => {
      s.info.last_deployed = new Date(now - 1000).toISOString();
    },
    (s) => {
      s.namespace = 'elsewhere';
    },
  ]) {
    const bad = structuredClone(status);
    change(bad);
    assert.throws(() => assertAdmittedDeploymentStatus(receipt, packet, bad));
  }
  const manifest = 'apiVersion: batch/v1\nkind: Job\nmetadata:\n  name: bootstrap\n';
  receipt.hookJobs = [{ name: 'bootstrap', resourceHash: resourceHash(manifest) }];
  status.hooks = [
    {
      name: 'bootstrap',
      kind: 'Job',
      manifest,
      last_run: {
        phase: 'Succeeded',
        started_at: receipt.admittedUtc,
        completed_at: receipt.admittedUtc,
      },
    },
  ];
  assert.doesNotThrow(() => assertAdmittedHookRuns(receipt, status));
  status.hooks[0].last_run.phase = 'Failed';
  assert.throws(() => assertAdmittedHookRuns(receipt, status));
  writeFileSync(iterationPin.path, '{}');
  assert.throws(() => assertRuntimeAdmissionReceipt(receipt, options), /pin changed/);
});

test('retained native Tail health refuses old summary receipts, reduced windows and live UID/image/restart/generation drift', (t) => {
  const f = selectedControlFixture(t),
    now = Date.now();
  const sample = {
    pods: [
      {
        name: 'operator',
        uid: 'pod-1',
        owner: null,
        phase: 'Running',
        deletionTimestamp: null,
        containers: [
          {
            name: 'operator',
            image: 'repo@sha256:123',
            imageID: 'containerd://repo@sha256:123',
            init: false,
            ready: true,
            restartCount: 0,
            waitingReason: null,
          },
        ],
      },
    ],
    controllers: [
      {
        kind: 'Deployment',
        name: 'operator',
        uid: 'deploy-1',
        generation: 4,
        observedGeneration: 4,
        oneShot: false,
        desired: 1,
        ready: 1,
        suspended: false,
        active: 0,
        succeeded: 0,
        failed: 0,
        backoffLimit: 6,
        failedCondition: false,
      },
    ],
  };
  const report = {
    schemaVersion: 1,
    ok: true,
    violations: [],
    namespace: 'tailscale',
    release: 'tailscale-operator',
    observationSeconds: 330,
    startedAt: new Date(now - 331000).toISOString(),
    observedAt: new Date(now).toISOString(),
    nativeEndpoints: { first: structuredClone(sample), second: structuredClone(sample) },
  };
  const readerPath = path.resolve('tools/deploy/assert-release-workloads-live.mjs');
  const stage = {
    kind: 'native-pre-effect-and-retained-tail-health-v1',
    rootReviewed: true,
    retainedTailHealth: {
      receipt: f.pin(report),
      reader: {
        path: readerPath,
        sha256: crypto.createHash('sha256').update(readFileSync(readerPath)).digest('hex'),
      },
    },
  };
  const packet = {
    chart: { path: path.resolve('deploy/helm/veyviz-hub') },
    selectedImages: {
      runtimeStageAdmission: stage,
      unsignedIteration: f.pin({ runtimeStageAdmission: stage }),
    },
  };
  assert.doesNotThrow(() => assertRetainedTailscaleHealth(packet, sample));
  for (const change of [
    (s) => {
      s.pods[0].uid = 'replacement';
    },
    (s) => {
      s.pods[0].containers[0].restartCount++;
    },
    (s) => {
      s.pods[0].containers[0].image = 'foreign';
    },
    (s) => {
      s.controllers[0].generation++;
    },
    (s) => {
      s.pods[0].containers[0].ready = false;
    },
  ]) {
    const bad = structuredClone(sample);
    change(bad);
    assert.throws(() => assertRetainedTailscaleHealth(packet, bad));
  }
  for (const change of [
    (r) => {
      delete r.nativeEndpoints;
    },
    (r) => {
      r.observationSeconds = 90;
    },
    (r) => {
      r.observedAt = new Date(now - 31 * 60000).toISOString();
    },
  ]) {
    const bad = structuredClone(report);
    change(bad);
    stage.retainedTailHealth.receipt = f.pin(bad);
    packet.selectedImages.unsignedIteration = f.pin({ runtimeStageAdmission: stage });
    assert.throws(() => assertRetainedTailscaleHealth(packet, sample));
  }
});
