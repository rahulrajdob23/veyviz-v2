import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import yaml from 'js-yaml';

const REQUIRED_TCP_PORTS = [3478, 5349];

function serviceOwnsRequiredPorts(service) {
  if (service?.kind !== 'Service') return false;
  const ports = service?.spec?.ports ?? [];
  return REQUIRED_TCP_PORTS.every((requiredPort) =>
    ports.some(
      (entry) =>
        String(entry?.protocol ?? 'TCP').toUpperCase() === 'TCP' && entry?.port === requiredPort,
    ),
  );
}

function assertNoPartialOwnership(service, serviceName) {
  if (service?.kind !== 'Service') return;
  const ports = service?.spec?.ports ?? [];
  const present = REQUIRED_TCP_PORTS.filter((requiredPort) =>
    ports.some(
      (entry) =>
        String(entry?.protocol ?? 'TCP').toUpperCase() === 'TCP' && entry?.port === requiredPort,
    ),
  );
  if (present.length > 0 && present.length !== REQUIRED_TCP_PORTS.length) {
    throw new Error(
      `${serviceName} has partial TURN TCP ownership (${present.join(', ')}); 3478 and 5349 must move together.`,
    );
  }
}

export function detectTurnTcpOwnership(documents) {
  const services = documents.filter((document) => document?.kind === 'Service');
  const machineIngress = services.find(
    (service) => service?.metadata?.name === 'machine-ingress-public',
  );
  const standalone = services.find((service) => service?.metadata?.name === 'turn-tcp');

  assertNoPartialOwnership(machineIngress, 'machine-ingress-public');
  assertNoPartialOwnership(standalone, 'turn-tcp');

  const machineIngressOwns = serviceOwnsRequiredPorts(machineIngress);
  const standaloneOwns = serviceOwnsRequiredPorts(standalone);
  if (machineIngressOwns && standaloneOwns) {
    throw new Error(
      'Rendered chart gives TURN TCP 3478/5349 to both machine-ingress-public and turn-tcp.',
    );
  }

  return {
    owner: machineIngressOwns ? 'machine-ingress' : standaloneOwns ? 'standalone' : 'none',
    machineIngressOwns,
    standaloneOwns,
    requiredPorts: REQUIRED_TCP_PORTS,
  };
}

function parseManifestPath(argv) {
  const index = argv.indexOf('--manifest');
  if (index < 0 || !argv[index + 1]) {
    throw new Error(
      'Usage: node tools/deploy/detect-turn-tcp-ownership.mjs --manifest <rendered.yaml>',
    );
  }
  return path.resolve(argv[index + 1]);
}

function main(argv = process.argv.slice(2)) {
  const manifestPath = parseManifestPath(argv);
  const documents = [];
  yaml.loadAll(fs.readFileSync(manifestPath, 'utf8'), (document) => {
    if (document) documents.push(document);
  });
  process.stdout.write(`${JSON.stringify(detectTurnTcpOwnership(documents))}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
