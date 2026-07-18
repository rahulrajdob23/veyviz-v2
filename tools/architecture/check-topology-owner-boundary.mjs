import { existsSync, readFileSync } from 'node:fs';

const read = (path) => readFileSync(path, 'utf8');
const controller = read('services/topology/src/domains/topology/topology.controller.ts');
const topologyModule = read('services/topology/src/modules/topology.module.ts');
const gatewayDevice = read('services/api-gateway/src/api/device/device.service.ts');
const gatewayServiceClients = read(
  'services/api-gateway/src/api/service-clients/service-clients.service.ts',
);
const gatewayLegal = read('services/api-gateway/src/api/legal/legal.service.ts');
const gatewayIam = read('services/api-gateway/src/api/iam/iam.service.ts');

const failures = [];
const reject = (condition, message) => {
  if (condition) failures.push(message);
};

reject(/cmd: 'legal\./.test(controller), 'Topology exposes Legal compatibility commands');
reject(
  /cmd: 'iam\.audit\.(list|record)'/.test(controller),
  'Topology exposes Policy Audit commands',
);
reject(/cmd: 'service-client\./.test(controller), 'Topology exposes service-client commands');
reject(
  /cmd: 'integration\.subscription\./.test(controller),
  'Topology exposes integration subscription commands',
);
reject(/cmd: 'device\.(?!identity)/.test(controller), 'Topology exposes Device Identity commands');
reject(topologyModule.includes('LegalBoundaryModule'), 'Topology imports Legal boundary');
reject(
  topologyModule.includes('DeviceIdentityCompatibilityService'),
  'Topology imports Device Identity compatibility facade',
);
reject(
  existsSync('services/topology/src/services/legal.service.ts'),
  'Topology packages a Legal compatibility client',
);
reject(
  existsSync('services/topology/src/services/device-identity-compatibility.service.ts'),
  'Topology packages a Device Identity compatibility client',
);
reject(
  !gatewayDevice.includes("defaultHost: 'device-identity-service'"),
  'Gateway Device routes do not target Device Identity',
);
reject(
  !gatewayServiceClients.includes("defaultHost: 'device-identity-service'"),
  'Gateway service-client routes do not target Device Identity',
);
reject(
  !gatewayLegal.includes("defaultHost: 'legal-service'"),
  'Gateway Legal routes do not target Legal service',
);
reject(
  !gatewayIam.includes("defaultHost: 'policy-audit-service'"),
  'Gateway IAM audit routes do not target Policy Audit service',
);

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}

console.log('Topology owner boundary check passed.');
