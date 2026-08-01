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

// The observations file is written by a different Cloud Build step, so everything in it
// is untrusted input. Anything wrong in it must stop the build loudly: a rejected value
// that fell through to null would read downstream as "this image was not built here",
// which is a PASS, and that is exactly how a size gate becomes theatre.
export function readObservations(supplied, baseline) {
  if (supplied === null || typeof supplied !== 'object' || Array.isArray(supplied)) {
    throw new Error('--observations must hold a JSON object of {"<artifact id>": <bytes>}');
  }

  const byId = new Map(baseline.artifacts.map((entry) => [entry.id, entry]));
  const observations = {};
  for (const [id, bytes] of Object.entries(supplied)) {
    const entry = byId.get(id);
    if (!entry) {
      throw new Error(
        `--observations names "${id}", which is not an artifact id in the baseline. ` +
          'Ids are prefixed, e.g. "image:alerts-service".',
      );
    }
    if (entry.kind !== 'image') {
      throw new Error(
        `--observations may only supply image sizes; "${id}" is a ${entry.kind} and is ` +
          'measured on this host, so a supplied number could silently override a real one.',
      );
    }
    if (!Number.isSafeInteger(bytes) || bytes <= 0) {
      throw new Error(
        `--observations gives "${id}" the size ${JSON.stringify(bytes)}; ` +
          'expected a positive whole number of bytes.',
      );
    }
    observations[id] = bytes;
  }
  return observations;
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
    // An empty directory measures 0, which used to sail through as a 100% saving and
    // print PASS. A build that emitted nothing is a broken build, never a size win.
    if (observed === 0) {
      rows.push({
        ...entry,
        observed,
        status: 'empty',
        message:
          `${entry.label} (${entry.kind}) measured 0 bytes at ${entry.path ?? entry.imageName} — ` +
          'the build produced no output, so there is nothing to compare against the budget',
      });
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
    failures: rows.filter((row) => row.status === 'fail' || row.status === 'empty'),
    measured: rows.filter((row) => row.status !== 'skipped' && row.status !== 'empty'),
  };
}

export function applyBaselineUpdate(baseline, rows) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const updated = {
    ...baseline,
    artifacts: baseline.artifacts.map((entry) => {
      const row = byId.get(entry.id);
      // `!row.observed` and not `=== null`: a 0-byte measurement means the build
      // emitted nothing, and recording that as a baseline would hand every later
      // run infinite headroom.
      if (!row || !row.observed) return entry;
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
    partialObservations: false,
  };
  for (const arg of argv) {
    if (arg === '--update-baseline') options.update = true;
    else if (arg === '--strict') options.strict = true;
    else if (arg.startsWith('--baseline=')) options.baselinePath = arg.slice('--baseline='.length);
    else if (arg === '--partial-observations') options.partialObservations = true;
    else if (arg.startsWith('--kind=')) options.kind = arg.slice('--kind='.length);
    else if (arg.startsWith('--observations='))
      options.observationsPath = arg.slice('--observations='.length);
  }
  return options;
}

export function runCheck(
  argv = [],
  { env = process.env, root = process.cwd(), log = console } = {},
) {
  const options = parseArgs(argv);
  const baselinePath = path.resolve(root, options.baselinePath);
  const fullBaseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));

  // One CI job builds container images and another builds the web/service bundles;
  // neither can measure the other's artifacts. Without a way to say which half a run
  // owns, --strict's "every recorded budget must be measured here" would fail the image
  // job on bundles it never builds. --kind names the half, and it is a scope, not an
  // excuse: inside the chosen half nothing may go unmeasured.
  if (options.kind !== undefined && options.kind !== 'image' && options.kind !== 'bundle') {
    throw new Error(`--kind must be "image" or "bundle", got ${JSON.stringify(options.kind)}`);
  }
  const baseline =
    options.kind === undefined
      ? fullBaseline
      : {
          ...fullBaseline,
          artifacts: fullBaseline.artifacts.filter((entry) => entry.kind === options.kind),
        };

  const observations = {};
  for (const entry of baseline.artifacts) {
    observations[entry.id] = measureEntry(entry, { env, root });
  }

  // The only host that holds all 25 images at once is the Cloud Build worker that
  // just built them, and no Cloud Build step image ships both node and the docker
  // CLI. So a docker step writes {"<artifact id>": <bytes>} to a file and a node
  // step reads it here. Supplied numbers win over anything measured locally.
  if (options.observationsPath !== undefined) {
    if (options.observationsPath === '') {
      throw new Error('--observations= was given no path');
    }
    const supplied = JSON.parse(
      fs.readFileSync(path.resolve(root, options.observationsPath), 'utf8'),
    );
    Object.assign(observations, readObservations(supplied, baseline));

    // That Cloud Build run builds every image, so an id missing from the file means a
    // step failed to report its size, not that the image does not exist. Reporting the
    // gap as "not built here" would pass the build with images unbudgeted.
    if (!options.partialObservations) {
      const missing = baseline.artifacts
        .filter((entry) => entry.kind === 'image' && observations[entry.id] == null)
        .map((entry) => entry.id);
      if (missing.length > 0) {
        throw new Error(
          `--observations is missing ${missing.length} image(s): ${missing.join(', ')}. ` +
            'Pass --partial-observations if a deliberately partial run is intended.',
        );
      }
    }
  }

  const result = evaluate(baseline, observations);

  for (const row of result.rows) {
    log.log(`[${row.status.toUpperCase()}] ${row.id}: ${row.message}`);
  }

  // Checked before the update write, so --strict --update-baseline still refuses to
  // record a run that measured nothing rather than rewriting the file with no numbers.
  if (options.strict) {
    // --strict used to mean only that SOMETHING was measurable, so one bundle out of
    // four satisfied it while the other three went quietly SKIPPED — and SKIPPED prints
    // as a pass. The rule that makes a budget real is narrower: every artifact the
    // committed baseline claims to have measured must be measured again in this run.
    // An artifact that has never been measured stays honestly skipped, because there is
    // no number to defend yet.
    const unmeasured = result.rows.filter(
      (row) => row.measured === true && (row.status === 'skipped' || row.status === 'empty'),
    );
    if (unmeasured.length > 0) {
      log.error(
        `size-budget-check FAILED: ${unmeasured.length} artifact(s) carry a recorded baseline ` +
          `but were not measured here: ${unmeasured.map((row) => row.id).join(', ')}. ` +
          'A budget nothing measures cannot fail, so an unmeasured one is treated as a breach.',
      );
      return 1;
    }
    if (result.measured.length === 0) {
      log.error(
        'size-budget-check FAILED: --strict was requested but nothing was measurable. ' +
          'Build the images/bundles first, or drop --strict.',
      );
      return 1;
    }
  }

  if (options.update) {
    // Written against the full baseline, so a --kind-scoped run records its own numbers
    // without dropping the other half's entries out of the file.
    fs.writeFileSync(
      baselinePath,
      `${JSON.stringify(applyBaselineUpdate(fullBaseline, result.rows), null, 2)}\n`,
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

  log.log(
    `size-budget-check PASSED (${result.measured.length} measured, ` +
      `${result.rows.length - result.measured.length} not built here).`,
  );
  return 0;
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  process.exit(runCheck(process.argv.slice(2)));
}
