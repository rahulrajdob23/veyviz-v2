#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const repoRoot = process.cwd();

function read(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
}

function assertIncludes(haystack, needle, label, findings) {
  if (!haystack.includes(needle)) {
    findings.push(`missing ${label}: ${needle}`);
  }
}

function assertRegex(haystack, regex, label, findings) {
  if (!regex.test(haystack)) {
    findings.push(`missing ${label}: ${regex}`);
  }
}

const findings = [];

const compose = read('docker-compose.vm.yml');
const pkiInit = read('docker/internal-http-pki/init.sh');
const apiGatewayTcpClient = read('services/api-gateway/src/common/internal-tcp-client.ts');
const alertsBootstrap = read('services/alerts/src/bootstrap-microservice.ts');
const alertsForwarder = read('services/alerts/src/services/watchlist-events.service.ts');

const envLocalVm = read('.env.local.vm');
const envVm = read('.env.vm');
const envVmExample = read('.env.vm.example');
const envVmProdcheck = read('.env.vm.runtime.prodcheck');
const envExample = read('.env.example');

for (const certName of [
  'alerts-service',
  'topology-service',
  'recordings-service',
  'watchlist-service',
  'reports-service',
  'analytics-service',
  'keycloak-db',
  'mongo',
  'redis',
  'redis-auth',
]) {
  assertIncludes(
    pkiInit,
    `issue_server_cert "${certName}"`,
    `internal PKI cert for ${certName}`,
    findings,
  );
}

assertIncludes(
  pkiInit,
  'cat "$PKI_DIR/mongo.crt" "$PKI_DIR/mongo.key" > "$PKI_DIR/mongo.pem"',
  'combined Mongo certificate bundle',
  findings,
);

assertIncludes(
  apiGatewayTcpClient,
  'tlsOptions: buildInternalServiceTlsOptions',
  'gateway internal TCP client TLS options',
  findings,
);
assertIncludes(
  apiGatewayTcpClient,
  "minVersion: 'TLSv1.2'",
  'gateway internal TCP min TLS version',
  findings,
);
assertIncludes(
  alertsBootstrap,
  'tlsOptions: buildInternalServiceServerTlsOptions',
  'microservice TCP listener TLS options',
  findings,
);
assertIncludes(
  alertsForwarder,
  'tlsOptions: buildInternalServiceTlsOptions(this.host)',
  'alerts watchlist forwarder TLS options',
  findings,
);

for (const relPath of [
  '.env.local.vm',
  '.env.vm',
  '.env.vm.example',
  '.env.vm.runtime.prodcheck',
]) {
  const source = read(relPath);
  for (const value of [
    'INTERNAL_SERVICE_TLS_ENABLED=true',
    'INTERNAL_SERVICE_CA_CERT_FILE=/run/internal-http-pki/internal-http-ca.crt',
    'MONGO_URI=mongodb://mongo:27017/veyviz?tls=true&directConnection=true',
    'REDIS_URL=rediss://',
    'AUTH_REDIS_URL=rediss://',
  ]) {
    assertIncludes(source, value, `${relPath} secure transport setting`, findings);
  }
  for (const value of ['API_BASE_TOPOLOGY=https://topology-service:7001']) {
    assertIncludes(source, value, `${relPath} BFF topology TLS upstream`, findings);
  }
}

assertIncludes(
  envVm,
  'API_BASE_ALERTS=https://alerts-service:7001',
  '.env.vm alerts TLS upstream',
  findings,
);
assertIncludes(
  envVmExample,
  'API_BASE_ANALYTICS=https://analytics-service:7001',
  '.env.vm.example analytics TLS upstream',
  findings,
);
assertIncludes(
  envVmProdcheck,
  'API_BASE_REPORTS=https://reports-service:7001',
  '.env.vm.runtime.prodcheck reports TLS upstream',
  findings,
);
assertIncludes(
  envExample,
  'REDIS_URL=rediss://redis:6379/0',
  '.env.example TLS Redis default',
  findings,
);

for (const serviceName of [
  'alerts-service',
  'topology-service',
  'recordings-service',
  'watchlist-service',
  'reports-service',
  'analytics-service',
]) {
  assertRegex(
    compose,
    new RegExp(
      `${serviceName}:[\\s\\S]*?NODE_EXTRA_CA_CERTS: /run/internal-http-pki/node-extra-ca-bundle\\.crt`,
    ),
    `${serviceName} NODE_EXTRA_CA_CERTS`,
    findings,
  );
  assertRegex(
    compose,
    new RegExp(`${serviceName}:[\\s\\S]*?- internal_http_pki:/run/internal-http-pki:ro`),
    `${serviceName} internal HTTP PKI mount`,
    findings,
  );
}

for (const fragment of [
  'KC_DB_URL: jdbc:postgresql://keycloak-db:5432/keycloak?sslmode=verify-full',
  '-Djavax.net.ssl.trustStore=/run/internal-http-pki/internal-http-truststore.jks',
  "command: ['/bin/sh', '/start-tls.sh']",
  './docker/keycloak-db/start-tls.sh:/start-tls.sh:ro',
  './docker/mongo/start-tls.sh:/start-tls.sh:ro',
  './docker/redis/start-tls.sh:/start-tls.sh:ro',
  'redis-cli --tls --cacert /run/internal-http-pki/internal-http-ca.crt',
  'mongosh --tls --tlsCAFile /run/internal-http-pki/internal-http-ca.crt',
]) {
  assertIncludes(compose, fragment, `compose fragment ${fragment}`, findings);
}

const result = {
  ok: findings.length === 0,
  findings,
  checked_at_utc: new Date().toISOString(),
};

if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} else if (result.ok) {
  process.stdout.write('v12 transport topology check passed\n');
} else {
  process.stderr.write(`${findings.join('\n')}\n`);
}

process.exit(result.ok ? 0 : 1);
