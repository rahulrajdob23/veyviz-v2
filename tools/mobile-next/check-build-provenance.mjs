import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const AUTHORIZED_BRANCH = 'codex/mobile-release-closure-integration-v1';
const SHA = /^[0-9a-f]{40}$/u;

export function validateBuildProvenance({ head, expectedCommit, expectedBranch }) {
  const failures = [];
  const normalizedHead = String(head ?? '')
    .trim()
    .toLowerCase();
  const normalizedExpected = String(expectedCommit ?? '')
    .trim()
    .toLowerCase();
  const normalizedBranch = String(expectedBranch ?? '').trim();
  if (!SHA.test(normalizedHead)) failures.push('Git HEAD is not a full immutable commit SHA.');
  if (normalizedExpected) {
    if (!SHA.test(normalizedExpected)) {
      failures.push('The CI expected commit is not a full immutable commit SHA.');
    } else if (normalizedHead !== normalizedExpected) {
      failures.push('The checked-out commit does not match the CI-trigger commit.');
    }
  }
  if (normalizedBranch && normalizedBranch !== AUTHORIZED_BRANCH) {
    failures.push(`The CI branch must be ${AUTHORIZED_BRANCH}.`);
  }
  return { failures, head: normalizedHead, branch: normalizedBranch || null };
}

export function currentHead(cwd = process.cwd()) {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
}

function main() {
  const result = validateBuildProvenance({
    head: currentHead(),
    expectedCommit: process.env.VEYVIZ_EXPECTED_COMMIT_SHA,
    expectedBranch: process.env.VEYVIZ_EXPECTED_BRANCH,
  });
  if (result.failures.length > 0) {
    console.error(result.failures.join('\n'));
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify({ gate: 'mobile-next-build-provenance', ...result }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
