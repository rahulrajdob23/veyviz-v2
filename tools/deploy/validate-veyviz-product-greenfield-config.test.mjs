import assert from 'node:assert/strict';
import test from 'node:test';

import { EXTERNAL_IMAGES } from './generate-helm-image-values.mjs';
import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';
import {
  DEFAULT_PATHS,
  PROJECT_ID,
  TENANT_IDS,
  parseArgs,
  validateVeyvizProductGreenfieldConfig,
} from './validate-veyviz-product-greenfield-config.mjs';

const RUNTIME_KEYS = [
  'alerts-redis-host',
  'analytics-redis-host',
  'api-redis-host',
  'forensics-cloudsql-connection-name',
  'forensics-cloudsql-postgres-host-or-proxy',
  'forensics-cloudsql-private-ip',
  'forensics-redis-ip',
  'integration-dispatcher-redis-ip',
  'keycloak-cloudsql-connection-name',
  'live-video-redis-ip',
  'mediamtx-webrtc-turn-url-overlay',
  'topology-redis-host',
  'turn-external-ip-overlay-only',
  'turn-uris-overlay',
  'watchlist-redis-host',
];

const SPAREMATE_TENANT = {
  realm: 'sparemate',
  displayName: 'Sparemate',
  discovery: {
    emails: ['sparemate-admin@veyviz.com', 'sparemate-viewer@veyviz.com'],
    emailDomains: [],
  },
  keycloak: {
    adminUsername: 'sparemate-admin@veyviz.com',
    viewerUsername: 'sparemate-viewer@veyviz.com',
    adminPasswordSecret: 'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-admin-password',
    viewerPasswordSecret:
      'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-viewer-password',
    workloadServiceAccount: 'keycloak-bootstrap-sparemate',
  },
  report: {
    siteName: 'Sparemate',
    siteLocation: 'sparemate-veyviz-product',
    preparedFor: 'Sparemate Operations',
    siteScope: 'pre-onboarding',
  },
  modules: {
    dashboard: true,
    alerts: true,
    watchlist: true,
    analytics: true,
    live: true,
    lnpr: true,
    recordings: true,
    operationsLedger: false,
    forensics: false,
    siteTopology: true,
    iam: true,
    settings: true,
  },
};

const SPAREMATE_REALM = {
  realm: 'sparemate',
  displayName: 'Sparemate',
  adminUsername: 'sparemate-admin@veyviz.com',
  viewerUsername: 'sparemate-viewer@veyviz.com',
};

