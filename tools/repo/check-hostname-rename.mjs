#!/usr/bin/env node
// Safety net for the C6 edge-hostname rename.
//
// Fails when a tracked file that is expected to follow the edge-hostname rename
// still references a legacy edge hostname. Historical evidence -- stored
// artifacts, dated reports, closed-phase proofs, the decommissioned tenant cell
// -- is deliberately exempt, because rewriting a record of what actually ran
// would falsify it.
//
// Classification and the reasoning behind every exemption live in
// docs/web-simplification/hostname-rename-inventory.md. Keep the two in sync.
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Matches the legacy application and ingest edge hostnames. The lookbehind
// keeps the replacement ingest hostname (which ends in the legacy one) from
// matching, so this check stays meaningful after the rename lands.
export const LEGACY_EDGE_HOSTNAME = /(?<![A-Za-z0-9.-])(app|ingest)\.veyviz\.com/;

// Paths whose hostname references are historical and must NOT be rewritten.
export const EXEMPT_PATTERNS = [
  /(^|\/)artifacts\//,
  /^logs\//,
  /^docs\/architecture\//,
  /^docs\/product-readiness\//,
  /^docs\/vendor\//,
  /^docs\/testing\//,
  /^docs\/superpowers\//,
  /^docs\/mobile-v1\//,
  /^docs\/deploy\//,
  // Closed-phase proof checkers. Each one asserts the contents of a frozen record under
  // artifacts/, which is exempt above precisely because rewriting what actually ran would
  // falsify it - so the checker has to name the pre-rename host to keep agreeing with its own
  // evidence. Verified rather than assumed: the `domain` field in
  // artifacts/architecture/phase-12o-admin-superadmin-rbac-readiness.json really is the legacy
  // application host. Narrow on purpose: only check-phase-*, only under tools/architecture/.
  // Anything live in tools/ still has to rename, and the test pins both directions.
  /^tools\/architecture\/check-phase-[^/]*\.mjs$/,
];

export const EXEMPT_FILES = new Set([
  // Rolling logs and append-only decision records.
  'context/CURRENT_TASK.md',
  'context/DECISIONS.md',
  // This check's own inventory, which quotes the legacy hostnames on purpose.
  'docs/web-simplification/hostname-rename-inventory.md',
  // Legacy VM-era documents, superseded by the GKE deployment path.
  'deploy-vm.md',
  'docs/deploy-vm.md',
  'docs/app-veyviz-com-deployment-profile.md',
  // Dated reports.
  'docs/external-ai-validation-log-2026-04-14.md',
  'docs/implementation-plan.md',
  'docs/kubernetes-migration-rollout-report-2026-04-14.md',
  'docs/platform-migration-change-report-2026-04.md',
  'docs/team-development-handoff-2026-05-21.md',
  'docs/operations/vevyiz-tenants-vendor-production-readiness-plan.md',
  // Decommissioned tenant cell: not an approved production target (AGENTS.md).
  'deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml',
  // Live default mount for the local compose profile
  // (docker-compose.vm.yml: ${MEDIA_MTX_CONFIG_FILE:-./mediamtx.yml}) and the
  // fixture the ASVS V17 media-transport proof reads. Not an orphan copy. Its
  // one legacy host in webrtcAdditionalHosts is inert VM-era ICE metadata;
  // whether that list keeps a production host at all belongs to the pending
  // hostname sweep. Do not spell the legacy hostname here: this file is
  // scanned by its own check.
  'mediamtx.yml',
]);

// Wins over EXEMPT_PATTERNS: live documents that happen to sit in an otherwise
// historical directory.
export const REQUIRED_FILES = new Set([
  'docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md',
  'docs/architecture/gcp-environment-rollout-tenant-onboarding.md',
  // Vendor-facing contracts that are still handed out, not dated reviews.
  'docs/vendor/veyviz-service-client-vendor-integration-bible-v1.md',
  'docs/vendor/veyviz-vendor-corrected-return-template-v1.md',
  'docs/vendor/veyviz-vendor-service-client-return-checklist-v1.md',
  'docs/vendor/veyviz-ai-service-recovery-handoff.md',
]);

export function isExempt(file) {
  if (REQUIRED_FILES.has(file)) {
    return false;
  }
  if (EXEMPT_FILES.has(file)) {
    return true;
  }
  return EXEMPT_PATTERNS.some((pattern) => pattern.test(file));
}

/**
 * @param {{file: string, text: string}[]} entries
 * @returns {{file: string, line: number, text: string}[]}
 */
export function scanEntries(entries) {
  const hits = [];
  for (const { file, text } of entries) {
    if (isExempt(file)) {
      continue;
    }
    text.split(/\r?\n/).forEach((line, index) => {
      if (LEGACY_EDGE_HOSTNAME.test(line)) {
        hits.push({ file, line: index + 1, text: line.trim() });
      }
    });
  }
  return hits;
}

function trackedTextFiles() {
  return execSync('git ls-files -z', { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split(String.fromCharCode(0))
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => entry.replace(/\\/g, '/'))
    .flatMap((file) => {
      try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > 4 * 1024 * 1024) {
          return [];
        }
        return [{ file, text: fs.readFileSync(file, 'utf8') }];
      } catch (error) {
        // A tracked file that is not on disk right now (staged deletion, sparse
        // checkout) genuinely has nothing to scan. Anything else - a permission
        // refusal, a bad encoding - means this gate did not read a file it was
        // asked to read, and swallowing that is how a gate reports green over
        // the very thing it exists to find. Fail loudly instead.
        if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return [];
        throw error;
      }
    });
}

function main() {
  const hits = scanEntries(trackedTextFiles());
  if (hits.length > 0) {
    const files = new Set(hits.map((hit) => hit.file));
    console.error(
      `Legacy edge hostname still referenced in ${files.size} file(s), ${hits.length} line(s):`,
    );
    for (const hit of hits) {
      console.error(` - ${hit.file}:${hit.line}: ${hit.text}`);
    }
    console.error(
      '\nRename them, or record the file as historical in tools/repo/check-hostname-rename.mjs',
    );
    console.error('and in docs/web-simplification/hostname-rename-inventory.md.');
    process.exit(1);
  }
  console.log('PASS: no non-historical tracked file references a legacy edge hostname.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
