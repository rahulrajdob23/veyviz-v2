import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import yaml from 'js-yaml';

import { buildHelmRuntimeValues, parseArgs } from './generate-terraform-helm-runtime-values.mjs';

const runtimeValue = {
  project_id: 'veyviz-product',
  namespace: 'veyviz-product',
  registry: 'asia-south1-docker.pkg.dev/veyviz-product/veyviz',
  secret_prefix: 'veyviz-product-premium-cell',
  bucket_names: [
    'veyviz-product-alerts',
    'veyviz-product-mongodb-backups',
    'veyviz-product-recordings',
    'veyviz-product-reports',
    'veyviz-product-watchlist',
  ],
  backend_neg_names: {
    web: 'veyviz-product-web',
    keycloak: 'veyviz-product-keycloak',
    'api-core': 'veyviz-product-ingest-api-gateway-core',
    'api-alerts': 'veyviz-product-ingest-api-gateway-alerts',
    signaling: 'veyviz-product-signaling',
    'mqtt-bridge': 'veyviz-product-mqtt-bridge',
  },
  browser_ip: { name: 'veyviz-product-browser-admin-ip', address: '34.100.1.2' },
  redis: {
    auth: { host: '10.20.0.2', port: 6379 },
    main: { host: '10.20.0.3', port: 6379 },
  },
  cloud_sql: {
    keycloak: {
      connection_name: 'veyviz-product:asia-south1:keycloak-pg',
      private_ip: '10.30.0.2',
    },
    forensics: {
      connection_name: 'veyviz-product:asia-south1:forensics-pg',
      private_ip: '10.30.0.3',
    },
  },
  turn: { name: 'veyviz-product-turn-ip', ip: '34.100.1.3' },
};

function terraformOutput(value = runtimeValue, sensitive = false) {
  return { helm_runtime_values: { sensitive, type: ['object', {}], value } };
}

function fixedFourIpTerraformOutput(value = runtimeValue, sensitive = false) {
  return {
    helm_runtime_values: { sensitive: false, type: ['object', {}], value },
    helm_media_runtime_values: {
      sensitive,
      type: ['object', {}],
      value: {
        shared_media_ip: {
          name: 'veyviz-product-shared-media-ip',
          address: '34.100.1.4',
        },
        cloud_nat_ip: {
          name: 'veyviz-product-cloud-nat-ip',
          address: '34.100.1.5',
        },
      },
    },
  };
}

test('builds the safe Terraform-derived Helm runtime overlay', () => {
  const result = buildHelmRuntimeValues(terraformOutput());

  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.deepEqual(result.values.global, {
    gcpProjectId: 'veyviz-product',
    imageRegistry: 'asia-south1-docker.pkg.dev/veyviz-product/veyviz',
  });
  assert.deepEqual(result.values.tenant, { namespace: 'veyviz-product' });
  assert.equal(result.values.publicAppIngress.staticIpName, 'veyviz-product-browser-admin-ip');
  assert.equal(result.values.mongodb.backup.bucket, 'veyviz-product-mongodb-backups');
  assert.equal(result.values.runtimePlaceholders['alerts-gcs-bucket'], 'veyviz-product-alerts');
  assert.equal(result.values.runtimePlaceholders['api-redis-host'], '10.20.0.3');
  assert.equal(result.values.runtimePlaceholders['api-redis-port'], '6379');
  assert.equal(
    result.values.runtimePlaceholders['keycloak-cloudsql-connection-name'],
    'veyviz-product:asia-south1:keycloak-pg',
  );
  assert.equal(result.values.runtimePlaceholders['forensics-cloudsql-private-ip'], '10.30.0.3');
  assert.equal(result.values.runtimePlaceholders['turn-external-ip-overlay-only'], '34.100.1.3');
  assert.equal(
    result.values.runtimePlaceholders['neg-api-core-name'],
    'veyviz-product-ingest-api-gateway-core',
  );
  assert.doesNotMatch(JSON.stringify(result.values), /10\.20\.0\.2/);
});

test('omits optional infrastructure that Terraform did not create', () => {
  const value = structuredClone(runtimeValue);
  value.browser_ip = { name: null, address: null };
  value.redis = { auth: { host: null, port: null }, main: { host: null, port: null } };
  value.cloud_sql = {
    keycloak: { connection_name: null, private_ip: null },
    forensics: { connection_name: null, private_ip: null },
  };
  value.turn = { name: null, ip: null };
  value.bucket_names = [];

  const result = buildHelmRuntimeValues(terraformOutput(value));

  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.equal(result.values.publicAppIngress, undefined);
  assert.equal(result.values.mongodb, undefined);
  assert.equal(result.values.runtimePlaceholders['api-redis-host'], undefined);
  assert.equal(result.values.runtimePlaceholders['turn-uris-overlay'], undefined);
});

test('accepts the raw JSON form of terraform output -json helm_runtime_values', () => {
  const result = buildHelmRuntimeValues(runtimeValue);

  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.equal(result.values.global.gcpProjectId, 'veyviz-product');
  assert.equal(result.values.runtimePlaceholders['neg-web-name'], 'veyviz-product-web');
});

