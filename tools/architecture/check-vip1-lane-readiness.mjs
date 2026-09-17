#!/usr/bin/env node
/**
 * VIP1 lane readiness check (Veyviz Intelligence Program, Pack 00).
 *
 * Answers the three questions the merge train asks before it will take a lane, per section 15
 * of the architecture document:
 *   1. Is the lane rebased on the current integration tip, or is its base stale?
 *   2. Did it stay inside its own file ownership?
 *   3. Is its worktree clean, so the branch is the whole truth of what it did?
 *
 * The ownership table is NOT duplicated here — it is imported from the validator, which is its
 * single authority. This repo has been burned by stale bases specifically: one salvage branch was
 * measured 293 commits behind trunk, and another was branched from before four separate pieces of
 * load-bearing work landed. Both looked fine locally.
 *
 * Usage:
 *   node tools/architecture/check-vip1-lane-readiness.mjs --lane <name>
 *   node tools/architecture/check-vip1-lane-readiness.mjs --lane <name> --branch HEAD --integration origin/mtp/vip1-integration
 *
 * Exit codes: 0 = ready to hand off; 1 = not ready (stale base, cross-lane files, or dirty tree);
 * 2 = usage error.
 */
import { spawnSync } from 'node:child_process';
import { LANE_OWNERSHIP, findViolations } from './check-vip1-lane-ownership.mjs';

const DEFAULT_INTEGRATION = 'origin/mtp/vip1-integration';

function git(args) {
  const r = spawnSync('git', args, { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || '').trim() || 'unknown error'}`);
  }
  return r.stdout.trim();
}

const lines = (s) =>
  s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/**
 * Commits the integration branch has that the lane does not. Non-zero means the lane must rebase
 * before it is reviewed, because every gate it ran was run against a tree nobody will merge.
 */
export function staleness(branch, integration) {
  return Number(git(['rev-list', '--count', `${branch}..${integration}`]));
}

export function report({ lane, staleBy, violations, dirty }) {
  const problems = [];
  if (staleBy > 0) {
    problems.push(
      `Base is stale by ${staleBy} commit(s). Rebase on ${DEFAULT_INTEGRATION} and re-run your ` +
        `gates — results measured against an old base do not describe what would be merged.`,
    );
  }
  if (violations.length) {
    problems.push(
      `Changed ${violations.length} file(s) outside lane "${lane}" ownership:\n` +
        violations.map((f) => `  - ${f}`).join('\n') +
        `\nA required cross-lane change becomes a written contract request (section 14).`,
    );
  }
  if (dirty.length) {
    problems.push(
      `Worktree is not clean (${dirty.length} path(s)). Commit before handing off — an ` +
        `uncommitted change is invisible to every reviewer and to the merge.`,
    );
  }
  return problems;
}

function main() {
  const args = new Map();
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) args.set(argv[i], argv[i + 1]);

  const lane = args.get('--lane');
  if (!lane || !LANE_OWNERSHIP[lane]) {
    console.error(
      `Usage: --lane <name> [--branch <ref>] [--integration <ref>]\n` +
        `Known lanes: ${Object.keys(LANE_OWNERSHIP).join(', ')}`,
    );
    process.exitCode = 2;
    return;
  }

  const branch = args.get('--branch') ?? 'HEAD';
  const integration = args.get('--integration') ?? DEFAULT_INTEGRATION;

  let staleBy;
  let violations;
  let dirty;
  try {
    staleBy = staleness(branch, integration);
    violations = findViolations(
      lines(git(['diff', '--name-only', `${integration}...${branch}`])),
      lane,
    );
    dirty = lines(git(['status', '--porcelain']));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
    return;
  }

  const problems = report({ lane, staleBy, violations, dirty });
  if (!problems.length) {
    console.log(`Lane "${lane}" is ready: rebased on ${integration}, ownership clean, tree clean.`);
    return;
  }
  console.error(`Lane "${lane}" is NOT ready to hand off:\n`);
  for (const p of problems) console.error(`* ${p}\n`);
  process.exitCode = 1;
}

if (process.argv[1] && process.argv[1].endsWith('check-vip1-lane-readiness.mjs')) {
  main();
}