function validInputs() {
  const runtimePlaceholders = Object.fromEntries(
    RUNTIME_KEYS.map((key) => [key, 'TERRAFORM_OUTPUT_REQUIRED']),
  );
  Object.assign(runtimePlaceholders, {
    'tenant-realm-overlay': 'kgf-studio',
    'keycloak-allowed-tenants-overlay': TENANT_IDS.join(','),
    'project-id': PROJECT_ID,
    'gcs-project-id': PROJECT_ID,
    namespace: PROJECT_ID,
    'secret-prefix': 'veyviz-product-premium-cell',
    'alerts-email-enabled': 'false',
    'alerts-twilio-enabled': 'false',
    'forensics-processor-enabled': 'false',
    'report-email-enabled': 'false',
    'report-summary-llm-enabled': 'false',
  });

  return {
    tfvars: {
      gcp_project_id: PROJECT_ID,
      tenant_id: PROJECT_ID,
      kubernetes_namespace: PROJECT_ID,
      cluster_name: 'veyviz-product-gke-asia-south1',
      artifact_registry_location: 'asia-south1',
      artifact_registry_repository: 'veyviz',
      node_pools: {
        'app-e2': {
          location_policy: 'BALANCED',
          machine_type: 'e2-standard-4',
          node_locations: ['asia-south1-a', 'asia-south1-b'],
          total_max_node_count: 6,
          total_min_node_count: 1,
        },
        'rollout-e2': {
          location_policy: 'BALANCED',
          machine_type: 'e2-standard-2',
          node_locations: ['asia-south1-b'],
          total_max_node_count: 1,
          total_min_node_count: 1,
        },
      },
      edge_enable_browser_admin_edge: true,
      edge_browser_admin_domains: ['hub.veyviz.com'],
      edge_hub_domains: ['hub.veyviz.com'],
      secret_names: [
        'veyviz-product-premium-cell-tailscale-oauth-client-id',
        'veyviz-product-premium-cell-tailscale-oauth-client-secret',
        'veyviz-product-premium-cell-forensics-db-password',
        'veyviz-product-premium-cell-forensics-service-jwt-secret',
        'veyviz-product-premium-cell-forensics-service-jwt-secrets',
        'veyviz-product-premium-cell-api-internal-service-token',
        'veyviz-product-premium-cell-keycloak-mobile-native-direct-client-secret',
        'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-admin-password',
        'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-viewer-password',
      ],
      keycloak_realm_bootstrap_credentials: {
        sparemate: {
          admin_password_secret_name:
            'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-admin-password',
          viewer_password_secret_name:
            'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-viewer-password',
        },
      },
      secret_access_bindings: {
        'veyviz-product-premium-cell-api-internal-service-token': [
          'api-gateway-core',
          'keycloak-bootstrap-sparemate',
        ],
        'veyviz-product-premium-cell-keycloak-mobile-native-direct-client-secret': [
          'api-gateway-core',
          'keycloak-bootstrap-sparemate',
        ],
        'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-admin-password': [
          'keycloak-bootstrap-sparemate',
        ],
        'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-viewer-password': [
          'keycloak-bootstrap-sparemate',
        ],
        'veyviz-product-premium-cell-tailscale-oauth-client-id': ['tailscale-operator'],
        'veyviz-product-premium-cell-tailscale-oauth-client-secret': ['tailscale-operator'],
        'veyviz-product-premium-cell-forensics-db-password': [
          'forensics-service',
          'secret-materializer-forensics',
        ],
        'veyviz-product-premium-cell-forensics-service-jwt-secret': [
          'api-gateway-core',
          'forensics-service',
          'secret-materializer-forensics',
        ],
        'veyviz-product-premium-cell-forensics-service-jwt-secrets': [
          'api-gateway-core',
          'forensics-service',
          'secret-materializer-forensics',
        ],
      },
      workload_service_accounts: ['tailscale-operator', 'keycloak-bootstrap-sparemate'],
      workload_identity_namespaces: { 'tailscale-operator': 'tailscale' },
      workload_identity_service_account_names: { 'tailscale-operator': 'operator' },
    },
    backend: 'bucket = "veyviz-tfstate-veyviz-product"\nprefix = "premium-shared-cost"\n',
    helm: {
      runtimeBundle: { profile: 'cost-cell' },
      autoscaling: {
        hpa: {
          workloads: Object.fromEntries(
            [
              'web',
              'api-gateway-core',
              'api-gateway-alerts',
              'topology-service',
              'signaling',
              'mobile-experience-service',
            ].map((workload) => [workload, { minReplicas: 1 }]),
          ),
        },
      },
      machineIngress: { tailscale: { gateway: { replicas: 2 } } },
      global: {
        gcpProjectId: PROJECT_ID,
        imageRegistry: `asia-south1-docker.pkg.dev/${PROJECT_ID}/veyviz`,
      },
      tenant: { id: PROJECT_ID, namespace: PROJECT_ID },
      publicAppIngress: { enabled: false },
      terraformEdgeServices: { enabled: true },
      mobileApi: {
        enabled: true,
        nativeCredentialClientEnabled: true,
        nativeCredentialLoginEnabled: true,
        nativeCredentialLoginAllowedTenants: ['kgf-studio', 'pukalakkatt-builders', 'sparemate'],
        streamEnabled: true,
        recordingExportEnabled: true,
        lnprEnabled: true,
        allowedTenants: [...TENANT_IDS],
      },
      tenantCatalog: {
        tenants: TENANT_IDS.map((realm) =>
          realm === 'sparemate' ? structuredClone(SPAREMATE_TENANT) : { realm },
        ),
      },
      keycloakBootstrap: {
        extraRealms: TENANT_IDS.filter((realm) => realm !== 'kgf-studio').map((realm) =>
          realm === 'sparemate' ? structuredClone(SPAREMATE_REALM) : { realm },
        ),
      },
      workloadIdentity: {
        deriveGoogleServiceAccounts: ['keycloak-bootstrap-sparemate'],
      },
      runtimePlaceholders,
      imagePolicy: { requireDigestImages: true },
      images: Object.fromEntries(
        EXPECTED_IMAGES.map((image) => [
          image,
          {
            repository: `asia-south1-docker.pkg.dev/${PROJECT_ID}/veyviz/${image}`,
            digest: '',
          },
        ]),
      ),
      operationsLedger: { rolloutNonce: '' },
      internalHttpPki: { expectedCaSha256: '', rotation: { nonce: '' } },
    },
    sourceTexts: {},
  };
}

