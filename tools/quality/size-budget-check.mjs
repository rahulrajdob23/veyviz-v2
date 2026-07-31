#!/usr/bin/env node
// Fails when a container image or a build bundle grows past its committed baseline.
// Baseline lives in tools/quality/size-budget-baseline.json and is only changed by
// running this tool with --update-baseline and committing the result, so a genuine
// increase is a reviewable decision instead of silent drift.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const DEFAULT_BASELINE_PATH = 'tools/quality/size-budget-baseline.json';
const DEFAULT_TOLERANCE_PERCENT = 5;

export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined) return 'n/a';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function directoryBytes(target) {
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    return null;
  }
  if (stat.isFile()) return stat.size;
  if (!stat.isDirectory()) return null;

  let total = 0;
  const stack = [target];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // ignore files that vanish mid-walk
        }
      }
    }
  }
  return total;
}

export function dockerImageBytes(ref) {
  const result = spawnSync('docker', ['image', 'inspect', ref, '--format', '{{.Size}}'], {
    encoding: 'utf8',
  });
  if (result.status !== 0) return null;
  const bytes = Number(String(result.stdout).trim());
  return Number.isFinite(bytes) && bytes > 0 ? bytes : null;
}

export function resolveImageRef(entry, env = process.env) {
  const repo = env.SIZE_BUDGET_IMAGE_REPO || 'local/veyviz';
  const tag = env.SIZE_BUDGET_IMAGE_TAG || 'ci';
  return `${repo}/${entry.imageName}:${tag}`;
}

// Returns bytes, or null when the artifact is simply not present in this checkout.
export function measureEntry(entry, { env = process.env, root = process.cwd() } = {}) {
  if (entry.kind === 'bundle') {
    return directoryBytes(path.resolve(root, entry.path));
  }
  if (entry.kind === 'image') {
    return dockerImageBytes(resolveImageRef(entry, env));
  }
  throw new Error(`Unknown artifact kind "${entry.kind}" for ${entry.id}`);
}

export function evaluate(baseline, observations) {
  const tolerance = Number.isFinite(baseline.tolerancePercent)
    ? baseline.tolerancePercent
    : DEFAULT_TOLERANCE_PERCENT;

  const rows = [];
  for (const entry of baseline.artifacts) {
    const observed = observations[entry.id] ?? null;
    const base = entry.baselineBytes ?? null;

    if (observed === null) {
      rows.push({ ...entry, observed, status: 'skipped', message: 'not built in this checkout' });
      continue;
    }
    if (base === null) {
      rows.push({
        ...entry,
        observed,
        status: 'unrecorded',
        message: `measured ${formatBytes(observed)} with no committed baseline — run --update-baseline to record it`,
      });
      continue;
    }

    const overPercent = ((observed - base) / base) * 100;
    if (overPercent > tolerance) {
      rows.push({
        ...entry,
        observed,
        overPercent,
        status: 'fail',
        message:
          `${entry.label} (${entry.kind}) grew past its budget: baseline ${formatBytes(base)}, ` +
          `now ${formatBytes(observed)} — ${overPercent.toFixed(1)}% over baseline, ` +
          `budget allows +${tolerance.toFixed(1)}%`,
      });
      continue;
    }

    rows.push({
      ...entry,
      observed,
      overPercent,
      status: 'pass',
      message: `${formatBytes(observed)} vs baseline ${formatBytes(base)} (${overPercent.toFixed(1)}%)`,
    });
  }

  return {
    rows,
    tolerance,
    failures: rows.filter((row) => row.status === 'fail'),
    measured: rows.filter((row) => row.status !== 'skipped'),
  };
}

export function applyBaselineUpdate(baseline, rows) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const updated = {
    ...baseline,
    artifacts: baseline.artifacts.map((entry) => {
      const row = byId.get(entry.id);
      if (!row || row.observed === null) return entry;
      return {
        ...entry,
        baselineBytes: row.observed,
        measured: true,
        measuredAt: new Date().toISOString(),
      };
    }),
  };
  return updated;
}

export function parseArgs(argv) {
  const options = {
    baselinePath: DEFAULT_BASELINE_PATH,
    update: false,
    strict: false,
  };
  for (const arg of argv) {
    if (arg === '--update-baseline') options.update = true;
    else if (arg === '--strict') options.strict = true;
    else if (arg.startsWith('--baseline=')) options.baselinePath = arg.slice('--baseline='.length);
  }
  return options;
}

export function runCheck(
  argv = [],
  { env = process.env, root = process.cwd(), log = console } = {},
) {
  const options = parseArgs(argv);
  const baselinePath = path.resolve(root, options.baselinePath);
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));

  const observations = {};
  for (const entry of baseline.artifacts) {
    observations[entry.id] = measureEntry(entry, { env, root });
  }

  const result = evaluate(baseline, observations);

  for (const row of result.rows) {
    log.log(`[${row.status.toUpperCase()}] ${row.id}: ${row.message}`);
  }

  if (options.update) {
    fs.writeFileSync(
      baselinePath,
      `${JSON.stringify(applyBaselineUpdate(baseline, result.rows), null, 2)}\n`,
    );
    log.log(
      `size-budget-check baseline updated for ${result.measured.length} artifact(s). ` +
        `Commit ${options.baselinePath} so the increase is reviewed.`,
    );
    return 0;
  }

  if (result.failures.length > 0) {
    log.error(`size-budget-check FAILED: ${result.failures.length} artifact(s) over budget.`);
    return 1;
  }

  if (options.strict && result.measured.length === 0) {
    log.error(
      'size-budget-check FAILED: --strict was requested but nothing was measurable. ' +
        'Build the images/bundles first, or drop --strict.',
    );
    return 1;
  }

  log.log(
    `size-budget-check PASSED (${result.measured.length} measured, ` +
      `${result.rows.length - result.measured.length} not built here).`,
  );
  return 0;
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  process.exit(runCheck(process.argv.slice(2)));
}
