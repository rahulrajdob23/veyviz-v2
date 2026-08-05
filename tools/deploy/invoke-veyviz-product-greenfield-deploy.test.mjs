import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { renderGreenfieldTargetProfile } from './render-greenfield-target-profile.mjs';

const scriptPath = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1';
const runbookPath = 'docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md';
const source = readFileSync(scriptPath, 'utf8');
const runbook = readFileSync(runbookPath, 'utf8');

const requiredRuntimeSecrets = [
  'veyviz-product-premium-cell-alerts-aisensy-api-campaign-key',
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
  assert.match(source, /https:\/\/github\.com\/accumenbridge\/veyviz-mobile-app-v1\.git/);
  assert.doesNotMatch(source, /veyviz_Phase2_k8s_tenant_provision_flow/);
  assert.match(source, /deploy\\terraform\\bootstrap-state/);
  assert.match(source, /-SourceUri \$buildSource\.remoteUrl/);
  const signing = readFileSync('cloudbuild.sign-image.yaml', 'utf8');
  assert.match(
    signing,
    /_SOURCE_URI: https:\/\/github\.com\/accumenbridge\/veyviz-mobile-app-v1\.git/,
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
  assert.match(unknownOutput, /Available environments: [^\r\n]*veyviz-staging/);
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
  assert.match(runbook, /is the default approved\ntarget's prefix, not a constant/);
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
  assert.match(source, /'--atomic', '--wait', '--wait-for-jobs'/);
  assert.doesNotMatch(source, /\bkubectl\b/i);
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
  assert.match(output, /create_global_edge=false/);
  assert.match(output, /create_global_edge=true/);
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
  assert.doesNotMatch(output, /value-must-not-print/);
  assert.match(output, /certificate-manager certificates describe/);
  assert.match(output, /product-proof-runner\.mjs --run/);
  assert.match(output, /--base-url=https:\/\/hub\.veyviz\.com/);
  assert.match(output, /--namespace=veyviz-product/);
  assert.match(output, /--allow-mutation-tests --require-complete/);
  assert.doesNotMatch(result.stderr, /value-must-not-print/);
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
  assert.match(source, /tools\/deploy\/secret-security-boundaries\.test\.mjs/);
  assert.match(source, /StartsWith\('deploy\/terraform\/'\)/);
  assert.match(source, /Choose only one guarded Runtime resume mode/);
});

test('Windows execution bypasses the failing PowerShell gcloud wrapper', () => {
  assert.match(
    source,
    /\$gcloudCommand = if \(\[System\.Environment\]::OSVersion\.Platform -eq \[System\.PlatformID\]::Win32NT\)/,
  );
  assert.match(source, /\{ 'gcloud\.cmd' \} else \{ 'gcloud' \}/);
  assert.doesNotMatch(source, /-FilePath 'gcloud'/);
});

test('runtime retains redacted Helm convergence and incremental certificate evidence', () => {
  const functionStart = source.indexOf('function Write-HelmConvergenceEvidence');
  const functionEnd = source.indexOf('function Assert-Tool', functionStart);
  assert.ok(functionStart >= 0 && functionEnd > functionStart);
  const helmEvidenceFunction = source.slice(functionStart, functionEnd);

  assert.match(helmEvidenceFunction, /helm-release-status\.json|\$helmStatusPath/);
  assert.match(helmEvidenceFunction, /'status'.*'--output', 'json'/s);
  assert.match(helmEvidenceFunction, /revision = \[int\]\$statusDocument\.version/);
  assert.match(helmEvidenceFunction, /complete = \$status -eq 'deployed'/);
  assert.doesNotMatch(helmEvidenceFunction, /Invoke-NativeCapture/);
  assert.doesNotMatch(
    helmEvidenceFunction,
    /\$statusDocument\.(?:manifest|chart|config|hooks)|\$statusDocument\.info\.notes/,
  );
  assert.match(
    source,
    /foreach \(\$currentPhase[\s\S]*try \{[\s\S]*switch \(\$currentPhase\)[\s\S]*finally \{\s*Update-ReleaseRunManifest/,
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
  assert.match(source, /verify-greenfield-dns-tls\.mjs/);
  assert.match(source, /-not \$certificateEvidence\.complete/);
  assert.match(source, /\$certificateEvidence\.runId -ne \$RunId/);
  assert.match(source, /\$certificateEvidence\.sourceCommit -ne \$script:sourceProvenance\.commit/);
  assert.match(source, /\$dnsTlsEvidence\.records\.app\.hostname -ne \$appDomain/);
  assert.match(source, /--run-id', \$RunId/);
  assert.match(source, /--source-commit', \$script:sourceProvenance\.commit/);
  assert.match(source, /--config-digest', \$script:releaseConfigSnapshot\.digest/);
  assert.match(source, /\$dnsTlsEvidence\.runId -ne \$RunId/);
  assert.match(source, /\$dnsTlsEvidence\.records\.app\.expectedIp/);
  assert.match(source, /\$dnsTlsEvidence\.tls\.app\.authorized/);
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
  assert.match(source, /\$excludedReleaseInputs \+= @\(\$tfvarsRepoPath\)/);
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
    /get-credentials.*\n\s*"--location=\$clusterLocation"/u,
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
