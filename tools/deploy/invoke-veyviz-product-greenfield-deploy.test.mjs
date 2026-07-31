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
