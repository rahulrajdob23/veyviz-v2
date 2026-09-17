import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import yaml from 'js-yaml';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const chartPath = path.join(repoRoot, 'deploy/helm/veyviz-hub');
const productValuesPath = path.join(chartPath, 'veyviz-product-premium-shared-cost.yaml');
const tfvarsPath = path.join(
  repoRoot,
  'deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json',
);
const terraformSourcePath = path.join(repoRoot, 'deploy/terraform/modules/tenant-cell/main.tf');
const secretProviderClassesPath = path.join(
  repoRoot,
  'deploy/k8s/base/security/secret-delivery/secret-provider-class-placeholders.yaml',
);
const secretPrefix = 'veyviz-product-premium-cell-';

const disabledProviderSecrets = [
  'alerts-twilio-auth-token',
  'forensics-processor-bearer-token',
  'reports-summary-llm-api-key',
];

const materializers = {
  'secret-materializer-keycloak': {
    secretName: 'keycloak-runtime-secrets',
    secretProviderClass: 'keycloak-runtime-secret-materializer',
    secretSuffixes: [
      'keycloak-admin-username',
      'keycloak-db-username',
      'keycloak-admin-password',
      'keycloak-db-password',
      'keycloak-smtp-password',
      'web-oidc-client-secret',
      'keycloak-api-client-secret',
      'keycloak-bridge-client-secret',
      'keycloak-e2e-client-secret',
      'keycloak-bootstrap-admin-password',
      'keycloak-bootstrap-viewer-password',
      'keycloak-bootstrap-lnpr-denied-password',
    ],
  },
  'secret-materializer-integrations': {
    secretName: 'integration-dispatcher-runtime-secrets',
    secretProviderClass: 'integration-dispatcher-runtime-secret-materializer',
    secretSuffixes: [
      'integrations-mongo-uri',
      'integrations-redis-url',
      'integrations-webhook-signing-secret',
      'api-internal-service-token',
      'device-identity-internal-service-token',
    ],
  },
  'secret-materializer-web': {
    secretName: 'web-runtime-secrets',
    secretProviderClass: 'web-runtime-secret-materializer',
    secretSuffixes: [
      'web-nextauth-secret',
      'live-video-turn-pass',
      'live-video-turn-static-auth-secret',
    ],
  },
  'secret-materializer-live-video': {
    secretName: 'live-video-runtime-secrets',
    secretProviderClass: 'live-video-runtime-secret-materializer',
    secretSuffixes: [
      'live-video-internal-service-token',
      'live-video-mqtt-password',
      'live-video-processor-ai-bearer-token',
      'live-video-turn-static-auth-secret',
    ],
  },
  'secret-materializer-forensics': {
    secretName: 'forensics-service-secrets-placeholder',
    secretProviderClass: 'forensics-runtime-secret-materializer',
    secretSuffixes: [
      'forensics-db-password',
      'forensics-service-jwt-secret',
      'forensics-service-jwt-secrets',
    ],
  },
};

// Reads the string literals out of a Terraform set local. This is a LEXER, not an
// evaluator: it returns the names spelled out in the expression, plus the `local.*`
// references it cannot resolve. `random_runtime_secret_names` is
// `setunion(toset([...literals..., local.ingest_edge_proof_secret]), local.keycloak_realm_bootstrap_secret_names)`,
// and nothing here evaluates either reference, so a name that enters the set through one
// of them is invisible to this reader. The caller pins the reference set so the blind spot
// cannot silently widen; the real invariant is Terraform's own `check` block, asserted
// separately below.
function terraformLocalSet(source, name) {
  const opener = new RegExp(`\\b${name}\\s*=\\s*(?:toset|setunion)\\(`, 'u').exec(source);
  assert.ok(opener, `${name} must remain a Terraform set local`);

  const open = source.indexOf('(', opener.index);
  let depth = 0;
  let cursor = open;
  for (; cursor < source.length; cursor += 1) {
    if (source[cursor] === '(') {
      depth += 1;
    } else if (source[cursor] === ')') {
      depth -= 1;
      if (depth === 0) {
        break;
      }
    }
  }
  assert.equal(depth, 0, `${name} must be a balanced set expression`);
  const expression = source.slice(open, cursor);

  return {
    literals: new Set(
      [...expression.matchAll(/"\$\{local\.secret_prefix\}-([^"]+)"/gu)].map((match) =>
        match[1].replace(secretPrefix, ''),
      ),
    ),
    // `local.x` outside any string literal: an operand this reader does not expand.
    unresolvedReferences: new Set(
      [...expression.replaceAll(/"(?:[^"\\]|\\.)*"/gu, '').matchAll(/\blocal\.([a-z0-9_]+)/gu)].map(
        (match) => match[1],
      ),
    ),
  };
}

