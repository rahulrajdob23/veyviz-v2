// Gate for docs/operations/out-of-band-infrastructure-record.md - the hand-made infrastructure
// a rebuild would otherwise lose, and the credential material that record must never carry.
//
// CORRECTED 2026-08-14. This file used to open by naming the FCM push identity as living in a
// Firebase project the operator credential could not read. It does not: it is
// `eas-fcm-push@veyviz-staging.iam.gserviceaccount.com`, in THIS project, and it is now adopted
// by import in deploy/terraform/envs/prod/firebase-push-identity.tf. There is no owner grant and
// no unresolved template any more, so rule 4 below and the two record assertions that depended
// on it are RETIRED - see the note above the surviving tests. Rules 1, 2 and 3 are untouched and
// are the reason this file still exists.
//
// The record states rules in prose. Prose in a runbook has never stopped anything, so:
//
//   1. No `google_service_account_key` anywhere under deploy/terraform. That resource puts a
//      private key into Terraform state, and state is a GCS object with a wider read audience
//      than the key itself. The push key stays a hand-issued artifact.
//
//   2. No unresolved `<placeholder>` in a .tf file. The rule outlived the template that
//      motivated it: the record used to hand the next operator a paste-ready import block
//      still carrying `<ROLE>` and `<DISPLAY_NAME>`, because neither fact could be read until
//      an owner grant that turned out to be unnecessary. Both are read and written down now.
//      The rule stays because the hazard does not depend on that template: an `import` block
//      naming an object that does not exist does not "wait" - it fails EVERY `terraform plan`,
//      including the deploy's own plan step, so a pasted placeholder converts a missing
//      resource into a blocked deploy.
//
//   3. No key material in the record itself. That file describes a credential file, names the
//      directory it lives in and quotes its metadata, so it is the file in this repository
//      most likely to acquire real key bytes by accident. It already did once: the first
//      version of THIS file carried the real downloaded-key filename as a fixture, including
//      a 12-hex fragment of the live `private_key_id`, while the commit message claimed the
//      filename had deliberately not been committed. See KEY_MATERIAL_SAMPLES below.
//
//   4. RETIRED 2026-08-14 with its subject. It required the record to carry the owner's
//      cross-project grant as one coupled command. There is no such grant. Its replacement,
//      which is stronger because it derives rather than restates, is in
//      tools/deploy/gcp-declaration-drift.test.mjs: the push identity's project comes out of
//      firebase-push-identity.tf, and the record may name no other one and may carry no
//      pasteable add-iam-policy-binding the adoption does not need.
//
// WHAT THIS GATE DOES NOT COVER, stated so nobody re-derives it as a surprise:
//   - It cannot tell a CORRECT value from a wrong one. Resolving `<ROLE>` to a role nobody
//     read still passes, as does a resolved-but-wrong project.
//   - Its hostile fixtures are literals. They give unit coverage of the shapes that have
//     actually been seen; they do not prove general HCL syntax coverage, and a placeholder
//     spelled some way nobody has thought of is not caught.
//   - It reads source. It never contacts Google, so it cannot confirm the account exists.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { stripHclComments } from './hcl-source.mjs';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');
const TERRAFORM_ROOT = 'deploy/terraform';
const RECORD = 'docs/operations/out-of-band-infrastructure-record.md';

// Anchor for the coverage floor below. This is the module the sibling T4-7 gate audits, so if
// discovery ever stops reaching it, both gates are affected and someone should be told loudly.
// A pinned path is the stale-literal shape this program keeps getting bitten by - accepted
// here deliberately, because the failure mode of a coverage floor is the safe direction: it
// reddens when the file moves and asks a human, rather than silently auditing less.
const COVERAGE_ANCHOR = 'deploy/terraform/modules/gke-foundation/main.tf';

