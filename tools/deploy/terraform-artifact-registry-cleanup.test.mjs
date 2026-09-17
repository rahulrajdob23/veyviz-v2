import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { stripHclComments } from './hcl-source.mjs';

// T4-7 gate.
//
// The defect this exists for: the Artifact Registry repository carried a cleanup
// policy that DELETED on `tagState: ANY`, so it reached images the deploy had
// just pushed and tagged. The run failed MANIFEST_UNKNOWN on an image that had
// been pushed 40 minutes earlier.
//
// This gate is keyed to the RULE - "no declared policy may delete a TAGGED
// image" - and not to any literal id or duration string. Three gates in this
// program have already gone stale because they were keyed to a literal (the
// Mongo authority proof's `14`, the convergence test's `'--atomic'`, the
// tailscale chart version nothing compared). So the audit below reads every
// cleanup_policies block declared, whatever it is called, and judges it on what
// it would DO.
//
// It reads the source with comments STRIPPED FIRST. A review reproduced two
// green mutations against the pre-strip parser: a decoy `# condition { tag_state
// = "UNTAGGED" }` written above the real `condition { tag_state = "ANY" }`, and
// the whole fix commented out line by line. Terraform ignores comments; a gate
// that reads them is reading a policy that does not exist.

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const AUDITED_MODULE = 'deploy/terraform/modules/gke-foundation/main.tf';
const AUDITED_RESOURCE_NAME = 'images';
const gkeFoundationMain = readFileSync(path.join(repoRoot, AUDITED_MODULE), 'utf8');

/**
 * Slice a brace-balanced HCL block starting at `openBraceIndex` (the index of
 * the block's opening `{`). Returns the body between the braces.
 *
 * The standing rule in this program is that a slicer standing between a test and
 * the rule it enforces is itself a defect surface, so this one is deliberately
 * dumb: it counts braces and nothing else. HCL string literals in this resource
 * contain no braces; if that ever changes, the parse throws rather than silently
 * returning a short body.
 */
function sliceBlockBody(source, openBraceIndex) {
  assert.equal(
    source[openBraceIndex],
    '{',
    'sliceBlockBody must be given the index of an opening brace',
  );
  let depth = 0;
  for (let index = openBraceIndex; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBraceIndex + 1, index);
      }
    }
  }
  throw new Error('unterminated HCL block: no matching close brace');
}

function extractResourceBody(source, type, name) {
  const startPattern = new RegExp(`resource\\s+"${type}"\\s+"${name}"\\s*\\{`);
  const startMatch = startPattern.exec(source);
  assert.ok(startMatch, `resource ${type}.${name} must exist`);
  return sliceBlockBody(source, startMatch.index + startMatch[0].length - 1);
}

/**
 * Every `cleanup_policies` block declared inside a resource body, parsed into
 * the facts the rules need: what the policy does, whether it can reach a tagged
 * image, and its own body so a per-policy value is never read from a sibling.
 *
 * `tagState` is reported as null when the block declares no condition at all or
 * a condition with no tag_state. That is NOT the same as "safe": Artifact
 * Registry treats an unspecified tagState as ANY, so an omission deletes tagged
 * images. The rules below therefore refuse null rather than skipping it.
 */
function parseCleanupPolicies(resourceBody) {
  const policies = [];
  const blockPattern = /cleanup_policies\s*\{/g;
  let match;
  while ((match = blockPattern.exec(resourceBody)) !== null) {
    const body = sliceBlockBody(resourceBody, match.index + match[0].length - 1);
    const id = /\bid\s*=\s*"([^"]*)"/.exec(body)?.[1] ?? null;
    const action = /\baction\s*=\s*"([^"]*)"/.exec(body)?.[1] ?? null;

    const conditionMatch = /\bcondition\s*\{/.exec(body);
    let tagState = null;
    if (conditionMatch) {
      const conditionBody = sliceBlockBody(
        body,
        conditionMatch.index + conditionMatch[0].length - 1,
      );
      tagState = /\btag_state\s*=\s*"([^"]*)"/.exec(conditionBody)?.[1] ?? null;
    }

    policies.push({
      id,
      action,
      tagState,
      body,
      hasCondition: Boolean(conditionMatch),
    });
    // Scanning deliberately continues from inside this block. A nested
    // occurrence would then be counted twice, which makes the audit stricter,
    // never weaker. (The line that used to sit here set lastIndex to the value
    // exec had already left it at, and claimed to skip past the block. It did
    // neither.)
  }
  return policies;
}