test('fixed-four-IP output binds every public media backend to the shared media address', () => {
  const value = structuredClone(runtimeValue);
  value.turn = { name: null, ip: null };

  const result = buildHelmRuntimeValues(fixedFourIpTerraformOutput(value));

  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.equal(
    result.values.machineIngress.publicLb.annotations[
      'networking.gke.io/load-balancer-ip-addresses'
    ],
    'veyviz-product-shared-media-ip',
  );
  assert.equal(
    result.values.runtimePlaceholders['turn-static-ip-name-overlay-only'],
    'veyviz-product-shared-media-ip',
  );
  assert.equal(result.values.runtimePlaceholders['turn-external-ip-overlay-only'], '34.100.1.4');
  assert.equal(
    result.values.runtimePlaceholders['turn-uris-overlay'],
    'turn:turn.veyviz.com:3478?transport=udp,turn:turn.veyviz.com:3478?transport=tcp,turns:turn.veyviz.com:5349?transport=tcp',
  );
  assert.equal(result.values.runtimePlaceholders['stun-uris-overlay'], 'stun:turn.veyviz.com:3478');
  assert.equal(
    result.values.runtimePlaceholders['mediamtx-webrtc-turn-url-overlay'],
    'turn:turn.veyviz-product.svc.cluster.local:3478?transport=tcp',
  );
  assert.equal(
    result.values.machineIngress.tailscale.rtspPublicBase,
    'rtsps://stream-ingest.veyviz.com:8555',
  );
  assert.equal(
    result.values.machineIngress.tailscale.mqttPublicUrl,
    'mqtts://mqtt-ingest.veyviz.com:8883',
  );
  assert.doesNotMatch(JSON.stringify(result.values), /34\.100\.1\.3/);
});

test('separate raw media output from Terraform binds the fixed-four-IP runtime', () => {
  const value = structuredClone(runtimeValue);
  value.turn = { name: null, ip: null };
  const media = fixedFourIpTerraformOutput(value).helm_media_runtime_values.value;
  const result = buildHelmRuntimeValues(value, media);

  assert.equal(result.valid, true, result.issues.join('\n'));
  assert.equal(result.values.runtimePlaceholders['turn-external-ip-overlay-only'], '34.100.1.4');
  assert.equal(
    result.values.machineIngress.publicLb.annotations[
      'networking.gke.io/load-balancer-ip-addresses'
    ],
    'veyviz-product-shared-media-ip',
  );
});

test('fixed-four-IP media output is non-sensitive and cannot disagree with the legacy TURN IP', () => {
  const sensitive = buildHelmRuntimeValues(fixedFourIpTerraformOutput(runtimeValue, true));
  assert.equal(sensitive.valid, false);
  assert.match(
    sensitive.issues.join('\n'),
    /helm_media_runtime_values must be explicitly non-sensitive/,
  );

  const disagreeing = buildHelmRuntimeValues(fixedFourIpTerraformOutput(runtimeValue));
  assert.equal(disagreeing.valid, false);
  assert.match(
    disagreeing.issues.join('\n'),
    /legacy turn address must not differ from shared media address/,
  );
});

test('rejects sensitive, secret-like, credential-bearing, and PEM-bearing runtime data', () => {
  const sensitive = buildHelmRuntimeValues(terraformOutput(runtimeValue, true));
  assert.equal(sensitive.valid, false);
  assert.match(sensitive.issues.join('\n'), /explicitly non-sensitive/);

  for (const [key, value] of [
    ['password', 'do-not-emit'],
    ['unexpected', 'mongodb://user:pass@mongodb:27017/db'],
    ['unexpected', '-----BEGIN PRIVATE KEY-----'],
  ]) {
    const polluted = { ...runtimeValue, [key]: value };
    const result = buildHelmRuntimeValues(terraformOutput(polluted));
    assert.equal(result.valid, false);
    assert.equal(result.values, null);
    assert.match(result.issues.join('\n'), /not permitted|unexpected|credential|PEM/);
  }
});

test('parses required CLI flags and writes a YAML overlay', async () => {
  assert.deepEqual(parseArgs(['--input', 'input.json', '--out', 'out.yaml']), {
    input: 'input.json',
    mediaInput: '',
    out: 'out.yaml',
    errors: [],
  });

  const directory = await mkdtemp(path.join(os.tmpdir(), 'veyviz-terraform-helm-'));
  const input = path.join(directory, 'terraform-output.json');
  const mediaInput = path.join(directory, 'terraform-media-output.json');
  const out = path.join(directory, 'runtime-values.yaml');
  try {
    const runtime = structuredClone(runtimeValue);
    runtime.turn = { name: null, ip: null };
    await writeFile(input, JSON.stringify(runtime), 'utf8');
    await writeFile(
      mediaInput,
      JSON.stringify(fixedFourIpTerraformOutput(runtime).helm_media_runtime_values.value),
      'utf8',
    );
    const run = spawnSync(
      process.execPath,
      [
        path.resolve('tools/deploy/generate-terraform-helm-runtime-values.mjs'),
        '--input',
        input,
        '--media-input',
        mediaInput,
        '--out',
        out,
      ],
      { cwd: path.resolve('.'), encoding: 'utf8' },
    );
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    const generated = yaml.load(await readFile(out, 'utf8'));
    assert.equal(generated.global.gcpProjectId, 'veyviz-product');
    assert.equal(generated.mongodb.backup.bucket, 'veyviz-product-mongodb-backups');
    assert.equal(generated.runtimePlaceholders['turn-external-ip-overlay-only'], '34.100.1.4');
    assert.doesNotMatch(await readFile(out, 'utf8'), /password|PRIVATE KEY|mongodb:\/\//i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