function validate(inputs) {
  return validateVeyvizProductGreenfieldConfig(inputs);
}

function issueText(result) {
  return result.issues.join('\n');
}

test('accepts a strict inert greenfield base profile', () => {
  const result = validate(validInputs());
  assert.equal(result.valid, true, issueText(result));
  assert.deepEqual(result.issues, []);
});

test('rejects a single machine-ingress replica, which its disruption budget can never drain', () => {
  const inputs = validInputs();
  inputs.helm.machineIngress.tailscale.gateway.replicas = 1;
  const result = validate(inputs);
  assert.equal(result.valid, false);
  assert.ok(
    result.issues.some((issue) =>
      issue.includes('helm.machineIngress.tailscale.gateway.replicas must equal 2'),
    ),
    issueText(result),
  );
});

test('rejects wrong project identity and legacy project, resource, IP, nonce, and CA state', () => {
  const cases = [
    ['project', (inputs) => (inputs.tfvars.gcp_project_id = 'vevyiz-tenants')],
    [
      'resource',
      (inputs) =>
        (inputs.helm.publicAppIngress = { staticIpName: 'vevyiz-tenants-browser-admin-ip' }),
    ],
    ['IP', (inputs) => (inputs.helm.runtimePlaceholders['api-redis-host'] = '10.176.202.147')],
    [
      'nonce',
      (inputs) => (inputs.helm.operationsLedger.rolloutNonce = 'tpc-ledger-replay-20260711'),
    ],
    [
      'CA fingerprint',
      (inputs) =>
        (inputs.helm.internalHttpPki.expectedCaSha256 =
          '6afafe66ef025599023bf59e48532ec33abc34e3b307622bb86db1113fb4fed2'),
    ],
  ];

  for (const [name, mutate] of cases) {
    const inputs = validInputs();
    mutate(inputs);
    const result = validate(inputs);
    assert.equal(result.valid, false, `${name} leakage should fail`);
    assert.match(issueText(result), /legacy|must equal|must be empty|TERRAFORM_OUTPUT_REQUIRED/i);
  }
});

test('requires four exact tenant IDs across mobile, catalog, Keycloak, and runtime allowlist', () => {
  const inputs = validInputs();
  inputs.helm.mobileApi.allowedTenants.push('demo');
  inputs.helm.tenantCatalog.tenants.pop();
  inputs.helm.keycloakBootstrap.extraRealms[0].realm = 'legacy-tenant';
  inputs.helm.runtimePlaceholders['keycloak-allowed-tenants-overlay'] = 'kgf-studio';

  const result = validate(inputs);
  assert.equal(result.valid, false);
  assert.equal(result.issues.filter((issue) => issue.includes('must contain exactly')).length, 4);
});

