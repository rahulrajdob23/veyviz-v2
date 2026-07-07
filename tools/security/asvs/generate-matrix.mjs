#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  buildMatrix,
  evidenceRoot,
  loadCoverageMap,
  loadManualOverrides,
  matrixCsvPath,
  matrixJsonPath,
  matrixMdPath,
  readJson,
  renderCsv,
  renderMarkdown,
  writeJson,
  writeText
} from './lib.mjs';

function parseArgs(argv) {
  const parsed = {
    evidence: '',
  };

  for (const arg of argv) {
    if (arg.startsWith('--evidence=')) {
      parsed.evidence = arg.split('=')[1] || '';
    }
  }

  return parsed;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const defaultEvidencePath = path.join(evidenceRoot, 'automated-latest.json');
  const evidencePath = options.evidence || (fs.existsSync(defaultEvidencePath) ? defaultEvidencePath : '');
  const evidenceBundle = evidencePath ? readJson(evidencePath) : undefined;
  const manualOverrides = loadManualOverrides();
  const coverageMap = loadCoverageMap();
  const matrix = buildMatrix({ coverageMap, evidenceBundle, manualOverrides });

  writeJson(matrixJsonPath, matrix);
  writeText(matrixMdPath, renderMarkdown(matrix));
  writeText(matrixCsvPath, renderCsv(matrix));

  console.log(
    `generate-matrix wrote ${matrix.summary.total} requirements (pass=${matrix.summary.pass}, fail=${matrix.summary.fail}, n/a=${matrix.summary.na})`,
  );
}

main();