// A keepCount of 2 is not itself a delete rule, but it is what let the delete
// rule reach a live image: one signing step writes three newer versions
// (attestation, signature, SBOM) into the same package, so both protected slots
// went to signing artifacts and the image fell through.
const SIGNING_ARTIFACTS_PER_RUN = 3;

/**
 * Every rule, applied to one repository's source. Throws on the first
 * violation. Used against both the shipped Terraform and the fixtures below, so
 * there is exactly one code path to keep honest.
 */
function auditImagesRepository(source) {
  const stripped = stripHclComments(source);
  const body = extractResourceBody(stripped, 'google_artifact_registry_repository', 'images');

  // Fail closed on a shape this gate cannot judge, the same posture it takes for
  // an unrecognised action. Making the policies per-profile with a `dynamic`
  // block is the natural next edit to this resource, and the block header
  // (`dynamic "cleanup_policies" {`) does not match the static block pattern at
  // all, so a DELETE/ANY inside one would be parsed by nothing.
  assert.ok(
    !/dynamic\s+"cleanup_policies"/.test(body),
    'cleanup_policies declared through a dynamic block cannot be judged by this ' +
      'gate; declare them statically or extend the parser to render the dynamic body',
  );

  const policies = parseCleanupPolicies(body);

  // The original defect was an UNDECLARED policy: the live repository carried
  // rules Terraform did not know about, so an apply could remove the repair and
  // bring the failure back. An empty declaration is that same hole, and so is a
  // declaration that only exists inside a comment.
  assert.ok(
    policies.length > 0,
    'google_artifact_registry_repository.images must declare its cleanup policies, ' +
      'otherwise the live policy is unmanaged and an apply can silently drop the T4-7 repair',
  );

  for (const policy of policies) {
    const label = `cleanup policy ${policy.id ?? '<unnamed>'}`;

    // Keyed to the rule, not to a list of ids: if Artifact Registry ever grows a
    // third action, this gate must go red rather than quietly waving it through
    // as "not DELETE".
    assert.ok(
      policy.action === 'DELETE' || policy.action === 'KEEP',
      `${label} declares action ${policy.action}, which this gate cannot judge; ` +
        'extend the tagged-image rule before declaring it',
    );

    if (policy.action === 'DELETE') {
      assert.ok(
        policy.hasCondition,
        `${label} has action DELETE and no condition block, so it deletes every ` +
          'version including the tagged images a deploy is referencing',
      );

      assert.notEqual(
        policy.tagState,
        null,
        `${label} has action DELETE and declares no literal tag_state; Artifact ` +
          'Registry treats an unspecified tagState as ANY, the exact shape that ' +
          'deleted a pushed image and failed the deploy with MANIFEST_UNKNOWN',
      );

      assert.equal(
        policy.tagState,
        'UNTAGGED',
        `${label} has action DELETE and tag_state ${policy.tagState}, so it can ` +
          'reach a TAGGED image. A deploy tags every image it intends to use, so ' +
          'only UNTAGGED is safe to delete.',
      );
    }

    if (policy.action === 'KEEP' && /\bmost_recent_versions\s*\{/.test(policy.body)) {
      // Read from THIS policy's body. Reading it from the resource body took the
      // first keep_count anywhere in the resource, so appending a second, smaller
      // KEEP policy passed while putting the same pair in the other order failed.
      const keepCount = /\bkeep_count\s*=\s*(\d+)/.exec(policy.body)?.[1];

      assert.notEqual(
        keepCount,
        undefined,
        `${label} declares most_recent_versions with no literal keep_count, so ` +
          'this gate cannot tell how many versions survive; declare a literal',
      );

      assert.ok(
        Number(keepCount) > SIGNING_ARTIFACTS_PER_RUN,
        `${label} keeps only ${keepCount} versions per package, but one deploy run ` +
          `adds ${SIGNING_ARTIFACTS_PER_RUN} signing artifacts (attestation, ` +
          'signature, SBOM) to the same package, so the image itself loses its ' +
          'protected slot',
      );
    }
  }

  // Without this the KEEP rule passes vacuously on zero KEEP policies, and a
  // package-scoped KEEP leaves every other package unprotected.
  assert.ok(
    policies.some(
      (policy) => policy.action === 'KEEP' && !/\bpackage_name_prefixes\s*=/.test(policy.body),
    ),
    'google_artifact_registry_repository.images must declare at least one ' +
      'repository-wide KEEP policy (no package_name_prefixes), otherwise the ' +
      'retention floor covers only the packages someone remembered to name',
  );
}

function fixture(policyBlocks) {
  return [
    'resource "google_artifact_registry_repository" "images" {',
    '  repository_id = "veyviz"',
    '  format        = "DOCKER"',
    policyBlocks,
    '}',
    '',
  ].join('\n');
}

const SAFE_DELETE = [
  '  cleanup_policies {',
  '    id     = "delete-untagged"',
  '    action = "DELETE"',
  '',
  '    condition {',
  '      tag_state  = "UNTAGGED"',
  '      older_than = "172800s"',
  '    }',
  '  }',
].join('\n');

const SAFE_KEEP = [
  '  cleanup_policies {',
  '    id     = "recent-versions-retain"',
  '    action = "KEEP"',
  '',
  '    most_recent_versions {',
  '      keep_count = 5',
  '    }',
  '  }',
].join('\n');

test('the shipped Terraform passes every cleanup-policy rule', () => {
  auditImagesRepository(gkeFoundationMain);
});

test('no Artifact Registry repository is declared outside the one this gate audits', () => {
  // The audit is scoped by resource name, which is the same shape as every gate
  // in this program that went stale. A second repository declared anywhere in the
  // tree would carry its own cleanup policies and nothing would judge them, so
  // this refuses rather than quietly covering one of two.
  const terraformRoot = path.join(repoRoot, 'deploy/terraform');
  const declarations = [];
  for (const entry of readdirSync(terraformRoot, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.tf')) continue;
    const filePath = path.join(entry.parentPath ?? entry.path, entry.name);
    const source = stripHclComments(readFileSync(filePath, 'utf8'));
    for (const match of source.matchAll(
      /resource\s+"google_artifact_registry_repository"\s+"([^"]+)"/g,
    )) {
      declarations.push(
        `${path.relative(repoRoot, filePath).split(path.sep).join('/')}:${match[1]}`,
      );
    }
  }

  assert.deepEqual(
    declarations,
    [`${AUDITED_MODULE}:${AUDITED_RESOURCE_NAME}`],
    'this gate audits exactly one Artifact Registry repository; extend ' +
      'auditImagesRepository to cover every declaration before adding another, ' +
      'otherwise the new one carries ungated cleanup policies',
  );
});