test('requires the independent Sparemate contract and rejects Indian Oil activation', () => {
  const inputs = validInputs();
  const tenant = inputs.helm.tenantCatalog.tenants.find((entry) => entry.realm === 'sparemate');
  tenant.displayName = 'Indian Oil Corporation';
  tenant.discovery.emails = ['indianoil@veyviz.com'];
  tenant.modules.operationsLedger = true;
  tenant.keycloak.adminPasswordSecret = 'shared-bootstrap-password';
  inputs.helm.mobileApi.allowedTenants.push('indian-oil-corp');
  inputs.helm.mobileApi.nativeCredentialLoginAllowedTenants = [
    'kgf-studio',
    'pukalakkatt-builders',
    'indian-oil-corp',
  ];
  inputs.helm.runtimePlaceholders['keycloak-allowed-tenants-overlay'] += ',indian-oil-corp';
  inputs.helm.workloadIdentity.deriveGoogleServiceAccounts = [];

  const result = validate(inputs);
  assert.equal(result.valid, false);
  assert.match(issueText(result), /sparemate\.displayName/);
  assert.match(issueText(result), /sparemate\.discovery\.emails/);
  assert.match(issueText(result), /sparemate\.modules\.operationsLedger/);
  assert.match(issueText(result), /sparemate\.keycloak\.adminPasswordSecret/);
  assert.match(issueText(result), /keycloak-bootstrap-sparemate/);
  assert.match(issueText(result), /mobileApi\.nativeCredentialLoginAllowedTenants/);
  assert.match(issueText(result), /quarantined tenant indian-oil-corp/);
});

test('requires a tenant bootstrap identity to agree across Helm and Terraform', () => {
  const cases = [
    [
      'tfvars.workload_service_accounts',
      (inputs) =>
        (inputs.tfvars.workload_service_accounts = inputs.tfvars.workload_service_accounts.filter(
          (account) => account !== 'keycloak-bootstrap-sparemate',
        )),
    ],
    [
      'tfvars.keycloak_realm_bootstrap_credentials',
      (inputs) => delete inputs.tfvars.keycloak_realm_bootstrap_credentials.sparemate,
    ],
    [
      'tfvars.secret_names',
      (inputs) =>
        (inputs.tfvars.secret_names = inputs.tfvars.secret_names.filter(
          (name) => !name.includes('keycloak-bootstrap-sparemate'),
        )),
    ],
    [
      'tfvars.secret_access_bindings',
      (inputs) =>
        delete inputs.tfvars.secret_access_bindings[
          'veyviz-product-premium-cell-keycloak-bootstrap-sparemate-admin-password'
        ],
    ],
    [
      'shared secret binding',
      (inputs) =>
        (inputs.tfvars.secret_access_bindings[
          'veyviz-product-premium-cell-api-internal-service-token'
        ] = ['web']),
    ],
  ];

  for (const [surface, mutate] of cases) {
    const inputs = validInputs();
    mutate(inputs);
    const result = validate(inputs);
    assert.equal(result.valid, false, `${surface} omission should fail`);
    assert.match(issueText(result), /tenant sparemate:/);
  }
});

test('requires Terraform grants for every Forensics materializer input', () => {
  const inputs = validInputs();
  inputs.tfvars.secret_access_bindings['veyviz-product-premium-cell-forensics-db-password'] = [
    'forensics-service',
  ];
  inputs.tfvars.secret_access_bindings['veyviz-product-premium-cell-forensics-service-jwt-secret'] =
    ['api-gateway-core', 'forensics-service'];
  inputs.tfvars.secret_access_bindings[
    'veyviz-product-premium-cell-forensics-service-jwt-secrets'
  ] = ['api-gateway-core', 'forensics-service'];

  const result = validate(inputs);
  assert.equal(result.valid, false);
  assert.equal(
    result.issues.filter((issue) => issue.includes('must include secret-materializer-forensics'))
      .length,
    3,
  );
});

