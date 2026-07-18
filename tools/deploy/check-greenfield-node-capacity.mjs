#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import process from 'node:process';

import yaml from 'js-yaml';

const chart = 'deploy/helm/veyviz-hub';
const values = [`${chart}/values.yaml`, `${chart}/veyviz-product-premium-shared-cost.yaml`];

const limits = {
  nodeCpuM: 3920,
  nodeMemoryMi: 13273,
  systemCpuM: 1390,
  systemMemoryMi: 1880,
  rolloutCpuHeadroomM: 400,
  rolloutMemoryHeadroomMi: 768,
};

function parseCpu(value = '0') {
  const text = String(value);
  return text.endsWith('m') ? Number(text.slice(0, -1)) : Number(text) * 1000;
}

function parseMemory(value = '0') {
  const text = String(value);
  if (text === '0') return 0;
  if (text.endsWith('Ki')) return Number(text.slice(0, -2)) / 1024;
  if (text.endsWith('Mi')) return Number(text.slice(0, -2));
  if (text.endsWith('Gi')) return Number(text.slice(0, -2)) * 1024;
  throw new Error(`Unsupported memory request: ${text}`);
}

function containerRequests(containers = []) {
  return containers.reduce(
    (total, container) => ({
      cpuM: total.cpuM + parseCpu(container.resources?.requests?.cpu),
      memoryMi: total.memoryMi + parseMemory(container.resources?.requests?.memory),
    }),
    { cpuM: 0, memoryMi: 0 },
  );
}

function podRequests(spec) {
  const regular = containerRequests(spec.containers);
  const init = (spec.initContainers ?? []).reduce(
    (maximum, container) => {
      const request = containerRequests([container]);
      return {
        cpuM: Math.max(maximum.cpuM, request.cpuM),
        memoryMi: Math.max(maximum.memoryMi, request.memoryMi),
      };
    },
    { cpuM: 0, memoryMi: 0 },
  );
  return {
    cpuM: Math.max(regular.cpuM, init.cpuM),
    memoryMi: Math.max(regular.memoryMi, init.memoryMi),
  };
}

function render() {
  const args = ['template', 'veyviz-product', chart];
  for (const file of values) args.push('-f', file);
  args.push('--set', 'imagePolicy.requireDigestImages=false');
  const profile = process.argv
    .find((argument) => argument.startsWith('--profile='))
    ?.slice('--profile='.length);
  if (profile) args.push('--set', `runtimeBundle.profile=${profile}`);
  return yaml
    .loadAll(execFileSync('helm', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
    .filter(Boolean);
}

export function calculateCapacity(documents) {
  const hpaMinimums = new Map(
    documents
      .filter((document) => document.kind === 'HorizontalPodAutoscaler')
      .map((document) => [document.spec.scaleTargetRef.name, document.spec.minReplicas]),
  );
  const controllers = documents.filter((document) =>
    ['Deployment', 'StatefulSet', 'DaemonSet'].includes(document.kind),
  );
  const workloads = controllers.map((controller) => {
    const name = controller.metadata.name;
    const replicas =
      controller.kind === 'DaemonSet'
        ? 1
        : (hpaMinimums.get(name) ?? controller.spec.replicas ?? 1);
    const request = podRequests(controller.spec.template.spec);
    return {
      kind: controller.kind,
      name,
      replicas,
      cpuM: request.cpuM * replicas,
      memoryMi: request.memoryMi * replicas,
    };
  });
  const product = workloads.reduce(
    (total, workload) => ({
      cpuM: total.cpuM + workload.cpuM,
      memoryMi: total.memoryMi + workload.memoryMi,
    }),
    { cpuM: 0, memoryMi: 0 },
  );
  const budget = {
    cpuM: limits.nodeCpuM - limits.systemCpuM - limits.rolloutCpuHeadroomM,
    memoryMi: limits.nodeMemoryMi - limits.systemMemoryMi - limits.rolloutMemoryHeadroomMi,
  };
  return {
    limits,
    budget,
    product,
    fits: product.cpuM <= budget.cpuM && product.memoryMi <= budget.memoryMi,
    workloads: workloads.sort((left, right) => right.cpuM - left.cpuM),
  };
}

if (process.argv[1]?.endsWith('check-greenfield-node-capacity.mjs')) {
  const result = calculateCapacity(render());
  const output = process.argv.includes('--summary')
    ? {
        fits: result.fits,
        budget: result.budget,
        product: result.product,
        largestWorkloads: result.workloads.slice(0, 15),
      }
    : result;
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  if (!result.fits) process.exitCode = 1;
}