test('stripping comments does not truncate a quoted string containing //', () => {
  // The naive comment regex a reviewer proposed eats the rest of both of these
  // lines. If someone swaps the scanner for it, this goes red before the audit
  // starts passing over a corrupted body.
  const stripped = stripHclComments(gkeFoundationMain);
  assert.match(stripped, /"https:\/\/www\.googleapis\.com\/auth\/cloud-platform"/);
  assert.doesNotMatch(stripped, /T4-7\. This repository previously carried/);
});

test('a commented-out condition cannot stand in for the real one', () => {
  // Verbatim the out-of-band policy that broke the deploy, with a decoy comment
  // above it. The pre-strip parser reported UNTAGGED here and passed 4/4.
  const decoyed = fixture(
    [
      '  cleanup_policies {',
      '    id     = "delete-old"',
      '    action = "DELETE"',
      '    # condition { tag_state = "UNTAGGED" }',
      '    condition {',
      '      tag_state  = "ANY"',
      '      older_than = "172800s"',
      '    }',
      '  }',
      SAFE_KEEP,
    ].join('\n'),
  );
  assert.throws(() => auditImagesRepository(decoyed), /tag_state ANY/);
});

test('commenting the whole policy out is the undeclared hole, not a declaration', () => {
  const commentedOut = fixture(
    [SAFE_DELETE, SAFE_KEEP]
      .join('\n')
      .split('\n')
      .map((line) => `# ${line}`)
      .join('\n'),
  );
  assert.throws(() => auditImagesRepository(commentedOut), /must declare its cleanup policies/);
});

