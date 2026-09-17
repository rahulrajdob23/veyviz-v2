#!/usr/bin/env node
import fs from 'node:fs';

import yaml from 'js-yaml';

import {
  countTargetZones,
  validateTopologySpreadConstraints,
} from './validate-helm-runtime-chart.mjs';

const [manifestPath, tfvarsPath, ...extra] = process.argv.slice(2);
if (!manifestPath || !tfvarsPath || extra.length > 0) {
  console.error(
    'usage: node tools/deploy/validate-helm-topology-spread.mjs <rendered.yaml> <target.tfvars.json>',
  );
  process.exitCode = 2;
} else {
  const documents = yaml.loadAll(fs.readFileSync(manifestPath, 'utf8')).filter(Boolean);
  const targetZoneCount = countTargetZones(JSON.parse(fs.readFileSync(tfvarsPath, 'utf8')));
  const issues = validateTopologySpreadConstraints(documents, targetZoneCount);
  if (issues.length > 0) {
    console.error('FAIL Helm topology spread validation');
    for (const issue of issues) console.error(`- ${issue}`);
    process.exitCode = 1;
  } else {
    const topologySpreadConstraints = documents
      .map((document) => ({
        kind: document?.kind,
        name: document?.metadata?.name,
        constraints: document?.spec?.template?.spec?.topologySpreadConstraints ?? [],
      }))
      .filter((entry) => entry.constraints.length > 0)
      .sort((left, right) =>
        `${left.kind}/${left.name}`.localeCompare(`${right.kind}/${right.name}`),
      );
    console.log(
      JSON.stringify({
        ok: true,
        workloadCount: documents.length,
        targetZoneCount,
        topologySpreadConstraints,
      }),
    );
  }
}
