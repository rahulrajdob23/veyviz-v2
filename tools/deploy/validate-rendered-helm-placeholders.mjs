#!/usr/bin/env node
import fs from 'node:fs';

import { analyzeRenderedManifests } from './validate-helm-runtime-chart.mjs';

const [manifestPath, ...extra] = process.argv.slice(2);
if (!manifestPath || extra.length > 0) {
  console.error('usage: node tools/deploy/validate-rendered-helm-placeholders.mjs <rendered.yaml>');
  process.exitCode = 2;
} else {
  const result = analyzeRenderedManifests(fs.readFileSync(manifestPath, 'utf8'), {
    rejectPlaceholders: true,
  });
  const issues = result.issues.filter((issue) => issue.includes('unresolved placeholders'));
  if (issues.length > 0) {
    console.error('FAIL rendered Helm placeholder validation');
    for (const issue of issues) console.error(`- ${issue}`);
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify({ ok: true, placeholders: [] }));
  }
}