test('a block comment around the policies is the undeclared hole too', () => {
  const blockCommented = fixture(`/*\n${SAFE_DELETE}\n${SAFE_KEEP}\n*/`);
  assert.throws(() => auditImagesRepository(blockCommented), /must declare its cleanup policies/);
});

test('a dynamic cleanup_policies block is refused rather than skipped', () => {
  const dynamicPolicies = fixture(
    [
      SAFE_DELETE,
      SAFE_KEEP,
      '  dynamic "cleanup_policies" {',
      '    for_each = var.extra_cleanup_policies',
      '    content {',
      '      id     = cleanup_policies.value.id',
      '      action = "DELETE"',
      '      condition {',
      '        tag_state  = "ANY"',
      '        older_than = "172800s"',
      '      }',
      '    }',
      '  }',
    ].join('\n'),
  );
  assert.throws(() => auditImagesRepository(dynamicPolicies), /dynamic block/);
});

test('a second, smaller KEEP policy is caught wherever it is declared', () => {
  const mirrorRetain = [
    '  cleanup_policies {',
    '    id     = "mirror-retain"',
    '    action = "KEEP"',
    '',
    '    most_recent_versions {',
    '      package_name_prefixes = ["mediamtx", "coturn"]',
    '      keep_count            = 2',
    '    }',
    '  }',
  ].join('\n');

  // Appended after the safe one - the position that passed 4/4 before, because
  // the keep_count regex read the first match in the whole resource body.
  assert.throws(
    () => auditImagesRepository(fixture([SAFE_DELETE, SAFE_KEEP, mirrorRetain].join('\n'))),
    /keeps only 2 versions/,
  );
  // And in the other order, which is the only order that used to fail.
  assert.throws(
    () => auditImagesRepository(fixture([SAFE_DELETE, mirrorRetain, SAFE_KEEP].join('\n'))),
    /keeps only 2 versions/,
  );
});

test('a KEEP policy with a non-literal keep_count is refused, not skipped', () => {
  const variableKeepCount = [
    '  cleanup_policies {',
    '    id     = "recent-versions-retain"',
    '    action = "KEEP"',
    '',
    '    most_recent_versions {',
    '      keep_count = var.image_keep_count',
    '    }',
    '  }',
  ].join('\n');
  assert.throws(
    () => auditImagesRepository(fixture([SAFE_DELETE, variableKeepCount].join('\n'))),
    /no literal keep_count/,
  );
});

test('the retention floor cannot pass vacuously with no repository-wide KEEP', () => {
  assert.throws(
    () => auditImagesRepository(fixture(SAFE_DELETE)),
    /at least one repository-wide KEEP policy/,
  );

  const packageScopedOnly = [
    '  cleanup_policies {',
    '    id     = "mirror-retain"',
    '    action = "KEEP"',
    '',
    '    most_recent_versions {',
    '      package_name_prefixes = ["mediamtx", "coturn"]',
    '      keep_count            = 5',
    '    }',
    '  }',
  ].join('\n');
  assert.throws(
    () => auditImagesRepository(fixture([SAFE_DELETE, packageScopedOnly].join('\n'))),
    /at least one repository-wide KEEP policy/,
  );
});

test('an unrecognised action is refused rather than waved through as not-DELETE', () => {
  const unknownAction = [
    '  cleanup_policies {',
    '    id     = "archive-old"',
    '    action = "ARCHIVE"',
    '  }',
  ].join('\n');
  assert.throws(
    () => auditImagesRepository(fixture([SAFE_DELETE, SAFE_KEEP, unknownAction].join('\n'))),
    /cannot judge/,
  );
});

test('a DELETE policy with no condition at all is refused', () => {
  const unconditionalDelete = [
    '  cleanup_policies {',
    '    id     = "delete-everything"',
    '    action = "DELETE"',
    '  }',
  ].join('\n');
  assert.throws(
    () => auditImagesRepository(fixture([unconditionalDelete, SAFE_KEEP].join('\n'))),
    /no condition block/,
  );
});

