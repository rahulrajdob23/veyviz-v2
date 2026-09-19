import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const globalEdgeMain = readFileSync(
  path.join(repoRoot, 'deploy/terraform/modules/global-edge/main.tf'),
  'utf8',
);
const globalEdgeVariables = readFileSync(
  path.join(repoRoot, 'deploy/terraform/modules/global-edge/variables.tf'),
  'utf8',
);
const idpAdminIapEdgeVariables = readFileSync(
  path.join(repoRoot, 'deploy/terraform/modules/idp-admin-iap-edge/variables.tf'),
  'utf8',
);

function extractResourceBlock(source, type, name) {
  const startPattern = new RegExp(`resource\\s+"${type}"\\s+"${name}"\\s+\\{`);
  const startMatch = startPattern.exec(source);
  assert.ok(startMatch, `resource ${type}.${name} must exist`);
  let depth = 0;
  for (let index = startMatch.index; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(startMatch.index, index + 1);
      }
    }
  }
  throw new Error(`resource ${type}.${name} block is not closed`);
}

test('ingest edge injects trusted service-client ingress marker and strips spoofable client-cert headers', () => {
  const ingestUrlMap = extractResourceBlock(globalEdgeMain, 'google_compute_url_map', 'ingest');

  assert.match(
    globalEdgeMain,
    /name\s*=\s*"x-machine-ingress-kind"[\s\S]*?value\s*=\s*"service-client"/,
    'ingest route headers must mark requests as service-client ingress after frontend mTLS succeeds',
  );
  assert.match(
    globalEdgeMain,
    /name\s*=\s*"x-veyviz-ingest-edge-proof"[\s\S]*?value\s*=\s*var\.ingest_edge_proof/,
    'ingest route headers must inject the Terraform-owned edge proof before API Gateway trusts mTLS identity headers',
  );
  for (const headerName of [
    'x-veyviz-ingest-edge-proof',
    'x-machine-ingress-kind',
    'x-client-cert-verified',
    'x-client-cert-der-base64',
    'x-client-cert-fingerprint',
    'x-client-cert-subject',
    'x-client-cert-issuer',
    'x-client-cert-uri-sans',
    'x-client-cert-dnsname-sans',
  ]) {
    assert.match(
      globalEdgeMain,
      new RegExp(`"${headerName}"`),
      `ingest URL map must inject or replace verified ${headerName} before API Gateway trusts mTLS identity`,
    );
  }
  for (const headerName of ['x-client-cert-pem', 'x-client-cert-tenant']) {
    assert.match(
      globalEdgeMain,
      new RegExp(`"${headerName}"`),
      `ingest URL map must remove legacy caller-supplied ${headerName}`,
    );
  }
  assert.doesNotMatch(
    /ingest_client_cert_header_names\s*=\s*\[(?<body>[\s\S]*?)\]/.exec(globalEdgeMain)?.groups
      ?.body ?? '',
    /x-veyviz-ingest-edge-proof|x-machine-ingress-kind|x-client-cert-verified|x-client-cert-uri-sans/,
    'route-level remove list must not delete headers that the same route-level header action adds with replace=true',
  );
  assert.match(
    globalEdgeMain,
    /custom_request_headers\s*=\s*\[\]/,
    'ingest backend services must not rely on backend-service custom headers for client certificate identity propagation',
  );
  assert.match(
    ingestUrlMap,
    /priority\s*=\s*110[\s\S]*?header_action\s*\{[\s\S]*?request_headers_to_remove\s*=\s*local\.ingest_client_cert_header_names[\s\S]*?request_headers_to_add[\s\S]*?header_name\s*=\s*request_headers_to_add\.value\.name[\s\S]*?header_value\s*=\s*request_headers_to_add\.value\.value[\s\S]*?path_template_match\s*=\s*"\/connector-api\/\{path=\*\*\}"/,
    'connector-api traffic must strip spoofable headers and then inject LB-verified client-certificate headers at the route rule',
  );
});

test('Keycloak edge health checks use a public endpoint served by the Keycloak listener', () => {
  assert.match(
    globalEdgeMain,
    /keycloak\s*=\s*\{[\s\S]*?health_path\s*=\s*"\/keycloak\/realms\/master"/,
    'the public Keycloak backend must not probe the management-only /health endpoint on port 8080',
  );
  assert.match(
    idpAdminIapEdgeVariables,
    /variable\s+"keycloak_health_check_path"\s*\{[\s\S]*?default\s*=\s*"\/keycloak\/realms\/master"/,
    'the IAP Keycloak backend must use the same public readiness endpoint',
  );
});

test('ingest edge strips public path prefixes without creating double-slash backend paths', () => {
  for (const prefix of ['ingest-api', 'connector-api', 'ingest-bootstrap', 'connector-bootstrap']) {
    assert.match(
      globalEdgeMain,
      new RegExp(
        `path_template_match\\s*=\\s*"/${prefix}/\\{path=\\*\\*\\}"[\\s\\S]*?path_template_rewrite\\s*=\\s*"/\\{path\\}"`,
      ),
      `/${prefix} route must use path template rewriting so /${prefix}/api/... becomes /api/... rather than //api/...`,
    );
  }
});

test('ingest edge routes recording metadata ingest to the core gateway', () => {
  const ingestUrlMap = extractResourceBlock(globalEdgeMain, 'google_compute_url_map', 'ingest');

  assert.match(
    ingestUrlMap,
    /priority\s*=\s*11[\s\S]*?service\s*=\s*google_compute_backend_service\.edge\["ingest-api-core"\]\.self_link[\s\S]*?prefix_match\s*=\s*"\/ingest-api\/api\/media\/recordings"[\s\S]*?path_prefix_rewrite\s*=\s*"\/api\/media\/recordings"/,
    'recording ingest must route to api-gateway-core because recordings-service only admits core through the recordings network boundary',
  );
});

test('browser certificate rotation keeps the serving generation attached during DNS cutover', () => {
  const browserMapEntry = extractResourceBlock(
    globalEdgeMain,
    'google_certificate_manager_certificate_map_entry',
    'browser_admin',
  );

  assert.match(
    globalEdgeMain,
    /resource\s+"google_certificate_manager_certificate"\s+"browser_admin_rotation"[\s\S]*?for_each\s*=\s*var\.enable_browser_admin_edge\s*\?\s*var\.browser_admin_certificate_generations/,
    'Terraform must create independently named replacement certificates without destroying the currently attached generation',
  );
  assert.match(
    browserMapEntry,
    /certificates\s*=\s*concat\([\s\S]*?attach_legacy_browser_admin_certificate[\s\S]*?browser_admin_attached_certificate_generations/,
    'the certificate map must independently control managed and attached certificate generations',
  );
  assert.match(
    browserMapEntry,
    /setsubtract\(local\.requested_browser_admin_attached_certificate_generations,\s*var\.browser_admin_certificate_generations\)/,
    'Terraform must reject deleting a certificate generation before it is detached',
  );
  assert.match(
    browserMapEntry,
    /retain_legacy_browser_admin_certificate\s*&&\s*local\.attach_legacy_browser_admin_certificate[\s\S]*?length\(local\.browser_admin_attached_certificate_generations\)\s*>\s*0/,
    'Terraform must reject a certificate map with no attached generation',
  );
  assert.match(
    globalEdgeVariables,
    /browser_admin_certificate_generations[\s\S]*?\^\[a-z0-9\]\[a-z0-9-\]\{0,15\}\$/,
    'certificate generation names must be bounded before becoming GCP resource names',
  );
});

test('idp-admin supports deny, IAP, and legacy Cloud Armor allowlist routing without gating hub OIDC', () => {
  assert.match(
    globalEdgeMain,
    /idp_admin_backend_key\s*=\s*local\.idp_admin_iap_enabled\s*\?\s*"browser-keycloak-admin-iap"\s*:\s*\(local\.idp_admin_cloud_armor_enabled\s*&&\s*var\.cloud_armor_enabled\s*&&\s*length\(var\.idp_admin_allowed_cidrs\)\s*>\s*0\s*\?\s*"browser-keycloak"\s*:\s*"browser-api-core"\)/,
    'idp-admin must route to the IAP-only Keycloak backend in IAP mode, the public Keycloak backend only in Cloud Armor allowlist mode, and the deny/API backend otherwise',
  );
  assert.match(
    globalEdgeMain,
    /browser-keycloak-admin-iap\s*=\s*{[\s\S]*?service_key\s*=\s*"keycloak"[\s\S]*?iap\s*=\s*{[\s\S]*?enabled\s*=\s*true/,
    'IAP mode must create a separate Keycloak backend service so hub public OIDC stays on the non-IAP browser-keycloak backend',
  );
  assert.match(
    globalEdgeMain,
    /oauth2_client_id\s*=\s*iap\.value\.oauth2_client_id\s*==\s*""\s*\?\s*" "\s*:\s*iap\.value\.oauth2_client_id/,
    'empty idp-admin IAP OAuth client values must render the Google-managed OAuth unset sentinel, not literal empty credentials',
  );
  assert.match(
    globalEdgeMain,
    /oauth2_client_secret\s*=\s*iap\.value\.oauth2_client_secret\s*==\s*""\s*\?\s*" "\s*:\s*iap\.value\.oauth2_client_secret/,
    'empty idp-admin IAP OAuth secret values must render the Google-managed OAuth unset sentinel, not literal empty credentials',
  );
  assert.match(
    globalEdgeMain,
    /resource\s+"google_iap_web_backend_service_iam_member"\s+"idp_admin_accessors"/,
    'IAP access must be granted explicitly through IAM members',
  );
  assert.match(
    globalEdgeMain,
    /condition\s*=\s*!\(local\.idp_admin_iap_enabled\s*&&\s*length\(var\.idp_admin_iap_members\)\s*==\s*0\)/,
    'IAP mode must fail planning without at least one allowed member',
  );
});