function findHelm() {
  const candidates = [
    process.env.HELM_BIN,
    'helm',
    path.join(
      process.env.LOCALAPPDATA ?? '',
      'Microsoft',
      'WinGet',
      'Packages',
      'Helm.Helm_Microsoft.Winget.Source_8wekyb3d8bbwe',
      'windows-amd64',
      'helm.exe',
    ),
  ].filter(Boolean);

  for (const candidate of candidates) {
    const probe = childProcess.spawnSync(candidate, ['version', '--short'], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    if (probe.status === 0) {
      return candidate;
    }
  }

  throw new Error('helm binary not found; set HELM_BIN or install Helm');
}

function renderMaterializer() {
  const result = childProcess.spawnSync(
    findHelm(),
    [
      'template',
      'veyviz-product',
      chartPath,
      '--namespace',
      'veyviz-product',
      '-f',
      productValuesPath,
      '--show-only',
      'templates/gke-csi-runtime-secret-materializer.yaml',
      '--show-only',
      'templates/gke-csi-runtime-secret-materializer-provider-classes.yaml',
      '--set',
      'imagePolicy.requireDigestImages=false',
    ],
    { cwd: repoRoot, encoding: 'utf8', shell: false },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return yaml.loadAll(result.stdout).filter((document) => document?.kind);
}

function expectedGsaEmail(serviceAccount) {
  const base = `veyviz-${serviceAccount}`.replaceAll('_', '-').slice(0, 23).replace(/-$/u, '');
  const hash = crypto.createHash('sha1').update(serviceAccount).digest('hex').slice(0, 6);
  return `${base}-${hash}@veyviz-product.iam.gserviceaccount.com`;
}

test('operator-owned Terraform secrets are disjoint from random generation', () => {
  const source = fs.readFileSync(terraformSourcePath, 'utf8');
  const operatorOwned = terraformLocalSet(source, 'operator_owned_runtime_secret_names');
  const random = terraformLocalSet(source, 'random_runtime_secret_names');

  // Only the literal halves are compared, because that is all a lexer can honestly see.
  const overlap = [...operatorOwned.literals].filter((name) => random.literals.has(name));
  assert.deepEqual(overlap, []);

  // The blind spot, pinned rather than hidden: a name reaching either set through one of
  // these references is not covered above. Adding a reference must be a deliberate act
  // that updates this list, not a silent widening.
  assert.deepEqual([...operatorOwned.unresolvedReferences].sort(), []);
  assert.deepEqual([...random.unresolvedReferences].sort(), [
    'ingest_edge_proof_secret',
    'keycloak_realm_bootstrap_secret_names',
  ]);

  // Terraform's own check is the invariant that actually holds across the whole set,
  // references included, and it is what this test defers to.
  assert.match(
    source,
    /check "operator_owned_runtime_secrets_are_not_randomly_generated"[\s\S]*setintersection\(local\.operator_owned_runtime_secret_names, local\.random_runtime_secret_names\)/u,
  );
  for (const secret of disabledProviderSecrets) {
    assert.ok(
      operatorOwned.literals.has(secret),
      `${secret} must remain operator-owned when enabled`,
    );
  }
});

test('disabled provider secret shells and dormant IAM grants are absent', () => {
  const tfvars = JSON.parse(fs.readFileSync(tfvarsPath, 'utf8'));
  const productValues = yaml.load(fs.readFileSync(productValuesPath, 'utf8'));
  const secretNames = new Set(tfvars.secret_names);

  assert.equal(productValues.runtimePlaceholders['alerts-twilio-enabled'], 'false');
  assert.equal(productValues.runtimePlaceholders['forensics-processor-enabled'], 'false');
  assert.equal(productValues.runtimePlaceholders['report-summary-llm-enabled'], 'false');

  for (const suffix of disabledProviderSecrets) {
    const secretName = `${secretPrefix}${suffix}`;
    assert.equal(secretNames.has(secretName), false, `${secretName} shell must be absent`);
    assert.equal(
      Object.hasOwn(tfvars.secret_access_bindings, secretName),
      false,
      `${secretName} IAM binding must be absent`,
    );
  }
});

test('each CSI materializer GSA has only its exact Secret Manager grants', () => {
  const tfvars = JSON.parse(fs.readFileSync(tfvarsPath, 'utf8'));

  for (const [serviceAccount, expected] of Object.entries(materializers)) {
    assert.ok(tfvars.workload_service_accounts.includes(serviceAccount));
    const actualSecrets = Object.entries(tfvars.secret_access_bindings)
      .filter(([, readers]) => readers.includes(serviceAccount))
      .map(([secretName]) => secretName)
      .sort();
    const expectedSecrets = expected.secretSuffixes
      .map((suffix) => `${secretPrefix}${suffix}`)
      .sort();
    assert.deepEqual(actualSecrets, expectedSecrets, serviceAccount);
  }
});

test('web workload has exact IAM grants for every directly mounted CSI secret', () => {
  const tfvars = JSON.parse(fs.readFileSync(tfvarsPath, 'utf8'));
  const providerClasses = [];
  yaml.loadAll(fs.readFileSync(secretProviderClassesPath, 'utf8'), (document) => {
    if (document) providerClasses.push(document);
  });
  const provider = providerClasses.find(
    (document) =>
      document.kind === 'SecretProviderClass' &&
      document.metadata?.name === 'web-secret-manager-placeholder',
  );
  assert.ok(provider, 'web-secret-manager-placeholder must exist');

  const mountedSecrets = [
    ...provider.spec.parameters.secrets.matchAll(/\/secrets\/([^/]+)\/versions\//gu),
  ]
    .map((match) => match[1].replace('<secret-prefix>-', secretPrefix))
    .sort();
  const grantedSecrets = Object.entries(tfvars.secret_access_bindings)
    .filter(([, readers]) => readers.includes('web'))
    .map(([secretName]) => secretName)
    .sort();

  assert.deepEqual(grantedSecrets, mountedSecrets);
});

test('rendered materializer uses dedicated per-job RBAC without secret read/list', () => {
  const documents = renderMaterializer();
  const serviceAccounts = documents.filter((document) => document.kind === 'ServiceAccount');
  const roles = documents.filter((document) => document.kind === 'Role');
  const bindings = documents.filter((document) => document.kind === 'RoleBinding');
  const jobs = documents.filter((document) => document.kind === 'Job');
  const providerClasses = documents.filter((document) => document.kind === 'SecretProviderClass');

  assert.equal(serviceAccounts.length, 5);
  assert.equal(roles.length, 5);
  assert.equal(bindings.length, 5);
  assert.equal(jobs.length, 5);
  // One dedicated class per Job, never fewer: a Job sharing a service pod's class is what
  // forced three of them to run after the workloads that needed their Secret.
  assert.equal(providerClasses.length, 5);

  for (const [serviceAccount, expected] of Object.entries(materializers)) {
    const account = serviceAccounts.find((document) => document.metadata.name === serviceAccount);
    assert.equal(
      account?.metadata?.annotations?.['iam.gke.io/gcp-service-account'],
      expectedGsaEmail(serviceAccount),
    );

    const job = jobs.find(
      (document) => document.spec.template.spec.serviceAccountName === serviceAccount,
    );
    assert.ok(job, `Job for ${serviceAccount} must render`);
    // Identified by name, not by position and not by "the first CSI volume": a second CSI
    // volume added for anything else would otherwise be read as the secret source and the
    // assertion would pass on the wrong object.
    const mounted = job.spec.template.spec.volumes.find(
      (volume) => volume.name === 'secrets-store',
    );
    assert.ok(mounted?.csi, `Job for ${serviceAccount} must mount its SecretProviderClass`);
    assert.equal(mounted.csi.volumeAttributes.secretProviderClass, expected.secretProviderClass);
    // A volume nothing mounts delivers nothing, so the matching mount is part of the claim.
    const secretMount = job.spec.template.spec.containers
      .flatMap((container) => container.volumeMounts ?? [])
      .find((volumeMount) => volumeMount.name === 'secrets-store');
    assert.deepEqual(
      secretMount,
      { name: 'secrets-store', mountPath: '/mnt/secrets', readOnly: true },
      `Job for ${serviceAccount} must mount secrets-store read-only at /mnt/secrets`,
    );

    const binding = bindings.find((document) => document.subjects?.[0]?.name === serviceAccount);
    assert.ok(binding, `RoleBinding for ${serviceAccount} must render`);
    const role = roles.find((document) => document.metadata.name === binding.roleRef.name);
    assert.ok(role, `Role for ${serviceAccount} must render`);
    assert.deepEqual(role.rules, [
      { apiGroups: [''], resources: ['secrets'], verbs: ['create'] },
      {
        apiGroups: [''],
        resources: ['secrets'],
        resourceNames: [expected.secretName],
        verbs: ['delete'],
      },
    ]);
  }

  for (const serviceAccount of Object.keys(materializers)) {
    const expected = materializers[serviceAccount];
    const provider = providerClasses.find(
      (document) => document.metadata.name === expected.secretProviderClass,
    );
    assert.ok(provider, `${expected.secretProviderClass} must render`);
    const mountedSuffixes = [
      ...provider.spec.parameters.secrets.matchAll(/\/secrets\/([^/]+)\/versions\//gu),
    ]
      .map((match) => match[1].replace(secretPrefix, ''))
      .sort();
    assert.deepEqual(mountedSuffixes, [...expected.secretSuffixes].sort(), serviceAccount);
  }
  const grantedVerbs = roles.flatMap((role) => role.rules.flatMap((rule) => rule.verbs));
  assert.equal(grantedVerbs.includes('get'), false);
  assert.equal(grantedVerbs.includes('list'), false);
  assert.equal(
    bindings.some((binding) =>
      ['keycloak', 'integration-dispatcher', 'web', 'mediamtx', 'forensics-service'].includes(
        binding.subjects?.[0]?.name,
      ),
    ),
    false,
  );

  const forensicsJob = jobs.find(
    (job) => job.spec.template.spec.serviceAccountName === 'secret-materializer-forensics',
  );
  assert.doesNotMatch(JSON.stringify(forensicsJob), /FORENSICS_PROCESSOR_BEARER_TOKEN/u);
});

const stagingValuesPath = path.join(chartPath, 'veyviz-staging-premium-shared-cost.yaml');

function renderChart(valuesPath, releaseName) {
  const result = childProcess.spawnSync(
    findHelm(),
    [
      'template',
      releaseName,
      chartPath,
      '--namespace',
      releaseName,
      '-f',
      valuesPath,
      '--set',
      'imagePolicy.requireDigestImages=false',
    ],
    // The whole chart is tens of megabytes of YAML; the 1 MB spawnSync default would
    // truncate it into a parse error that reads like a chart bug.
    { cwd: repoRoot, encoding: 'utf8', shell: false, maxBuffer: 256 * 1024 * 1024 },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return yaml.loadAll(result.stdout).filter((document) => document?.kind);
}

const hookEvents = (document) =>
  String(document?.metadata?.annotations?.['helm.sh/hook'] ?? '')
    .split(',')
    .map((event) => event.trim())
    .filter(Boolean);

const hookWeight = (document) => Number(document?.metadata?.annotations?.['helm.sh/hook-weight']);

const deletePolicy = (document) =>
  String(document?.metadata?.annotations?.['helm.sh/hook-delete-policy'] ?? '');

// The whole `{resourceName, path}` pair, not just the Secret Manager name: the name says
// which secret is fetched, the path says which key the Job then writes into the Kubernetes
// Secret. Two classes naming the same secrets under different paths produce a Kubernetes
// Secret whose keys the workload does not read, which is the same outage as a missing one.
// Sorted, because ordering inside a SecretProviderClass means nothing.
const secretManagerEntries = (providerClass) =>
  (yaml.load(String(providerClass?.spec?.parameters?.secrets ?? '')) ?? [])
    .map((entry) => ({ resourceName: entry?.resourceName, path: entry?.path }))
    .sort((left, right) =>
      `${left.resourceName} ${left.path}`.localeCompare(`${right.resourceName} ${right.path}`),
    );

// Families whose service pods mount a main-phase class of their own, so the materializer
// class is a second spelling of the same Secret Manager list and the two must agree.
// Pinned rather than discovered: the previous guard compared only `if (serviceClass)`, so
// renaming or deleting a service class skipped the comparison entirely — the drift it
// exists to catch made it stop looking. A family that grows a service class must be added
// here, and the test says so rather than falling silent.
const serviceClassFamilies = new Set(['keycloak', 'integration-dispatcher', 'web']);

// Every Secret a workload takes as a required reference, from all three ways a pod can be
// blocked on one: env `secretKeyRef`, `envFrom.secretRef`, and a `secret` volume. `optional:
// true` is deliberately absent across this chart — a cell with no key must stop the pod
// rather than start one that refuses every request — so each of these is a pod that cannot
// start until something has written that Secret.
function requiredSecretConsumers(documents) {
  const required = new Map();
  const record = (name, optional, label) => {
    if (!name || optional === true || required.has(name)) return;
    required.set(name, label);
  };
  for (const document of documents) {
    const podSpec = document.spec?.template?.spec ?? {};
    const label = `${document.kind}/${document.metadata.name}`;
    for (const container of [...(podSpec.containers ?? []), ...(podSpec.initContainers ?? [])]) {
      for (const variable of container.env ?? []) {
        const reference = variable.valueFrom?.secretKeyRef;
        record(reference?.name, reference?.optional, label);
      }
      for (const source of container.envFrom ?? []) {
        record(source.secretRef?.name, source.secretRef?.optional, label);
      }
    }
    for (const volume of podSpec.volumes ?? []) {
      record(volume.secret?.secretName, volume.secret?.optional, label);
    }
  }
  return required;
}

for (const { profile, valuesPath, releaseName, materializerJobs } of [
  {
    profile: 'product',
    valuesPath: productValuesPath,
    releaseName: 'veyviz-product',
    materializerJobs: 5,
  },
  {
    profile: 'staging',
    valuesPath: stagingValuesPath,
    releaseName: 'veyviz-staging',
    materializerJobs: 6,
  },
]) {
  test(`a required materialized Secret is written before the workload that demands it (${profile})`, () => {
    const documents = renderChart(valuesPath, releaseName);
    const classes = documents.filter((document) => document.kind === 'SecretProviderClass');
    const jobs = documents.filter(
      (document) =>
        document.kind === 'Job' &&
        document.metadata?.labels?.['app.kubernetes.io/component'] === 'secret-materializer',
    );
    assert.equal(
      jobs.length,
      materializerJobs,
      `the ${profile} profile must render exactly ${materializerJobs} materializer Jobs`,
    );

    const requiredBy = requiredSecretConsumers(documents);

    // RBAC is the authority on which Secret each Job may write, so read the name from the
    // Role rather than from an argv position that could be reordered.
    const writtenByJob = new Map();
    for (const job of jobs) {
      const role = documents.find(
        (document) => document.kind === 'Role' && document.metadata.name === job.metadata.name,
      );
      assert.ok(role, `${job.metadata.name} must have its own Role`);
      const secretName = role.rules.flatMap((rule) => rule.resourceNames ?? [])[0];
      assert.ok(secretName, `${role.metadata.name} must name the Secret it may write`);
      assert.equal(
        writtenByJob.has(secretName),
        false,
        `${secretName} has two materializer Jobs; whichever runs second deletes the first one's work`,
      );
      writtenByJob.set(secretName, { job, role });
    }

    // The one-to-one mapping, and the direction a per-Job loop structurally cannot check:
    // iterating the Jobs that exist can never notice a required Secret whose Job was
    // deleted. Anything a pod requires is written either as an ordinary chart Secret in the
    // main phase or by a pre-hook Job here; there is no third writer. `secretObjects` on a
    // SecretProviderClass is not one — GKE's managed Secret Manager component does not
    // implement it, and both profiles disable SecretSync.
    const chartWritten = new Set(
      documents.filter((document) => document.kind === 'Secret').map((d) => d.metadata.name),
    );
    assert.deepEqual(
      [...requiredBy.keys()].filter((name) => !chartWritten.has(name)).sort(),
      [...writtenByJob.keys()].sort(),
      `on the ${profile} profile every Secret a pod takes as a required reference must be ` +
        'written by a pre-hook materializer Job or rendered as an ordinary chart Secret, and ' +
        'every materializer Job must write a Secret something requires. A name on the left ' +
        'only is a pod that waits 30 minutes for a Secret nothing creates and then --atomic ' +
        'rolls the release back; a name on the right only is a delete-then-recreate window ' +
        'opened for a Secret no pod needs.',
    );

    for (const [secretName, { job, role }] of writtenByJob) {
      const events = hookEvents(job);
      const consumer = requiredBy.get(secretName);

      // Unconditional. Nothing else writes these Secrets: `secretObjects` on a
      // SecretProviderClass is evaluated only when a POD mounts that class, and no pod
      // mounts a materializer class -- so the Job is always the sole writer, whatever the
      // class declares.
      assert.deepEqual(
        events,
        ['pre-install', 'pre-upgrade'],
        `${job.metadata.name} writes ${secretName}, which ${consumer ?? 'a workload'} takes as a ` +
          `required secretKeyRef, so it must run as a pre-* hook. It runs "${events.join(',')}", ` +
          'which Helm executes only after --wait has already given up on the workload -- and ' +
          'its prerequisites below are pre-hooks, so on the first upgrade the main phase ' +
          'deletes them and this Job then runs with no ServiceAccount and no RBAC.',
      );

      const className = job.spec.template.spec.volumes.find(
        (volume) => volume.name === 'secrets-store',
      )?.csi?.volumeAttributes?.secretProviderClass;
      assert.ok(className, `${job.metadata.name} must mount a secrets-store CSI volume`);

      // A materializer class must be the Job's alone. Sharing a service pod's class is
      // what made the class an ordinary main-phase resource and forced the Job to wait.
      const podMounters = documents.filter(
        (document) =>
          document.kind !== 'Job' &&
          (document.spec?.template?.spec?.volumes ?? []).some(
            (volume) => volume.csi?.volumeAttributes?.secretProviderClass === className,
          ),
      );
      assert.deepEqual(
        podMounters.map((document) => `${document.kind}/${document.metadata.name}`),
        [],
        `${className} is mounted by a workload as well as by ${job.metadata.name}, so it cannot ` +
          'be a hook without pulling the class out from under that workload',
      );
      const prerequisites = [
        classes.find((document) => document.metadata.name === className),
        documents.find(
          (document) =>
            document.kind === 'ServiceAccount' &&
            document.metadata.name === job.spec.template.spec.serviceAccountName,
        ),
        role,
        documents.find(
          (document) =>
            document.kind === 'RoleBinding' && document.metadata.name === job.metadata.name,
        ),
      ];

      for (const prerequisite of prerequisites) {
        assert.ok(prerequisite, `${job.metadata.name} must render every resource it mounts`);
        const label = `${prerequisite.kind}/${prerequisite.metadata.name}`;
        assert.deepEqual(
          hookEvents(prerequisite),
          events,
          `${label} is mounted by a pre-* Job, so the main release phase is too late to create it`,
        );
        assert.ok(
          hookWeight(prerequisite) < hookWeight(job),
          `${label} must carry a lower hook weight than ${job.metadata.name}`,
        );
        // Helm runs every hook in a weighted event to completion and only then makes its
        // `hook-succeeded` pass, so this is safe -- and it is required, because a hook
        // without it survives outside the release manifest and the first upgrade that
        // introduces it deletes it in the main phase as a resource that left the normal
        // manifest, stranding any later hook that still needs it.
        assert.match(
          deletePolicy(prerequisite),
          /hook-succeeded/u,
          `${label} must be cleaned up with its own hook event, or it outlives the release ` +
            'manifest and the main phase deletes it on the first upgrade',
        );
      }

      // The materializer class and the service class of the same family are two spellings
      // of one Secret Manager list. They are separate objects only because the service
      // class has to stay in the main phase for the pod that mounts it -- if their
      // contents drift, the Job writes a Kubernetes Secret missing a key the workload
      // reads, and the pod fails on a Secret that exists.
      const family = className.replace(/-runtime-secret-materializer$/u, '');
      const serviceClass = classes.find(
        (document) => document.metadata.name === `${family}-runtime-secret-provider`,
      );
      if (serviceClassFamilies.has(family)) {
        assert.ok(
          serviceClass,
          `${family}-runtime-secret-provider must render on the ${profile} profile: its pods ` +
            'mount it in the main phase, and without it there is nothing to compare ' +
            `${className} against, so the drift this guard exists to catch becomes invisible`,
        );
        assert.deepEqual(
          secretManagerEntries(classes.find((document) => document.metadata.name === className)),
          secretManagerEntries(serviceClass),
          `${className} and ${serviceClass.metadata.name} must fetch the same Secret Manager ` +
            'secrets under the same paths',
        );
      } else {
        assert.equal(
          serviceClass,
          undefined,
          `${family} grew a ${family}-runtime-secret-provider service class; add ${family} to ` +
            'serviceClassFamilies so the two are compared, instead of leaving the comparison ' +
            'silently skipped',
        );
      }

      // The preflight that keeps a failed materialization from erasing a working Secret.
      // It must come before the delete, validate exactly the files the create writes, and
      // never print the Secret body: `-o yaml` here would put every runtime secret in the
      // product into this pod's log, base64-encoded.
      const [preflight, ...restInit] = job.spec.template.spec.initContainers ?? [];
      const fromFileArgs = (container) =>
        (container?.args ?? []).filter((argument) => argument.startsWith('--from-file='));
      assert.equal(
        preflight?.name,
        'verify-runtime-secret-files',
        `${job.metadata.name} must preflight the mounted files before anything destructive runs`,
      );
      assert.ok(
        preflight.args.includes('--dry-run=client'),
        'the preflight must be --dry-run=client, or it stops being a preflight and becomes a ' +
          'second writer',
      );
      assert.deepEqual(
        preflight.args.filter((argument) => argument === '-o' || argument === 'name'),
        ['-o', 'name'],
        `${job.metadata.name} preflight must print only "secret/<name>"; -o yaml or -o json ` +
          'writes every mounted secret value into the pod log',
      );
      assert.ok(
        restInit.some((container) => container.name === 'delete-existing-runtime-secret'),
        'the delete must stay behind the preflight, or a missing mounted file still destroys ' +
          'the working Secret before anyone notices',
      );
      assert.deepEqual(
        fromFileArgs(preflight),
        fromFileArgs(
          job.spec.template.spec.containers.find(
            (container) => container.name === 'create-runtime-secret',
          ),
        ),
        `${job.metadata.name} preflight must validate exactly the files the create writes; ` +
          'validating a different set proves nothing about the one that runs after the delete',
      );
      assert.ok(
        fromFileArgs(preflight).length > 0,
        `${job.metadata.name} preflight must validate at least one mounted file`,
      );
    }
  });
}