test('a DELETE policy with a non-literal tag_state is refused', () => {
  const variableTagState = [
    '  cleanup_policies {',
    '    id     = "delete-old"',
    '    action = "DELETE"',
    '',
    '    condition {',
    '      tag_state  = var.tag_state',
    '      older_than = "172800s"',
    '    }',
    '  }',
  ].join('\n');
  assert.throws(
    () => auditImagesRepository(fixture([variableTagState, SAFE_KEEP].join('\n'))),
    /no literal tag_state/,
  );
});

// ---------------------------------------------------------------------------
// HEREDOC SHAPES, kept from four reverted rounds. No production code below - these
// only pin the behaviour this gate ALREADY has.
//
// A heredoc-aware scanner was added to hcl-source.mjs to close a placeholder-scan
// bug in the sibling gate, and it fed this one too. Three separate rounds of making
// that scanner more accurate moved where a heredoc span ended, which moved where the
// brace counter below thought a resource closed - and each time this gate ended up
// LOOSER than it started. It was reverted to baseline on 2026-08-14.
//
// The three passing tests are the regression guard for that decision: they are the
// counterexamples that were expensive to find, and they red if a heredoc scanner is
// reintroduced without them. The todo is the one shape this gate genuinely does not
// catch, recorded rather than closed. Do not close it by teaching this file about
// heredocs - that is the loop these tests exist to stop.
// ---------------------------------------------------------------------------

const UNSAFE_DELETE_ANY = [
  '  cleanup_policies {',
  '    id     = "delete-old"',
  '    action = "DELETE"',
  '',
  '    condition {',
  '      tag_state  = "ANY"',
  '      older_than = "172800s"',
  '    }',
  '  }',
].join('\n');

test('a brace inside a heredoc does not end the resource early here', () => {
  // The `# }` is stripped as a comment, so the resource stays open and the unsafe
  // policy after it is parsed. A scanner that preserved heredoc bodies made this `}`
  // real, the resource closed early, and this DELETE went unseen.
  const source = fixture(
    [
      SAFE_KEEP,
      '  description = <<-EOT',
      '    written out like this: { ... }',
      '    # }',
      '  EOT',
      UNSAFE_DELETE_ANY,
    ].join('\n'),
  );
  assert.throws(() => auditImagesRepository(source), /tag_state|ANY/i);
});

test('an unterminated heredoc does not swallow the rest of the resource here', () => {
  const source = fixture(
    [SAFE_KEEP, '  description = <<-NEVERCLOSED', '    x', UNSAFE_DELETE_ANY].join('\n'),
  );
  assert.throws(() => auditImagesRepository(source), /tag_state|ANY/i);
});

test('a nested heredoc marker collision does not end the resource early here', () => {
  // The counterexample that ended the scanner work: with masking, the span stopped
  // inside the nested heredoc and the trailing `}` closed the resource. Without it,
  // `${` stays visible and balances that brace, so the unsafe policy is exposed.
  const source = fixture(
    [
      SAFE_KEEP,
      '  description = <<-OUTER',
      '    ${<<-INNER',
      '    OUTER',
      '    INNER}',
      '  OUTER',
      UNSAFE_DELETE_ANY,
    ].join('\n'),
  );
  assert.throws(() => auditImagesRepository(source), /tag_state|ANY/i);
});

test(
  'KNOWN UNCAUGHT - a KEEP policy written inside a heredoc satisfies the retention floor',
  { todo: 'reverted 2026-08-14: closing this made this gate looser three times' },
  () => {
    // Text in a heredoc is a string, not a declaration, but nothing here knows that,
    // so this KEEP counts. Low risk in the direction that matters: it can only make
    // the gate accept a repository that declares its floor in documentation, never
    // make it miss an unsafe DELETE.
    const source = fixture([SAFE_DELETE, '  description = <<-EOT', SAFE_KEEP, '  EOT'].join('\n'));
    assert.throws(() => auditImagesRepository(source), /KEEP/);
  },
);