test('requires the complete mobile feature and exact app plus rollout node pools', () => {
  const inputs = validInputs();
  inputs.helm.mobileApi.enabled = false;
  inputs.helm.mobileApi.nativeCredentialLoginEnabled = false;
  inputs.helm.mobileApi.recordingExportEnabled = false;
  inputs.tfvars.node_pools['app-e2'].machine_type = 'e2-standard-2';
  inputs.tfvars.node_pools['app-e2'].node_locations = ['asia-south1-a'];
  inputs.tfvars.node_pools['app-e2'].total_min_node_count = 2;
  inputs.tfvars.node_pools['app-e2'].min_node_count = 1;
  inputs.helm.autoscaling.hpa.workloads.web.minReplicas = 2;
  inputs.tfvars.node_pools.extra = {
    machine_type: 'e2-standard-4',
    node_locations: ['asia-south1-a', 'asia-south1-b'],
  };
  inputs.tfvars.node_pools['rollout-e2'].machine_type = 'e2-standard-4';
  inputs.tfvars.node_pools['rollout-e2'].node_locations = ['asia-south1-a'];
  inputs.tfvars.node_pools['rollout-e2'].total_min_node_count = 0;
  inputs.tfvars.node_pools['rollout-e2'].total_max_node_count = 2;
  inputs.tfvars.node_pools['rollout-e2'].min_node_count = 1;

  const result = validate(inputs);
  assert.equal(result.valid, false);
  assert.match(issueText(result), /mobileApi\.enabled/);
  assert.match(issueText(result), /nativeCredentialLoginEnabled/);
  assert.match(issueText(result), /recordingExportEnabled/);
  assert.match(issueText(result), /machine_type/);
  assert.match(issueText(result), /node_locations/);
  assert.match(issueText(result), /total_min_node_count/);
  assert.match(issueText(result), /per-zone min_node_count/);
  assert.match(issueText(result), /web\.minReplicas/);
  assert.match(issueText(result), /node_pools must contain exactly app-e2, rollout-e2/);
  assert.match(issueText(result), /rollout-e2\.machine_type/);
  assert.match(issueText(result), /rollout-e2\.node_locations/);
  assert.match(issueText(result), /rollout-e2\.total_min_node_count/);
  assert.match(issueText(result), /rollout-e2\.total_max_node_count/);
  assert.match(issueText(result), /rollout-e2 must use total node autoscaling/);
});

test('allows non-secret provider metadata but keeps providers disabled in the base profile', () => {
  const inputs = validInputs();
  Object.assign(inputs.helm.runtimePlaceholders, {
    'alerts-email-enabled': 'false',
    'alerts-smtp-user': 'acb0bc001@smtp-brevo.com',
    'alerts-aisensy-api-base-url': 'https://backend.aisensy.com/campaign/t1/api/v2',
    'report-summary-llm-provider': 'openai',
    'smtp-host': 'smtp-relay.brevo.com',
  });
  const result = validate(inputs);
  assert.equal(result.valid, true, issueText(result));

  inputs.helm.runtimePlaceholders['alerts-email-enabled'] = 'true';
  const enabled = validate(inputs);
  assert.equal(enabled.valid, false);
  assert.match(issueText(enabled), /must be disabled/);
});

test('base profile requires digest enforcement and rejects every stale first-party digest', () => {
  const inputs = validInputs();
  inputs.helm.imagePolicy.requireDigestImages = false;
  inputs.helm.images.web.digest = `sha256:${'a'.repeat(64)}`;

  const result = validate(inputs);
  assert.equal(result.valid, false);
  assert.match(issueText(result), /imagePolicy\.requireDigestImages must be true/);
  assert.match(issueText(result), /images\.web\.digest must be empty/);
});

test('requires Terraform-owned public edge without a competing GKE ingress', () => {
  const inputs = validInputs();
  inputs.helm.publicAppIngress.enabled = true;
  inputs.helm.terraformEdgeServices.enabled = false;

  const result = validate(inputs);
  assert.equal(result.valid, false);
  assert.match(issueText(result), /publicAppIngress\.enabled/);
  assert.match(issueText(result), /terraformEdgeServices\.enabled/);
});