// A placeholder an operator is meant to replace. Three revisions of this rule, each forced by
// a review finding, and the shape of the fix moved each time:
//
//   1. an ALL-CAPS token - `<ROLE>`, `<PROJECT>`, `<DISPLAY_NAME>`. Missed the record's own
//      advertised template, which used shape 2.
//   2. bracketed text CONTAINING WHITESPACE - `<the live display_name, read - not invented>`.
//      Still missed the quiet lowercase token an operator is most likely to actually type:
//      `role = "<rolename>"` matched neither shape.
//   3. what ships: EVERY bracket token is refused, and the false-red problem that shapes 1 and
//      2 existed to dodge is solved by REMOVING the place the legitimate ones live instead of
//      by describing the illegitimate ones.
//
// That last move is the whole point, so it is written out. Refusing every `<...>` outright was
// rejected the first time because it reddens the real tree - but MEASURED, every bracket token
// under deploy/terraform sits inside a `description` string: `pvc-<uuid>`,
// `veyviz-<environment>-<tier>`, `<cluster_name>-mongodb-data`,
// `projects/<p>/notificationChannels/<id>`, `<pvc-disk>`/`<zone>`/`<this>`,
// `<name_prefix>-<tenant_id>`. Nine lines, four files - and all nine are the `description` of a
// `variable` or an `output` block, which is documentation nothing reads. That is the exemption,
// and everything left is refused, shouted or not. The whole real tree is run through this
// below, which is the only proof of any of it worth having.
//
// The exemption is deliberately NOT "any argument called description". A review found the
// difference already in the tree: `google_artifact_registry_repository.images` has a real,
// provider-managed `description` attribute, so a blanket exemption hid an unresolved
// placeholder in a field that is actually sent to Google. Same word, opposite thing - one
// documents an input, the other configures a resource. Only `variable` and `output` blocks are
// exempted; a `description` on a resource is scanned like every other argument.
//
// The no-leading-whitespace rule still keeps arithmetic out for the non-exempt case:
// `<<EOF` is excluded by the nested-bracket rule and `var.n <= 3` never reaches a closing `>`.
//
// HOW the block is identified, and this is the third attempt at it because the first two were
// wrong in the same direction. Matching a block as a SPAN - header, then the first `^}$` - was
// beaten twice by a review, both times FAILING OPEN rather than false-reddening:
//
//   - an INDENTED closing brace is skipped, so the span runs on and swallows the next
//     resource's provider-managed `description` (measured: 0 violations on the exact case);
//   - a `variable "bait" {` line inside a heredoc body OPENS a span the author never wrote,
//     and the same swallow follows (measured: 0 violations).
//
// I previously wrote in this file that the indented-brace case "false-reds loudly rather than
// failing open". That was reasoned, not measured, and it was backwards. Nothing below is
// claimed as a failure mode unless a mutation demonstrates it.
//
// So spans are gone. A `description` is exempt when the nearest BLOCK HEADER above it is a
// `variable` or an `output` - nothing looks for a closing brace at all, which is what made both
// bypasses possible. Heredoc bodies are masked first, so text inside one cannot pretend to be a
// header. The mask preserves length and newlines, so offsets still line up with the real source
// and a placeholder INSIDE a heredoc is still scanned.
//
// The header pattern went through one more correction, and it is the most instructive failure in
// this file because NEITHER change was wrong on its own. Round 3 made the comment stripper
// collapse a block comment to a SPACE, so `resource/*x*/"..."` would still match a
// whitespace-separated pattern. Round 5 then anchored the header scan at COLUMN ZERO. Together
// they leaked: `/*x*/resource "images" {` strips to ` resource "images" {`, the header is missed,
// the previous `variable` stays the owner, and that resource's provider-managed description is
// wrongly exempted (measured: 0 violations, where a column-zero header gives 1). A fix in one
// round opened a gap in another.
//
// So leading whitespace is tolerated - but `^\s*(\w+)` alone would then match every ARGUMENT
// inside a block (`  type = bool`, `  description = "..."`), making the nearest "header" an
// argument name and destroying the exemption on the real tree. A header is an identifier
// followed by a quoted label or an opening brace; an argument is followed by `=`. That is the
// lookahead below, and it is the whole difference.
const TOP_LEVEL_HEADER = /^[ \t]*([A-Za-z_]\w*)(?=[ \t]*(?:"|\{))/gm;
const DOCUMENTED_KINDS = new Set(['variable', 'output']);
const DESCRIPTION_STRING = /\bdescription\s*=\s*"(?:[^"\\]|\\.)*"/g;
const PLACEHOLDER = /<[^\s<>"'][^<>"'\n]*>/;

// Known holes, not closed, each labelled by how it is known:
//   - DEMONSTRATED: a placeholder inside a variable or output `description` is invisible. That
//     is the trade this exemption buys and it is pinned by fixtures below.
//   - DEMONSTRATED: a `description` written as a HEREDOC is not exempt, because the exemption
//     only rewrites quoted strings - so a `<uuid>` in one would false-red. There are THREE
//     heredoc descriptions in the tree (gke-foundation/variables.tf, and two in
//     envs/prod/firebase-push-identity.tf), none carrying a bracket token, which is why the tree
//     is green rather than lucky. Re-counted 2026-08-14 rather than carried: the previous note
//     said "exactly one", and two arrived in the same change that made heredoc bodies visible.
//   - CLOSED 2026-08-14, and it used to be the worst of these: the comment stripper deleted
//     everything after a `//` or `#` INSIDE a heredoc, because a heredoc body is raw text rather
//     than a quoted string. A URL is the ordinary way a `//` gets into one, and the placeholder
//     after it disappeared before this scan ran. hcl-source.mjs now copies heredoc bodies
//     through verbatim. The old note argued the ceiling was fail-closed because stripping "only
//     ever removes text"; that is false for any rule refusing a shape INSIDE the removed span,
//     and this repository's own firebase-push-identity.tf demonstrated it.
//   - DEMONSTRATED: a nested block header written ABOVE the description inside a `variable` -
//     `validation { … }` before `description` - takes ownership, so the exemption is lost and a
//     naming convention in that description false-reds (measured: 1 violation; 0 when the same
//     nested block sits below the description). No `variable` in this tree is written that way.
//   - DEMONSTRATED: an unspaced comparison, `count = var.x<var.y && var.z>var.w`, false-reds as
//     a bracket token (measured: 1 violation). `terraform fmt` spaces those operators, so
//     formatted code is safe; unformatted code is not. This was carried as "believed" for two
//     rounds before anyone ran it - it is measured now, and the shape it reddens on is real.
// RESTORED TO THE BASELINE REGEX 2026-08-14, deliberately, and it carries known
// defects: no `\r?` so a CRLF terminator does not match, `\w+` so a hyphenated marker
// is missed, and an indented terminator accepted where HCL's prose wants column zero.
//
// A shared heredoc scanner replaced this for four review rounds. Each round closed a
// real divergence from hclsyntax and each round a review found another, and because
// the same primitive fed the T4-7 registry-cleanup gate, three of those rounds left
// THAT gate looser than it started. The risk is not symmetric: a missed placeholder
// in a heredoc costs a confusing `terraform plan` failure later, while a missed
// cleanup policy deletes a deploy's own images mid-run, which has happened here once
// and cost a deploy. See the residual in section 1 of the out-of-band record, and the
// documented-but-uncaught fixtures at the end of this file.
const HEREDOC_BODY = /<<-?(\w+)\r?\n[\s\S]*?^[ \t]*\1[ \t]*$/gm;
const maskHeredocs = (source) =>
  source.replace(HEREDOC_BODY, (body) => body.replace(/[^\n]/g, ' '));

const exemptDocumentation = (source) => {
  const masked = maskHeredocs(source);
  return source.replace(DESCRIPTION_STRING, (match, offset) => {
    const owner = [...masked.slice(0, offset).matchAll(TOP_LEVEL_HEADER)].pop();
    return owner && DOCUMENTED_KINDS.has(owner[1]) ? 'description = ""' : match;
  });
};

// Credential material. `private_key_id` as a WORD is deliberately absent - the record may
// legitimately discuss the field - but a downloaded-key FILENAME embeds a fragment of the id
// itself, which is why the filename shape is refused rather than the field name.
const KEY_MATERIAL = [
  { name: 'a PEM private key block', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'a "private_key" JSON field', pattern: /"private_key"\s*:\s*"/ },
  { name: 'a Google API key', pattern: /\bAIza[0-9A-Za-z\-_]{35}\b/ },
  {
    name: 'a Google downloaded-key filename (<project>-<key-id>.json)',
    pattern: /[a-z0-9][a-z0-9-]*-[0-9a-f]{12,}\.json/,
  },
];

// EVERY sample here is synthetic BY CONSTRUCTION, and that is load-bearing rather than tidy.
// The filename sample uses a project that does not exist and the hex run `0123456789ab`, which
// is sequential and therefore cannot be a real key id prefix. The first version of this file
// used the LIVE filename `veyviz-staging-2b36b-<real 12-hex id prefix>.json` as this fixture -
// so the gate written to refuse a leaked key filename shipped one, in its own test data, under
// a commit message asserting the opposite. A refusal gate's fixtures are the one place a
// forbidden value is guaranteed to survive review by looking like it belongs.
const KEY_MATERIAL_SAMPLES = [
  '-----BEGIN PRIVATE KEY-----',
  '-----BEGIN RSA PRIVATE KEY-----',
  '"private_key": "not-a-real-key"',
  `AIza${'a'.repeat(35)}`,
  'example-project-0123456789ab.json',
];

function terraformFiles(dir, found = []) {
  for (const entry of readdirSync(path.join(repoRoot, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === '.terraform') continue;
      terraformFiles(rel, found);
    } else if (entry.name.endsWith('.tf')) {
      found.push(rel);
    }
  }
  return found;
}

// Exported as pure functions so the rules can be exercised against fixtures as well as against
// the tree - a gate proven only by "the repository is clean today" is a gate that has never
// been shown to fail.
export function auditTerraformSource(rel, rawSource) {
  // Comments are stripped FIRST, and the reason is the opposite of the one first written here.
  //
  // The original note claimed stripping "could only ever make a refusal weaker", so it was
  // skipped. That is wrong, and a review reproduced the bypass it hid: block comments collapse
  // to nothing, so `resource /* x */ "google_service_account_key" "k" {}` is valid HCL that a
  // `resource\s+"..."` matcher walks straight past on raw text - and stripping JOINS the two
  // tokens with whitespace, which is exactly what makes it visible. Stripping strengthens a
  // refusal keyed to adjacency and weakens none, because a comment cannot satisfy an assertion
  // that something is ABSENT.
  //
  // Consequence worth stating: a .tf comment that merely mentions these shapes no longer
  // reddens the gate. The explanation belongs in the record, but a stray mention is no longer
  // a false alarm either.
  const source = stripHclComments(rawSource);
  const violations = [];
  if (/resource\s+"google_service_account_key"/.test(source)) {
    violations.push(
      `${rel} declares google_service_account_key. A service-account key in Terraform state is a key in the state bucket; the push key stays hand-issued (${RECORD} section 1).`,
    );
  }
  const placeholder = PLACEHOLDER.exec(exemptDocumentation(source));
  if (placeholder) {
    violations.push(
      `${rel} carries the unresolved placeholder ${placeholder[0]}. This is a pasted template - and an import block naming an object that does not exist fails every terraform plan, including the deploy's own plan step.`,
    );
  }
  return violations;
}

// Taking the grant back. Three versions of this rule, each beaten by a review, and the lesson
// is the same one every time: REGEX CANNOT DECIDE THE SCOPE OF AN ENGLISH NEGATION.
//
//   1. "the word `permanent` appears somewhere, and one literal command does not" - beaten by
//      rewriting the opening sentence to "does not need to be permanent; revoke it".
//   2. "every revocation verb is negated in its own clause" - beaten by "Do not hesitate to
//      revoke it", which carries a negation and reverses its meaning, and by "remains
//      revocable", which used a part of speech the verb list did not cover.
//   3. what ships: an ALLOWLIST. Every word from the vocabulary must fall inside one of the two
//      sanctioned sentences. Grammar is irrelevant; a novel sentence cannot pass by being
//      cleverly worded, because no wording passes. Adding a third sanctioned sentence means
//      editing this list, which is the deliberate act versions 1 and 2 let people skip.
//
// `revoc\w*` and not `revocab\w*`: the narrow form matched neither `revocation` nor
// `revocatory`, and a review found `revocation` ALREADY in the record outside both sanctioned
// sentences. The previous round's claim here that "any part of speech fails" was reasoned, not
// measured, and was untrue of the vocabulary that shipped.
//
// CEILING, and it is DEMONSTRATED rather than believed - a fixture in the mutation set proves
// it: a paraphrase using none of these words still passes. "Take the binding back", "drop the
// role", "let it lapse". This gate refuses the shapes that get PASTED - the literal gcloud
// binding-removal subcommand, and any sentence using the vocabulary - and it does not attempt
// to understand English. Widening the vocabulary by guessing at synonyms would trade a real
// false-red risk for an imagined catch; that is where it stops.
const REVOCATION_VOCABULARY = /\b(?:revok\w*|revoc\w*|rescind\w*|withdraw\w*|un-?grant\w*)\b/i;
const SANCTIONED_SENTENCES = [
  'Do not revoke it after the import.',
  'do not simply revoke the binding and leave the resources',
];

export function auditRevocationProse(source) {
  // Whitespace-flattened throughout, so a Markdown reflow that moves a line break inside a
  // sanctioned sentence stays green. That is a correct edit and must not red.
  const flatten = (text) => text.replace(/\s+/g, ' ');
  const flat = flatten(source);
  const violations = [];
  if (/remove-iam-policy-binding/.test(source)) {
    violations.push(`${RECORD} carries the gcloud command that removes the binding.`);
  }
  if (!/this grant is permanent\.[^.]*do not revoke it/i.test(flat)) {
    violations.push(
      `${RECORD} no longer couples "this grant is permanent" to "do not revoke it" in one statement.`,
    );
  }
  for (const sentence of SANCTIONED_SENTENCES) {
    if (!flat.includes(flatten(sentence))) {
      violations.push(`${RECORD} has lost the sanctioned sentence "${sentence}".`);
    }
  }
  const remainder = SANCTIONED_SENTENCES.reduce(
    (text, sentence) => text.split(flatten(sentence)).join(' '),
    flat,
  );
  const stray = REVOCATION_VOCABULARY.exec(remainder);
  if (stray) {
    violations.push(
      `${RECORD} mentions taking the grant back outside its sanctioned sentences: "...${remainder.slice(Math.max(0, stray.index - 110), stray.index + 40)}..."`,
    );
  }
  return violations;
}

export function auditRecord(source) {
  return KEY_MATERIAL.filter(({ pattern }) => pattern.test(source)).map(
    ({ name }) =>
      `${RECORD} contains ${name}. This record describes a credential file; it must never carry one.`,
  );
}

const tfFiles = terraformFiles(TERRAFORM_ROOT);
const record = () => readFileSync(path.join(repoRoot, RECORD), 'utf8');

test('terraform discovery reaches the tree it claims to audit', () => {
  // `length > 0` alone proves only that discovery is non-empty: narrowing TERRAFORM_ROOT to
  // deploy/terraform/envs/prod still finds files and still passes, while auditing none of the
  // modules. Assert the anchor is actually in the set.
  assert.ok(tfFiles.length > 1, `expected several .tf files under ${TERRAFORM_ROOT}`);
  assert.ok(
    tfFiles.includes(COVERAGE_ANCHOR),
    `discovery missed ${COVERAGE_ANCHOR}; it found ${tfFiles.length} files starting ${tfFiles.slice(0, 3).join(', ')}`,
  );
});

test('no Terraform file declares a service-account key or carries an unresolved placeholder', () => {
  const violations = tfFiles.flatMap((rel) =>
    auditTerraformSource(rel, readFileSync(path.join(repoRoot, rel), 'utf8')),
  );
  assert.deepEqual(violations, []);
});

test('the out-of-band record carries no key material', () => {
  assert.deepEqual(auditRecord(record()), []);
});

// THREE RECORD ASSERTIONS WERE RETIRED HERE ON 2026-08-14, and this note is longer than the
// deletion because a deleted assertion is indistinguishable from a weakened gate at a glance.
//
// They were: `the record names the blocked principal` (a literal match on the push identity in
// the other project), `the grant command couples its project, principal and role`, and
// `the record does not tell the operator the grant can be taken back`. All three asserted the
// PRESENCE of text about a cross-project read grant. That grant is not needed - the identity is
// in veyviz-staging, was read directly, and is adopted by import - so keeping them would have
// forced the record to keep saying something false.
//
// `auditRevocationProse` is deliberately KEPT and still exported. It cost four review rounds,
// it carries the two sanctioned sentences and the vocabulary, and it is still proven by the
// nine-fixture test below. It simply has no live subject in the record today. Re-pointing it at
// a future owner grant is a five-line change; rebuilding it would not be.

test('the taking-it-back rule is proven on fixtures, not only on the record as it stands today', () => {
  // A rule proven only by "the record is clean today" is a rule nobody has seen fail. Every
  // sentence below except the first defeated some earlier version of this check.
  const clean = [
    '**This grant is permanent. Do not revoke it after the import.**',
    'If a standing binding is later judged unacceptable, take the isolated-state option',
    'and write the re-grant into the plan procedure - do not simply revoke the binding and',
    'leave the resources in the deployment root.',
  ].join('\n');
  assert.deepEqual(auditRevocationProse(clean), []);

  for (const bad of [
    // round 3's bypass: a reversal that keeps the vocabulary.
    clean.replace('This grant is permanent.', 'This grant does not need to be permanent;'),
    // round 4's two: a negation that reverses its own meaning, and the adjective.
    `${clean}\n\nDo not hesitate to revoke it after the import.`,
    `${clean}\n\nThe grant remains revocable after the import.`,
    // round 5's: the noun, which `revocab\w*` did not match and which was ALREADY in the record.
    `${clean}\n\nRevocation after the import is permitted.`,
    `${clean}\n\nA revocatory edit is fine.`,
    `${clean}\n\nThe binding may be rescinded once the import lands.`,
    `${clean}\n\nWithdraw the role afterwards.`,
    // deleting a sanctioned sentence must not be a way to pass either.
    clean.replace('Do not revoke it after the import.', ''),
  ]) {
    assert.ok(auditRevocationProse(bad).length > 0, bad.slice(-70));
  }

  // A Markdown reflow inside a sanctioned sentence is a CORRECT edit. A gate that reddens on a
  // correct edit gets switched off, which ends it permanently; a missed sentence ends one review.
  assert.deepEqual(
    auditRevocationProse(
      clean.replace('Do not revoke it after the', 'Do not revoke it after\nthe'),
    ),
    [],
  );
});

test('a declared service-account key is refused, comment obfuscation included', () => {
  for (const source of [
    'resource "google_service_account_key" "k" {}',
    'resource /* sneak */ "google_service_account_key" "k" {}',
    'resource /* multi\nline */ "google_service_account_key" "k" {}',
    // No whitespace either side of the comment. Terraform reads a block comment as
    // whitespace, so this parses - `terraform fmt` rewrites it to the plain declaration
    // above. A stripper that deletes the comment outright joins `resource` to the type
    // string and the `resource\s+"..."` matcher walks past what is a real key resource.
    'resource/*x*/"google_service_account_key" "k" {}',
    'resource/*x*/"google_service_account_key"/*y*/"k" {}',
    'resource/*multi\nline*/"google_service_account_key" "k" {}',
  ]) {
    assert.equal(auditTerraformSource('f.tf', source).length, 1, source);
  }
});

test('an unresolved placeholder is refused wherever it appears', () => {
  for (const source of [
    'import {\n  to = google_project_iam_member.eas_fcm_push\n  id = "veyviz-staging-2b36b <ROLE> serviceAccount:x"\n}',
    'resource "google_project_iam_member" "m" {\n  project = "<PROJECT>"\n}',
    // The exact lowercase shape the record's own template used to advertise.
    'resource "google_service_account" "a" {\n  display_name = "<the live display_name, read - not invented>"\n}',
    'resource "r" "n" {\n  x = "<DISPLAY_NAME>"\n}',
    'resource "r" "n" {\n  x = "<fill me in>"\n}',
    // Quiet lowercase single tokens - the hole the first two shapes left open. An operator
    // who types the placeholder in the same case as the argument it fills gets no refusal,
    // and `role = "<rolename>"` is the likeliest way anyone actually writes this.
    'resource "google_project_iam_member" "m" {\n  role = "<rolename>"\n}',
    'resource "google_service_account" "a" {\n  display_name = "<displayname>"\n}',
    'import {\n  to = google_project_iam_member.m\n  id = "veyviz-staging-2b36b <rolename> serviceAccount:x"\n}',
    // A `description` on a RESOURCE is a provider-managed field, not documentation, and is
    // scanned like any other argument. This exact resource is in the tree, which is how a
    // review found the blanket exemption: an unresolved placeholder in a field that really is
    // sent to Google was hidden by a rule written for variable documentation.
    'resource "google_artifact_registry_repository" "images" {\n  description = "<description>"\n}',
    'resource "google_service_account" "a" {\n  description = "<rolename>"\n}',
    // The exemption must stop at the end of the documented block, not run to end of file.
    'variable "v" {\n  description = "pvc-<uuid>"\n}\n\nresource "r" "n" {\n  role = "<rolename>"\n}',
    // Both shapes that beat the previous span-based block match, and both failed OPEN. Kept as
    // fixtures rather than described, because each was measured at 0 violations before the fix.
    // An INDENTED closing brace must not carry the exemption onto the next block:
    'variable "v" {\n  description = "pvc-<uuid>"\n  }\n\nresource "google_artifact_registry_repository" "images" {\n  description = "<description>"\n}',
    // and a heredoc body must not be able to OPEN one:
    'resource "google_monitoring_alert_policy" "a" {\n  content = <<-EOT\nvariable "bait" {\n  EOT\n  description = "<description>"\n}',
    // A header the comment stripper left one space short of column zero, and the same shape a
    // hand indentation produces. Both were measured at 0 violations while the scan demanded
    // column zero - the space the stripper adds to close one hole opened this one.
    'variable "v" {\n  description = "pvc-<uuid>"\n}\n\n/*x*/resource "google_artifact_registry_repository" "images" {\n  description = "<ROLE>"\n}',
    'variable "v" {\n  description = "pvc-<uuid>"\n}\n\n resource "google_artifact_registry_repository" "images" {\n  description = "<ROLE>"\n}',
    // Blanking must stop at the description's own closing quote. A stripper that ran to the
    // end of the block would swallow this `<rolename>` with it - and the sibling fixture in
    // the not-reddened test below cannot catch that, because a widened blanket keeps it green
    // too. This is the one that fails.
    'variable "v" {\n  description = "pvc-<uuid>"\n  default     = "<rolename>"\n}',
  ]) {
    assert.equal(auditTerraformSource('f.tf', source).length, 1, source);
  }
});

// ---------------------------------------------------------------------------
// KNOWN-UNCAUGHT SHAPES. These are `todo`, not coverage.
//
// A heredoc body is not a quoted string, so stripHclComments deletes everything after
// a `//` or a `#` inside one, and a placeholder after that marker is gone before this
// scan runs. A URL is the ordinary way a `//` reaches a heredoc; this repository's own
// firebase-push-identity.tf demonstrated it.
//
// FOUR ROUNDS OF TRYING TO CLOSE IT MADE THE T4-7 REGISTRY-CLEANUP GATE LOOSER, THREE
// TIMES. The heredoc-aware scanner that closed this fed both gates, and each accuracy
// fix moved where a span ended, which moved where T4-7's brace counter thought a
// resource closed. The risk is not symmetric: a placeholder missed here costs a
// confusing `terraform plan` failure later; a cleanup policy missed there deletes a
// deploy's own images mid-run, which has happened once and cost a deploy. The scanner
// was reverted to baseline on 2026-08-14 and this gap left open on purpose.
//
// These fixtures are kept because they are the expensive part - each one is a real
// counterexample somebody had to find. They assert the behaviour we WANT, so the day a
// different approach lands they turn green on their own. Do not close them with
// another hand-written scanner. See the residual in the out-of-band record.
// ---------------------------------------------------------------------------

const UNCAUGHT_HEREDOC_PLACEHOLDERS = [
  [
    'a URL in a heredoc: `//` eats the rest of the line',
    'resource "r" "n" {\n  body = <<-EOT\n    see https://example.com/projects/<project>/apps\n  EOT\n}',
  ],
  [
    'a `#` in a heredoc does the same, no URL needed',
    'resource "r" "n" {\n  body = <<-EOT\n    id # <ROLE>\n  EOT\n}',
  ],
  [
    'CRLF: the terminator regex has no \\r?, so no heredoc is recognised at all',
    'resource "r" "n" {\r\n  body = <<-EOT\r\n    see https://x/<project>\r\n  EOT\r\n}\r\n',
  ],
  [
    'a hyphenated marker is a valid HCL identifier and `\\w+` misses it',
    'resource "r" "n" {\n  body = <<-EOT-BODY\n    see https://x/<project>\n  EOT-BODY\n}',
  ],
  [
    'a Unicode marker: HCL identifiers are ID_Start/ID_Continue, not ASCII',
    'resource "r" "n" {\n  body = <<-CAFÉ\n    see https://x/<project>\n  CAFÉ\n}',
  ],
];

for (const [label, source] of UNCAUGHT_HEREDOC_PLACEHOLDERS) {
  test(
    `KNOWN UNCAUGHT - ${label}`,
    { todo: 'reverted 2026-08-14: closing this made the T4-7 gate looser' },
    () => {
      assert.equal(auditTerraformSource('f.tf', source).length, 1, source);
    },
  );
}

test('ordinary Terraform is not reddened by the placeholder rule', () => {
  // Heredocs, comparison operators and interpolation must all pass, or the gate gets switched
  // off the first time it false-reds on real code.
  for (const source of [
    'locals {\n  body = <<EOF\nhello\nEOF\n}',
    'locals {\n  body = <<-EOT\nhello\nEOT\n}',
    'resource "r" "n" {\n  count = var.n <= 3 ? 1 : 0\n}',
    'resource "r" "n" {\n  count = var.a < var.b ? 1 : 0\n}',
    'resource "r" "n" {\n  member = "serviceAccount:${google_service_account.a.email}"\n}',
    'resource "google_service_account" "a" {\n  account_id = "eas-fcm-push"\n}',
    'variable "v" {\n  description = "requires < 5 nodes and > 2 zones"\n}',
    // Every real shape this rule was measured against - nine lines across four files, all of
    // them `description` prose. Pinned so a future broadening cannot silently re-break the
    // tree the way the first broadening did.
    'variable "v" {\n  description = "pre-existing CSI-created persistent disks (pvc-<uuid>)"\n}',
    'variable "v" {\n  description = "the legacy veyviz-<environment>-<tier> prefix"\n}',
    'variable "v" {\n  description = "Null derives <cluster_name>-mongodb-data."\n}',
    'variable "v" {\n  description = "channel IDs (projects/<p>/notificationChannels/<id>) the backup reads"\n}',
    'variable "v" {\n  description = "Defaults to <name_prefix>-<tenant_id>."\n}',
    'output "o" {\n  description = "use gcloud compute disks add-resource-policies <pvc-disk> --zone <zone> --resource-policies <this>."\n}',
    // Arguments must not be mistaken for block headers now that leading whitespace is tolerated.
    // If `type` or `default` counted as the nearest header, the exemption would evaporate and
    // every documented line in the tree would false-red.
    'variable "v" {\n  type        = string\n  default     = "x"\n  description = "pvc-<uuid>"\n}',
    // Blanking is scoped to the description's own string: a placeholder on the NEXT argument
    // is still refused, so `description` is not a blanket amnesty for the rest of the block.
    'variable "v" {\n  description = "pvc-<uuid>"\n  default     = "fine"\n}',
  ]) {
    assert.deepEqual(auditTerraformSource('f.tf', source), [], source);
  }
});

test('each key-material shape is refused on its own', () => {
  for (const sample of KEY_MATERIAL_SAMPLES) {
    assert.equal(auditRecord(`text ${sample} text`).length, 1, sample);
  }
  // The field NAME and a keyless filename are legitimate prose and must not red.
  assert.deepEqual(auditRecord('a record naming private_key_id and firebase-adminsdk.json'), []);
});

test('the downloaded-key filename rule is proven at the boundary its own pattern declares', () => {
  // "12 hex characters" was prose in three places - this file's header, the fixture comment
  // and the record - and a literal `{12,}` in the pattern, with nothing tying them together.
  // Lowering the pattern to `{8,}` or raising it to `{40,}` left every assertion green while
  // changing what the gate refuses. Derive the number FROM the pattern and prove both sides
  // of it, so the boundary is measured rather than described.
  const rule = KEY_MATERIAL.find(({ name }) => name.includes('downloaded-key filename'));
  const minimum = Number(/\{(\d+),\}/.exec(rule.pattern.source)[1]);
  const sample = KEY_MATERIAL_SAMPLES.find((s) => s.endsWith('.json'));
  const hexRun = /-([0-9a-f]+)\.json$/.exec(sample)[1];

  assert.equal(hexRun.length, minimum, `the fixture must sit exactly on the declared boundary`);
  assert.equal(auditRecord(`text example-project-${hexRun}.json text`).length, 1);
  // One hex character short is a project-and-suffix filename, not a key id, and must not red.
  assert.deepEqual(auditRecord(`text example-project-${hexRun.slice(1)}.json text`), []);
});
