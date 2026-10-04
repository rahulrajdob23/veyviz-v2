// Never print/save the resolved Compose model: it includes env-file credentials.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const YAML = require('yaml');
const root = path.resolve(__dirname, '../../../..');
const files = ['docker-compose.vm.yml', 'docker-compose.vm.local-override.yml', path.relative(root, path.join(__dirname, 'compose.safe.override.yml')), path.relative(root, path.join(__dirname, 'compose.current.override.yml'))];
if (!process.env.COMPOSE_ENV_FILE) throw new Error('Dot-source local-compose-recovery-env.ps1 first');
const args = ['compose', '--project-name', 'workflow-recovery-local', '--env-file', process.env.COMPOSE_ENV_FILE, ...files.flatMap(f => ['-f', f]), '--profile', '*', 'config', '--format', 'json'];
const result = spawnSync('docker', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, windowsHide: true });
if (result.status !== 0) {
  // Do not forward Docker's resolved values or potential env-file parser messages.
  console.error(JSON.stringify({ composeValid: false, exitCode: result.status, diagnostic: result.error?.code || 'config_validation_failed' }));
  process.exit(1);
}
const model = JSON.parse(result.stdout);
const base = YAML.parse(fs.readFileSync(path.join(root, files[0]), 'utf8'));
const checks = {};
checks.originalServicesPreserved = Object.keys(base.services).every(name => model.services[name]);
checks.currentOwnersPresent = ['iam-service', 'forensics-dependency-facade', 'policy-audit-service', 'device-identity-service', 'lpr-service'].every(name => model.services[name]);
checks.hubInternal = model.networks.hub_net.internal === true;
checks.pkiDefaultNetworkOnly = ['mqtt-pki-init', 'webrtc-pki-init', 'internal-http-pki-init'].every(name => Object.keys(model.services[name].networks).length === 1 && Object.hasOwn(model.services[name].networks, 'default') && !model.services[name].env_file?.length && !model.services[name].environment?.INTERNAL_SERVICE_TOKEN);
checks.pkiDefaultNetworkEgress = model.networks.default?.internal !== true;
checks.onlyPkiUsesExternalNetwork = Object.entries(model.services).every(([name, service]) => ['mqtt-pki-init', 'webrtc-pki-init', 'internal-http-pki-init'].includes(name) || !Object.keys(service.networks || {}).some(network => model.networks[network]?.internal !== true));
checks.caddyLocalIssuer = model.services.caddy.environment.CADDY_TLS_ISSUER_DIRECTIVE === 'issuer internal';
checks.noTailscaleSocket = !(model.services.caddy.volumes || []).some(v => v.source?.includes('tailscaled.sock'));
checks.optionalProfiles = ['runtime-config-refresher', 'promtail', 'forensics-mock-processor'].every(name => model.services[name]?.profiles?.includes('recovery-optional-host-integrations'));
checks.iamTls = model.services['iam-service'].environment.IAM_SERVICE_TLS_ENABLED === 'true';
checks.forensicsOwnerTls = model.services['forensics-service'].environment.INTERNAL_SERVICE_TLS_ENABLED === 'true';
checks.facadeCurrentWire = model.services['forensics-service'].environment.FORENSICS_DEPENDENCY_FACADE_TLS_ENABLED === 'false';
checks.fullCoreRoutes = model.services['api-gateway-core'].environment.API_GATEWAY_ROUTE_GROUPS === base.services['api-gateway-core'].environment.API_GATEWAY_ROUTE_GROUPS;
checks.iamTokenMatched = ['api-gateway-core', 'api-gateway-alerts', 'reports-service', 'forensics-dependency-facade'].every(name => model.services[name].environment.IAM_INTERNAL_SERVICE_TOKEN === model.services['iam-service'].environment.IAM_INTERNAL_SERVICE_TOKEN && !model.services[name].environment.IAM_INTERNAL_SERVICE_TOKEN_FILE);
checks.forensicsJwtMatched = ['api-gateway-core', 'api-gateway-alerts', 'reports-service'].every(name => model.services[name].environment.FORENSICS_SERVICE_JWT_SECRET === model.services['forensics-service'].environment.FORENSICS_SERVICE_JWT_SECRET);
checks.facadeJwtMatched = model.services['forensics-service'].environment.FORENSICS_DEPENDENCY_JWT_SECRET === model.services['forensics-dependency-facade'].environment.FORENSICS_DEPENDENCY_JWT_SECRET;
checks.dedicatedValidatorCredential = (() => {
  const key = 'DEVICE_IDENTITY_FORENSICS_VALIDATION_JWT_SECRET';
  const owners = ['device-identity-service', 'forensics-service'];
  const value = model.services[owners[0]].environment[key];
  return typeof value === 'string' && Buffer.byteLength(value) >= 32 && owners.every(name => {
    const e = model.services[name].environment;
    return e[key] === value && !e[key + '_FILE'] && value !== e.INTERNAL_SERVICE_TOKEN && value !== e.FORENSICS_SERVICE_JWT_SECRET;
  }) && Object.entries(model.services).every(([name, service]) => owners.includes(name) || !service.environment?.[key]);
})();
checks.validatorTargetTls = model.services['device-identity-service'].environment.FORENSICS_SERVICE_HOST === 'forensics-service' && model.services['device-identity-service'].environment.FORENSICS_SERVICE_PORT === '7001' && model.services['device-identity-service'].environment.FORENSICS_SERVICE_TLS_ENABLED === 'true' && model.services['forensics-service'].environment.FORENSICS_SERVICE_TLS_ENABLED === 'true';
checks.nativeInboxExplicitlyEnabled = model.services['forensics-service'].environment.FORENSICS_AI_INBOX_ENABLED === 'true';
checks.bootstrapPlatformTokenMatched = model.services['demo-access-bootstrap'].environment.INTERNAL_SERVICE_TOKEN === model.services['api-gateway-core'].environment.INTERNAL_SERVICE_TOKEN;
checks.deviceIdentityTokenMatched = ['api-gateway-core','api-gateway-alerts','topology-service','mobile-experience-service','forensics-service','forensics-dependency-facade'].every(name => model.services[name].environment.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN === model.services['device-identity-service'].environment.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN && !model.services[name].environment.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE);
checks.ownerPostgresTls = ['policy-audit-service','device-identity-service','device-identity-migrate'].every(name => { const e=model.services[name].environment; const prefix=name.startsWith('policy') ? 'POLICY_AUDIT' : 'DEVICE_IDENTITY'; const u=new URL(e[prefix+'_DB_URL']); return u.protocol==='postgresql:' && u.hostname === (prefix==='POLICY_AUDIT'?'policy-audit-db':'device-identity-db') && u.searchParams.get('sslmode')==='verify-full' && u.searchParams.get('sslrootcert')==='/run/internal-http-pki/internal-http-ca.crt'; });
checks.actualDeviceSchemaMigration = model.services['device-identity-service'].depends_on['device-identity-migrate'].condition==='service_completed_successfully' && model.services['device-identity-migrate'].command.includes('/app/local-compose-recovery-device-schema.cjs');
checks.auditReadyBeforeIam = model.services['iam-service'].depends_on['policy-audit-service'].condition==='service_healthy';
checks.nativeLprCurrentWire = ['api-gateway-core','api-gateway-alerts','mobile-experience-service','reports-service'].every(name => {const e=model.services[name].environment;return e.LPR_SERVICE_HOST==='lpr-service' && e.LPR_SERVICE_PORT==='7001' && e.LPR_SERVICE_TLS_ENABLED==='false' && e.INTERNAL_SERVICE_TOKEN===model.services['lpr-service'].environment.INTERNAL_SERVICE_TOKEN;});
checks.nativeLprOwnMongoAuthority = (()=>{const e=model.services['lpr-service'].environment;const u=new URL(e.LPR_MONGO_URI);return u.hostname==='mongo' && u.pathname==='/workflow_recovery_lpr' && u.searchParams.get('tls')==='true' && u.searchParams.get('replicaSet')==='rs0' && e.LPR_MONGO_DB==='workflow_recovery_lpr' && !e.LPR_MONGO_URI_FILE;})();
checks.nativeLprOutboundTls = ['ANALYTICS','ALERTS','TOPOLOGY','RECORDINGS'].every(prefix=>model.services['lpr-service'].environment[prefix+'_SERVICE_TLS_ENABLED']==='true');
checks.nativeLprSyntheticProofsDisabled = Object.entries(model.services['lpr-service'].environment).filter(([name])=>name.startsWith('LPR_') && name.endsWith('_PROOF_ENABLED')).every(([,value])=>value==='false');
const blank = name => /^(SMTP_HOST|SMTP_USER|SMTP_USERNAME|SMTP_PASS|SMTP_PASSWORD|SMTP_FROM|AISENSY_API_CAMPAIGN_KEY|TWILIO_ACCOUNT_SID|TWILIO_AUTH_TOKEN|TWILIO_WHATSAPP_FROM|ALERTS_EMAIL_FROM)(_|$)/.test(name);
checks.messageSendersDisabled = ['alerts-service', 'reports-service'].every(name => {
  const e = model.services[name].environment;
  return e.ALERTS_WHATSAPP_PROVIDER === 'disabled' && e.ALERTS_EMAIL_ENABLED === 'false' && e.ALERTS_TWILIO_ENABLED === 'false' && e.AISENSY_DRY_RUN === 'true' && Object.entries(e).filter(([key]) => blank(key)).every(([, value]) => !value) && (name !== 'reports-service' || e.REPORT_EMAIL_ENABLED === 'false');
});
const missingActiveBinds = [];
for (const [name, service] of Object.entries(model.services)) {
  if (service.profiles?.length) continue;
  for (const volume of service.volumes || []) if (volume.type === 'bind' && !fs.existsSync(volume.source)) missingActiveBinds.push({ service: name, target: volume.target });
}
checks.activeBindsPresent = missingActiveBinds.length === 0;
const warningVariables = [...new Set([...result.stderr.matchAll(/The "([A-Z0-9_]+)" variable is not set/g)].map(m => m[1]))].sort();
const endpointChecks = {};
for (const key of ['API_BASE_INTERNAL','API_BASE_CORE','API_BASE_ALERTS','API_BASE_TOPOLOGY','API_BASE_REPORTS','NEXTAUTH_URL','KEYCLOAK_BASE_URL','KEYCLOAK_ISSUER']) {
  const value = model.services.web.environment[key];
  try { const u = new URL(value); endpointChecks[key] = { present: true, containerTarget: ['api-gateway-core','api-gateway-alerts','keycloak','caddy','hub.localtest.me'].includes(u.hostname), protocol: ['http:','https:'].includes(u.protocol) ? u.protocol : 'other' }; }
  catch { endpointChecks[key] = { present: Boolean(value), validUrl: false }; }
}
const proof = { capturedAt: new Date().toISOString(), evidence: 'resolved_configuration_only_no_build_or_start', checks, serviceCount: Object.keys(model.services).length, activeServiceCount: Object.values(model.services).filter(s => !s.profiles?.length).length, optionalServices: Object.entries(model.services).filter(([, s]) => s.profiles?.length).map(([name]) => name), missingActiveBinds, warningVariables, endpointChecks, remainingAbsentOwners: ['policy-audit-service','tenancy-service','device-identity-service'].filter(name => !model.services[name]), pass: Object.values(checks).every(Boolean) };
proof.serialBuildServices = Object.entries(model.services).filter(([, s]) => !s.profiles?.length && s.build).map(([name]) => name);
proof.activeMemoryLimitMiB = Math.round(Object.values(model.services).filter(s => !s.profiles?.length).reduce((sum, s) => sum + Number(s.mem_limit || 0), 0) / 1048576);
fs.writeFileSync(path.join(__dirname, 'local-compose-recovery-proof.json'), JSON.stringify(proof, null, 2) + '\n');
console.log(JSON.stringify(proof, null, 2));
process.exitCode = proof.pass ? 0 : 1;