test('rejects an app DNS address without a matching Terraform browser edge', () => {
  const inputs = validInputs();
  // These two must be a domain the edge is NOT expected to serve. The hostname rename
  // rewrote them to the expected one, which quietly turned both domain assertions into
  // tautologies; do not "tidy" them back to hub.veyviz.com.
  inputs.tfvars.edge_enable_browser_admin_edge = false;
  inputs.tfvars.edge_browser_admin_domains = ['stale-edge.veyviz.com'];
  inputs.tfvars.edge_hub_domains = ['stale-edge.veyviz.com'];

  const result = validate(inputs);
  assert.equal(result.valid, false);
  assert.match(issueText(result), /edge_enable_browser_admin_edge/);
  assert.match(issueText(result), /edge_browser_admin_domains/);
  assert.match(issueText(result), /edge_hub_domains/);
});

test('accepts a complete generated Terraform runtime overlay', () => {
  const inputs = validInputs();
  inputs.runtimeOverlay = {
    global: {
      gcpProjectId: PROJECT_ID,
      imageRegistry: `asia-south1-docker.pkg.dev/${PROJECT_ID}/veyviz`,
    },
    tenant: { namespace: PROJECT_ID },
    runtimePlaceholders: Object.fromEntries(
      RUNTIME_KEYS.map((key, index) => [key, key.includes('port') ? '6379' : `generated-${index}`]),
    ),
  };
  Object.assign(inputs.runtimeOverlay.runtimePlaceholders, {
    'project-id': PROJECT_ID,
    'gcs-project-id': PROJECT_ID,
    namespace: PROJECT_ID,
    'secret-prefix': 'veyviz-product-premium-cell',
  });

  const result = validate(inputs);
  assert.equal(result.valid, true, issueText(result));

  inputs.runtimeOverlay.runtimePlaceholders['api-redis-host'] = 'TERRAFORM_OUTPUT_REQUIRED';
  inputs.runtimeOverlay.images = {};
  const invalid = validate(inputs);
  assert.equal(invalid.valid, false);
  assert.match(issueText(invalid), /must contain Terraform output/);
  assert.match(issueText(invalid), /runtimeOverlay\.images is not allowed/);
});

test('accepts a complete generated digest overlay and rejects missing or cross-project images', () => {
  const inputs = validInputs();
  inputs.digestOverlay = {
    imagePolicy: { requireDigestImages: true },
    images: Object.fromEntries(
      [...EXPECTED_IMAGES, ...EXTERNAL_IMAGES].map((image, index) => [
        image,
        {
          repository: `asia-south1-docker.pkg.dev/${PROJECT_ID}/veyviz/${image}`,
          digest: `sha256:${index.toString(16).padStart(64, '0')}`,
        },
      ]),
    ),
  };

  const result = validate(inputs);
  assert.equal(result.valid, true, issueText(result));

  delete inputs.digestOverlay.images.web;
  inputs.digestOverlay.images['api-gateway'].repository =
    'asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz/api-gateway';
  const invalid = validate(inputs);
  assert.equal(invalid.valid, false);
  assert.match(issueText(invalid), /digestOverlay\.images\.web/);
  assert.match(issueText(invalid), /legacy vevyiz-tenants resource reference/);
});

test('CLI defaults to the canonical profile and accepts generated overlay flags', () => {
  assert.deepEqual(parseArgs([]), {
    ...DEFAULT_PATHS,
    runtimeOverlay: '',
    digestOverlay: '',
    json: false,
    errors: [],
  });
  assert.deepEqual(
    parseArgs(['--runtime-overlay', 'runtime.yaml', '--digest-overlay', 'digests.yaml', '--json']),
    {
      ...DEFAULT_PATHS,
      runtimeOverlay: 'runtime.yaml',
      digestOverlay: 'digests.yaml',
      json: true,
      errors: [],
    },
  );
  assert.deepEqual(parseArgs(['--wat']), {
    ...DEFAULT_PATHS,
    runtimeOverlay: '',
    digestOverlay: '',
    json: false,
    errors: ['unknown argument --wat'],
  });
});
