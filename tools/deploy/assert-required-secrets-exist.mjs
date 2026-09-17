#!/usr/bin/env node
/**
 * assert-required-secrets-exist
 *
 * One sentence: every Secret Manager secret named by any SecretProviderClass in the
 * rendered manifests of the Helm releases this run is about to install exists in the
 * target GCP project and has an ENABLED `latest` version.
 *
 * WHY IT EXISTS. On 2026-08-14 a staging rollout mounted
 * `<prefix>-iam-operator-bootstrap-secret` into `iam-service` through the Secret Manager
 * CSI driver. The secret did not exist in GCP. The pod could not mount it, never became
 * ready, Helm hit its progress deadline and rolled the release back ~15 minutes in. The
 * kubelet event was `PermissionDenied ... secretmanager.versions.access ... (or it may not
 * exist)` - ambiguous between missing and forbidden, which is why this tool refuses to
 * report either one unless it can tell them apart.
 *
 * Terraform declares that secret in `deploy/terraform/modules/tenant-cell`, and only the
 * Foundation phase applies Terraform - the Runtime phase reads outputs. So a chart change
 * can require a secret that no phase of that run creates, and nothing on the deploy path
 * checked. This runs in the Runtime phase, before any `helm upgrade`.
 */
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import yaml from 'js-yaml';

import { shellInvocation } from '../quality/run-staging-route-matrix.mjs';

// A Secret Manager resource name as the CSI driver wants it. The project is read out of
// each resourceName rather than from the ambient gcloud config, so a chart that points at
// somebody else's project is a finding rather than a silent lookup in the wrong place.
const RESOURCE_NAME = /^projects\/([^/]+)\/secrets\/([^/]+)\/versions\/(.+)$/u;

// The same names, swept raw. This is the anti-silent-miss control for the structured
// walk below: if the chart starts emitting a resourceName through a shape the parser
// cannot see, the two sets diverge and the tool refuses instead of reporting fewer
// required secrets than the render actually names.
const RESOURCE_NAME_SWEEP = /projects\/[^/\s"]+\/secrets\/[^/\s"]+\/versions\/[^\s"]+/gu;

/**
 * The ONLY version alias this gate can answer a question about, used by BOTH ends of the
 * check: `buildVersionProbeArguments` asks gcloud about exactly this version, and
 * `extractRequired` refuses any resourceName pinned to a different one.
 *
 * WHY REFUSE RATHER THAN PROBE THE PINNED VERSION. The probe used to ask about `latest`
 * unconditionally while the render could mount `/versions/1`, so a mount of a version that
 * cannot be accessed passed on the strength of an unrelated `latest` being ENABLED -
 * demonstrated as `{"mountedVersion":"1","gateOk":true}`. Two closures were available:
 * probe the rendered version, or refuse a version this probe does not ask about.
 *
 * MEASURED on the real staging render before choosing: 223 resourceName occurrences, 223 of
 * them `latest`, ZERO pinned to a number. Both charts this deploy installs emit `latest`
 * from their templates (veyviz-hub via _helpers.tpl, tailscale-operator via
 * oauth-secret-provider-class.yaml). So per-version probing is machinery for a case that
 * does not exist, while the hole it closes is real the moment somebody edits a template.
 * Refusing closes it in full and cannot itself drift, because the probe and the refusal now
 * read the same constant - move one and the other moves with it.
 *
 * A pin is refused as a GATE FAULT (exit 2), the same as every other shape `extractRequired`
 * does not understand: nothing is being claimed about the secret, only that this check
 * cannot speak to it. Teaching the gate per-version probing is the remedy, not deleting the
 * refusal.
 */
const VERIFIABLE_VERSION = 'latest';

const DEFAULT_CONCURRENCY = 12;

// -- render extraction ------------------------------------------------------------------

function splitDocuments(renderText) {
  // No CRLF normalisation, and that is a MEASUREMENT rather than an oversight. JavaScript's
  // `m` flag treats a bare \r as a line terminator, so `^---$` matches `---\r` and a CRLF
  // render - which is what a Windows checkout hands back through `--render <file>` - splits
  // identically to an LF one. A normalisation pass was written here first, then deleted
  // because mutating it away left every test green: the property held without it.
  // The CRLF test stays as a pin on the property, not on this line.
  return renderText.split(/^---$/mu);
}

function loadDocuments(renderText, source) {
  // Measured, not assumed: `yaml.loadAll()` is not used because it is all-or-nothing over
  // the whole stream. Splitting first and loading per document means one unparsable
  // manifest names itself instead of taking the parse of all 300 down with it - and any
  // document that fails is REFUSED, never skipped. A skip is how a gate goes blind to the
  // one SecretProviderClass that matters.
  const parts = splitDocuments(renderText);
  const documents = [];
  parts.forEach((part, index) => {
    if (!part.trim()) return;
    let loaded;
    try {
      loaded = yaml.load(part);
    } catch (error) {
      const first = String(error.message ?? error).split('\n')[0];
      throw new Error(
        `${source}: document ${index} does not parse as YAML (${first}). ` +
          'Refusing rather than skipping it: a skipped document is a SecretProviderClass ' +
          'this gate would never look at.',
      );
    }
    if (loaded && typeof loaded === 'object') documents.push(loaded);
  });
  return documents;
}

/**
 * The pod template a rendered document carries, or null if it carries none.
 *
 * Exported and kept as the ONE place that knows where each workload kind hides its pod
 * template. `assert-smtp-relay-auth.mjs` needs the same mapping to prove a mounted secret
 * actually reaches a container, and two walks that disagree about which kinds count is the
 * defect class this repository keeps hitting -- a Job missed by one of them is the
 * operator-realm bootstrap Job, whose mail failure rolls the whole cell back.
 */
export function podTemplateOf(document) {
  const kind = document?.kind;
  if (kind === 'Deployment' || kind === 'StatefulSet' || kind === 'DaemonSet' || kind === 'Job') {
    return document.spec?.template ?? null;
  }
  if (kind === 'CronJob') return document.spec?.jobTemplate?.spec?.template ?? null;
  if (kind === 'Pod') return document;
  return null;
}

export function collectMounts(document) {
  const kind = document.kind;
  const templates = [podTemplateOf(document)].filter(Boolean);
  const edges = [];
  for (const template of templates) {
    for (const volume of template?.spec?.volumes ?? []) {
      const name = volume?.csi?.volumeAttributes?.secretProviderClass;
      if (typeof name === 'string' && name) {
        edges.push({
          workload: `${kind}/${document.metadata?.name ?? '<unnamed>'}`,
          volume: volume.name ?? '<unnamed>',
          secretProviderClass: name,
        });
      }
    }
  }
  return edges;
}

/**
 * Pull every required Secret Manager name out of one rendered manifest set.
 *
 * Returns { required, mounts, dangling, spcCount } and THROWS on anything it cannot
 * account for. Refusing is deliberate: this gate's whole value is that it does not report
 * "zero required secrets" when it has simply stopped understanding the chart.
 */
export function extractRequired(renderText, { chart, release } = {}) {
  const source = `${chart ?? 'chart'} (release ${release ?? '<none>'})`;
  const documents = loadDocuments(renderText, source);

  const required = [];
  const mounts = [];
  const declaredClasses = new Set();
  const seenResourceNames = new Set();
  let spcCount = 0;

  for (const document of documents) {
    if (document.kind === 'ExternalSecret') {
      // values.yaml defaults externalSecrets.externalSecretSync.enabled and
      // clusterSecretStore.enabled to TRUE and only the profiles switch them off, so a
      // second secret-delivery mechanism is one values edit away. This gate does not read
      // it, so it refuses rather than passing a render it only half understands.
      throw new Error(
        `${source}: rendered an ExternalSecret (${document.metadata?.name ?? '<unnamed>'}). ` +
          'This gate only understands SecretProviderClass delivery. Teach it ExternalSecret ' +
          'before enabling that path, or the secrets it names go unchecked.',
      );
    }

    mounts.push(...collectMounts(document));

    if (document.kind !== 'SecretProviderClass') continue;
    spcCount += 1;
    const name = document.metadata?.name ?? '<unnamed>';
    declaredClasses.add(name);

    // `gke`, not `gcp`. The chart uses GKE's built-in provider behind driver
    // secrets-store-gke.csi.k8s.io. A gate keyed on `gcp` reds every SPC on day one.
    if (document.spec?.provider !== 'gke') {
      throw new Error(
        `${source}: SecretProviderClass ${name} declares provider ` +
          `"${document.spec?.provider}"; this gate only understands "gke".`,
      );
    }

    const block = document.spec?.parameters?.secrets;
    if (typeof block !== 'string') {
      // Measured on the real render: spec.parameters.secrets is a YAML BLOCK STRING in
      // 40/40 SPCs, so the path spec.parameters.secrets[].resourceName does not exist. A
      // single structured pass reads undefined, iterates nothing, and reports ZERO required
      // secrets - a silent green, the exact failure this gate exists to prevent.
      throw new Error(
        `${source}: SecretProviderClass ${name} has spec.parameters.secrets of type ` +
          `${block === undefined ? 'undefined' : typeof block}; a YAML block string is required.`,
      );
    }
    let entries;
    try {
      entries = yaml.load(block);
    } catch (error) {
      throw new Error(
        `${source}: SecretProviderClass ${name} spec.parameters.secrets does not parse ` +
          `(${String(error.message ?? error).split('\n')[0]}).`,
      );
    }
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error(
        `${source}: SecretProviderClass ${name} spec.parameters.secrets is not a non-empty ` +
          'list. An SPC that mounts nothing is a template defect, not a secret that needs no check.',
      );
    }

    for (const entry of entries) {
      const resourceName = entry?.resourceName;
      if (typeof resourceName !== 'string' || !resourceName) {
        throw new Error(
          `${source}: SecretProviderClass ${name} has an entry with no resourceName ` +
            `(${JSON.stringify(entry)}).`,
        );
      }
      if (resourceName.includes('<')) {
        // _helpers.tpl renders a missing runtime placeholder as literal `<project-id>`,
        // which `[^/]+` matches happily. That is an unresolved render, not a secret.
        throw new Error(
          `${source}: SecretProviderClass ${name} names ${resourceName}, which still carries an ` +
            'unresolved <placeholder>. The runtime values overlay did not supply it.',
        );
      }
      const match = RESOURCE_NAME.exec(resourceName);
      if (!match) {
        throw new Error(
          `${source}: SecretProviderClass ${name} names ${resourceName}, which is not ` +
            'projects/<project>/secrets/<secret>/versions/<version>.',
        );
      }
      if (match[3] !== VERIFIABLE_VERSION) {
        throw new Error(
          `${source}: SecretProviderClass ${name} names ${resourceName}, which pins version ` +
            `"${match[3]}". This gate only ever asks Secret Manager about "${VERIFIABLE_VERSION}", ` +
            `so it cannot tell you whether "${match[3]}" is mountable - and passing it would be ` +
            'a green earned by a version the pod will not use. Unpin the mount, or teach ' +
            'buildVersionProbeArguments to probe the rendered version.',
        );
      }
      seenResourceNames.add(resourceName);
      required.push({
        secret: match[2],
        project: match[1],
        version: match[3],
        resourceName,
        secretProviderClass: name,
        chart: chart ?? null,
        release: release ?? null,
      });
    }
  }

  // The control. Structured extraction must see exactly what a raw sweep of the same bytes
  // sees. Divergence means the parser has gone blind to a shape the chart now emits.
  const swept = new Set(renderText.match(RESOURCE_NAME_SWEEP) ?? []);
  const unseen = [...swept].filter((value) => !seenResourceNames.has(value));
  const invented = [...seenResourceNames].filter((value) => !swept.has(value));
  if (unseen.length > 0 || invented.length > 0) {
    throw new Error(
      `${source}: the structured SecretProviderClass walk and a raw sweep of the same bytes ` +
        `disagree (${unseen.length} seen only by the sweep, ${invented.length} only by the walk). ` +
        `First divergence: ${unseen[0] ?? invented[0]}. The parser no longer matches the chart.`,
    );
  }

  const dangling = mounts.filter((edge) => !declaredClasses.has(edge.secretProviderClass));
  return { required, mounts, dangling, spcCount };
}

// -- the floor ----------------------------------------------------------------------------

/**
 * Does this chart's own source emit SecretProviderClass documents?
 *
 * This is where the floor's expectation comes from, and it is deliberately NOT a number in
 * this file. A hardcoded minimum ("expect at least 40 SPCs") goes stale the first time a
 * service is added or removed, and a stale hardcoded count has already taken a cell down in
 * this repo - the `14` in the Mongo authority proof. Asking the chart means adding the
 * forty-first service needs no edit here, and pointing the gate at a chart that legitimately
 * ships no SPC (keda-operator) expects nothing of it.
 *
 * Throws rather than returning false when the directory cannot be read: "I could not find out
 * what to expect" must not be spelled the same way as "expect nothing".
 */
export function chartExpectsSecretProviderClasses(chartDir) {
  let entries;
  try {
    // Names, not Dirents: `dirent.path` moved to `parentPath` mid-Node-20 and the recursive
    // string form has meant "relative to chartDir" since v20.1. One shape, every runtime.
    entries = readdirSync(chartDir, { recursive: true });
  } catch (error) {
    throw new Error(
      `${chartDir}: cannot read the chart to work out whether it emits SecretProviderClasses ` +
        `(${String(error.message ?? error).split('\n')[0]}). Refusing rather than assuming none: ` +
        'assuming none is how this gate would pass a render it never understood.',
    );
  }
  for (const entry of entries) {
    const relative = String(entry);
    if (!/\.(?:ya?ml|tpl)$/u.test(relative)) continue;
    let text;
    try {
      text = readFileSync(join(chartDir, relative), 'utf8');
    } catch {
      continue;
    }
    if (/kind:\s*["']?SecretProviderClass/u.test(text)) return true;
  }
  return false;
}

/**
 * The anti-blind-gate floor.
 *
 * The raw sweep in extractRequired is the control for ONE parser going blind while the other
 * still sees. It cannot help when BOTH go blind, because zero and zero agree: an empty
 * render, a truncated `--render` file, or a walk that stops recognising the chart all produce
 * `spcCount: 0, requiredCount: 0, ok: true` - a gate that always passes, which is strictly
 * worse than no gate because it is reported as protection. This is the check that makes the
 * zero case an error instead of a pass.
 *
 * CEILING, stated rather than left to be found: the expectation is derived from the chart's
 * own source, so deleting the SPC templates AND their renders takes the expectation to false
 * along with the counts, and the floor is satisfied. It catches a render that lost what the
 * chart still declares; it cannot catch a deliberate removal of the whole mechanism. Nothing
 * short of an external list of expected secrets could, and that list is the stale hardcoded
 * number this avoids.
 */
export function assertChartFloor({ chart, spcCount, requiredCount, expectsSecretProviderClass }) {
  if (!expectsSecretProviderClass) return;
  if (spcCount > 0 && requiredCount > 0) return;
  throw new Error(
    `${chart}: the chart's own templates declare SecretProviderClass documents, but this ` +
      `render yielded ${spcCount} of them and ${requiredCount} required secret(s). ` +
      'Refusing: zero required secrets reads as "everything is present" while nothing was ' +
      'checked at all. Either the render is empty or truncated, or the walk has stopped ' +
      'recognising the chart.',
  );
}

// -- evaluation -------------------------------------------------------------------------

function secretBasename(value) {
  // `gcloud secrets list --format="get(name)"` returns the FULL resource path with the
  // project NUMBER - projects/687844045024/secrets/<name> - not the short id. Comparing
  // short names against that verbatim reports every required secret as MISSING, which is a
  // 100% false red on day one. Take the last segment on both sides.
  const text = String(value).trim();
  return text.slice(text.lastIndexOf('/') + 1);
}

export function parseExistingSecrets(text) {
  return new Set(
    String(text)
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean)
      .map(secretBasename),
  );
}

/**
 * gcloud's error line has a grammar: `ERROR: (gcloud.<command>) <STATUS>: <message>`. The
 * status token is read out of THAT POSITION rather than swept for anywhere in the body.
 *
 * WHY POSITION MATTERS. A body-wide `/NOT_FOUND/` matches inside the message too, so a
 * PERMISSION_DENIED refusal naming a secret called `...-NOT_FOUND` classified as NOT_FOUND -
 * demonstrated by codex, and it is the one confusion this gate must never make: NOT_FOUND
 * means "your config is wrong" (exit 1) and a permission refusal means "this gate is broken"
 * (exit 2). Getting them the wrong way round sends an operator to fix the wrong thing.
 *
 * The multi-word phrases below are kept as they were and are NOT forgeable the same way: a
 * Secret Manager id is [A-Za-z0-9_-]+, so it can carry a bare status token but can never
 * contain a space.
 */
const GCLOUD_STATUS = /^ERROR:\s*\(gcloud\.[^)]*\)\s*([A-Z][A-Z0-9_]*):/mu;

export function classifyGcloudFailure(text) {
  const body = String(text ?? '');
  const status = GCLOUD_STATUS.exec(body)?.[1] ?? null;
  // ORDER IS LOAD-BEARING. The measured SERVICE_DISABLED body opens with
  // "does not have permission to access projects instance [...] (or it may not exist):
  // Secret Manager API has not been used in project ...", so a PERMISSION_DENIED test placed
  // first swallows it and the operator is told to fix IAM for a disabled API.
  if (status === 'SERVICE_DISABLED' || /API has not been used in project/u.test(body)) {
    return 'SERVICE_DISABLED';
  }
  if (status === 'NOT_FOUND') return 'NOT_FOUND';
  if (status === 'PERMISSION_DENIED' || /does not have permission/u.test(body)) {
    return 'IAM_PERMISSION_DENIED';
  }
  return 'UNKNOWN';
}

// The version states this gate understands, and nothing else is treated as a verdict.
// NO_VERSION_SENTINEL is written by readVersionStates when the probe returns NOT_FOUND on a
// secret Stage A already proved exists - "the container is there, the version is not".
const USABLE_VERSION_STATE = 'ENABLED';
const NO_VERSION_SENTINEL = 'NONE';
const UNUSABLE_VERSION_STATES = new Set(['DISABLED', 'DESTROYED', NO_VERSION_SENTINEL]);

export function evaluateSecrets({
  required = [],
  mounts = [],
  dangling = [],
  existing,
  versionStates = {},
  project,
  account = null,
  declaredSecretNames = null,
  targetTfvars = null,
  charts = [],
  versionsChecked = true,
}) {
  const findings = [];
  const byWorkload = new Map();
  for (const edge of mounts) {
    if (!byWorkload.has(edge.secretProviderClass)) byWorkload.set(edge.secretProviderClass, []);
    byWorkload.get(edge.secretProviderClass).push(edge);
  }

  const bySecret = new Map();
  for (const entry of required) {
    if (!bySecret.has(entry.secret)) bySecret.set(entry.secret, []);
    bySecret.get(entry.secret).push(entry);
  }

  for (const [secret, entries] of bySecret) {
    const foreign = entries.filter((entry) => entry.project !== project);
    if (foreign.length > 0) {
      findings.push({
        kind: 'FOREIGN_PROJECT',
        secret,
        project: foreign[0].project,
        secretProviderClass: foreign[0].secretProviderClass,
        chart: foreign[0].chart,
        release: foreign[0].release,
        mountedBy: byWorkload.get(foreign[0].secretProviderClass) ?? [],
        declared: null,
      });
      continue;
    }
    const declared = declaredSecretNames ? declaredSecretNames.has(secret) : null;
    const shared = {
      secret,
      project,
      secretProviderClass: entries[0].secretProviderClass,
      chart: entries[0].chart,
      release: entries[0].release,
      versions: [...new Set(entries.map((entry) => entry.version))],
      mountedBy: byWorkload.get(entries[0].secretProviderClass) ?? [],
      declared,
    };

    if (!existing.has(secret)) {
      findings.push({ ...shared, kind: declared === false ? 'MISSING_UNDECLARED' : 'MISSING' });
      continue;
    }
    const state = versionStates[secret];
    if (state && typeof state === 'object') {
      findings.push({
        ...shared,
        kind: 'CANNOT_VERIFY',
        failure: state.failure,
        detail: state.detail,
      });
      continue;
    }
    // Case-insensitive on purpose: it removes the one way a gcloud enum-spelling change turns
    // this gate red over a healthy secret, and the three states cannot collide under folding.
    const normalized = String(state ?? '')
      .trim()
      .toUpperCase();
    if (normalized === USABLE_VERSION_STATE) continue;
    if (UNUSABLE_VERSION_STATES.has(normalized)) {
      findings.push({ ...shared, kind: 'NO_VERSION', state: state ?? null });
      continue;
    }
    // Everything else is an ANSWER THIS GATE DOES NOT HAVE, not a verdict. An empty probe
    // output and an unrecognised enum both used to land on NO_VERSION - a definite,
    // deploy-blocking claim about a state nobody verified. codex demonstrated it with "" and
    // "UNRECOGNIZED". Unverified is exit 2 ("this gate is broken"), never exit 1 ("your
    // config is wrong"); conflating those is the same defect MEDIUM 1 fixes at the other end.
    findings.push({
      ...shared,
      kind: 'CANNOT_VERIFY',
      failure: 'UNRECOGNISED_VERSION_STATE',
      detail:
        `the version probe returned ${JSON.stringify(state ?? null)}, which is not one of ` +
        `${[USABLE_VERSION_STATE, ...UNUSABLE_VERSION_STATES].join('/')}. Nothing is claimed ` +
        'about this version either way.',
    });
  }

  for (const edge of dangling) {
    findings.push({ kind: 'DANGLING_MOUNT', ...edge });
  }

  const counts = { missing: 0, noVersion: 0, cannotVerify: 0, danglingMount: 0, foreignProject: 0 };
  for (const finding of findings) {
    if (finding.kind === 'MISSING' || finding.kind === 'MISSING_UNDECLARED') counts.missing += 1;
    else if (finding.kind === 'NO_VERSION') counts.noVersion += 1;
    else if (finding.kind === 'CANNOT_VERIFY') counts.cannotVerify += 1;
    else if (finding.kind === 'DANGLING_MOUNT') counts.danglingMount += 1;
    else if (finding.kind === 'FOREIGN_PROJECT') counts.foreignProject += 1;
  }

  return {
    schemaVersion: 1,
    ok: findings.length === 0,
    project,
    account,
    targetTfvars,
    charts,
    versionsChecked,
    requiredCount: bySecret.size,
    existingCount: existing.size,
    mountCount: mounts.length,
    findings,
    counts,
    checkedAt: new Date().toISOString(),
  };
}

// -- report ------------------------------------------------------------------------------

const FOUNDATION_REMEDY = [
  '  Fix, in order, as three invocations:',
  '    1) tools\\deploy\\invoke-veyviz-staging-deploy.ps1 -Phase Foundation -TerraformAction Plan `',
  '         -Execute -RunId <RunId> -PrivateConfigPath <path>',
  '    2) same, -TerraformAction ApplyApprovedPlan -ApprovedPlanDigest sha256:<from step 1>',
  '    3) re-run -Phase Runtime',
  '',
  '  Without step 2 nothing is created: -TerraformAction defaults to Plan.',
];

function formatFinding(finding, report) {
  const lines = [];
  const mounted = finding.mountedBy?.length
    ? finding.mountedBy
        .map((edge) => `${edge.workload}  volume ${edge.volume}`)
        .join('\n             ')
    : 'nothing in this render (the SPC exists but no workload mounts it)';

  if (finding.kind === 'DANGLING_MOUNT') {
    lines.push('WORKLOAD MOUNTS A SECRETPROVIDERCLASS THIS RENDER DOES NOT CREATE.');
    lines.push('');
    lines.push(`  workload   ${finding.workload}  volume ${finding.volume}`);
    lines.push(`  wants      SecretProviderClass ${finding.secretProviderClass}`);
    lines.push('  state      NOT RENDERED');
    lines.push('');
    lines.push('  The kubelet cannot mount a class that does not exist, so the pod never');
    lines.push('  becomes ready - the same rollback symptom as a missing secret. The mount is');
    lines.push('  unconditional while the class is behind a values flag: turn the flag on, or');
    lines.push('  make the mount conditional too.');
    return lines.join('\n');
  }

  const head = {
    MISSING: 'REQUIRED SECRET NOT AVAILABLE - refusing before any helm upgrade.',
    MISSING_UNDECLARED: 'REQUIRED SECRET NOT AVAILABLE - refusing before any helm upgrade.',
    NO_VERSION: 'REQUIRED SECRET HAS NO USABLE VERSION - refusing before any helm upgrade.',
    CANNOT_VERIFY: 'CANNOT VERIFY A REQUIRED SECRET - refusing before any helm upgrade.',
    FOREIGN_PROJECT:
      'A REQUIRED SECRET NAMES A DIFFERENT PROJECT - refusing before any helm upgrade.',
  }[finding.kind];
  lines.push(head);
  lines.push('');
  lines.push(`  secret     ${finding.secret}`);
  lines.push(`  project    ${finding.project}`);

  if (finding.kind === 'MISSING' || finding.kind === 'MISSING_UNDECLARED') {
    lines.push(
      `  state      DOES NOT EXIST${finding.kind === 'MISSING_UNDECLARED' ? ', AND NOTHING DECLARES IT' : ''}` +
        `  (gcloud secrets list, asked as\n             ${report.account ?? '<unknown account>'})`,
    );
  } else if (finding.kind === 'NO_VERSION') {
    lines.push(`  state      EXISTS BUT HAS NO USABLE VERSION (state: ${finding.state ?? 'none'})`);
  } else if (finding.kind === 'CANNOT_VERIFY') {
    lines.push(
      `  state      CANNOT VERIFY - ${finding.failure} on project ${finding.project} as ` +
        `${report.account ?? '<unknown account>'}`,
    );
    if (finding.detail) lines.push(`             ${finding.detail}`);
  } else {
    lines.push('  state      NOT CHECKED - this run deploys ' + `${report.project}`);
  }

  lines.push(
    `  required   SecretProviderClass ${finding.secretProviderClass}\n` +
      `             (${finding.chart ?? '<chart>'}, release ${finding.release ?? '<release>'})`,
  );
  lines.push(`  mounted by ${mounted}`);
  if (finding.declared === true) {
    lines.push(`  declared   yes - ${report.targetTfvars} lists it in secret_names`);
  } else if (finding.declared === false) {
    lines.push(`  declared   NO - ${report.targetTfvars} does not list it in secret_names`);
  }
  lines.push('');

  if (finding.kind === 'MISSING') {
    lines.push('  This is NOT a permissions problem. The list call succeeded and this name was');
    lines.push(
      `  absent from ${report.existingCount} secrets. Terraform declares it; no phase in this run`,
    );
    lines.push('  applies Terraform - Runtime only reads outputs.');
    lines.push('');
    lines.push(...FOUNDATION_REMEDY);
  } else if (finding.kind === 'MISSING_UNDECLARED') {
    lines.push(`  Add it to ${report.targetTfvars} under secret_names and`);
    lines.push('  secret_access_bindings first - a Foundation apply creates nothing that is not');
    lines.push('  declared. Then run the Foundation cycle:');
    lines.push('');
    lines.push(...FOUNDATION_REMEDY);
  } else if (finding.kind === 'NO_VERSION') {
    lines.push('  The container exists; its version does not. Operator-owned secrets');
    lines.push('  (deploy/terraform/modules/tenant-cell/main.tf:154-165) get versions only from');
    lines.push('  -PrivateConfigPath, and a placeholder value there is dropped silently.');
  } else if (finding.kind === 'CANNOT_VERIFY') {
    lines.push('  This is a gate fault, not a missing secret. Nothing is claimed about whether');
    lines.push('  the secret exists - the question was refused, not answered.');
  } else if (finding.kind === 'FOREIGN_PROJECT') {
    lines.push('  One invocation deploys one project. A chart naming another project would mount');
    lines.push('  a secret this run never verifies. Fix the rendered profile.');
  }
  return lines.join('\n');
}

export function formatReport(report) {
  const blocks = report.findings.map((finding) => formatFinding(finding, report));
  const tail =
    `${report.findings.length === 0 ? 'OK' : 'FAIL'}: ` +
    `${report.counts.missing} of ${report.requiredCount} required secrets unavailable. ` +
    `${report.counts.noVersion} without a usable version. ` +
    `${report.counts.cannotVerify} unreadable. ` +
    `${report.counts.danglingMount} dangling mount(s). ` +
    `${report.counts.foreignProject} in a foreign project. ` +
    `(project ${report.project}, ${report.existingCount} secrets live, ` +
    `${report.mountCount} mounts, asked as ${report.account ?? '<unknown account>'})`;
  return `${blocks.length ? `${blocks.join('\n\n')}\n\n` : ''}${tail}\n`;
}

// -- process plumbing ---------------------------------------------------------------------

const GLOBAL_VALUE_FLAGS = new Set([
  'project',
  'target-tfvars',
  'out',
  'existing',
  'version-states',
  'concurrency',
]);
const GROUP_VALUE_FLAGS = new Set(['release', 'namespace', 'render']);
const GROUP_LIST_FLAGS = new Set(['values', 'set', 'set-string']);

/**
 * Strict, in the spirit of assert-release-workloads-live.mjs: an unknown flag throws and a
 * flag with no value throws. `--flag=value` is deliberately NOT supported, matching the
 * deploy script's array-argument style.
 *
 * gcp-declaration-drift.mjs is the counter-example not to copy: its parser silently accepts
 * unknown flags and lets them swallow the next token, so `--fail-on-drfit` exits 0 - a gate
 * that cannot fail, from a typo.
 */
export function parseArgs(argv) {
  const args = { charts: [] };
  let group = null;
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (typeof key !== 'string' || !key.startsWith('--'))
      throw new Error(`invalid argument ${key}`);
    const name = key.slice(2);
    if (name === 'json') {
      args.json = true;
      continue;
    }
    if (index + 1 >= argv.length) throw new Error(`--${name} needs a value`);
    const value = argv[(index += 1)];
    if (name === 'chart') {
      group = { chart: value, values: [], sets: [], release: null, namespace: null, render: null };
      args.charts.push(group);
      continue;
    }
    if (GLOBAL_VALUE_FLAGS.has(name)) {
      args[name] = value;
      continue;
    }
    if (GROUP_VALUE_FLAGS.has(name) || GROUP_LIST_FLAGS.has(name)) {
      if (!group) throw new Error(`--${name} must follow a --chart`);
      if (name === 'values') group.values.push(value);
      else if (name === 'set') group.sets.push('--set', value);
      else if (name === 'set-string') group.sets.push('--set-string', value);
      else group[name] = value;
      continue;
    }
    throw new Error(`invalid argument ${key}`);
  }
  return args;
}

function runAsync(command, args, { shell = false } = {}) {
  // helm is a real .exe, so it is spawned directly - no cmd.exe, so no metacharacter
  // question at all. gcloud on Windows is gcloud.cmd, which Node >= 20 refuses to spawn
  // without a shell, so it goes through shellInvocation's refuse-rather-than-escape guard.
  const invocation = shell ? shellInvocation(command, args) : { command, args };
  return new Promise((resolve) => {
    execFile(
      invocation.command,
      invocation.args,
      {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        // Without this a project whose Secret Manager API is disabled prints
        // "Would you like to enable and retry (y/N)?" and BLOCKS until killed. A read-only
        // preflight that can hang a deploy - or enable an API on a stray y - is worse than
        // no preflight. --quiet is passed on every call as well; this is the belt.
        env: { ...process.env, CLOUDSDK_CORE_DISABLE_PROMPTS: '1' },
      },
      (error, stdout, stderr) =>
        resolve({
          status: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout: stdout ?? '',
          stderr: stderr ?? (error ? String(error.message) : ''),
        }),
    );
  });
}

export function buildSecretsListArguments(project) {
  return ['secrets', 'list', `--project=${project}`, '--quiet', '--format=get(name)'];
}

export function buildVersionProbeArguments(project, secret) {
  // get(state), not value(state): a user projection is the documented way to read the
  // enum, and value() has been observed to leak the command's own display transform.
  //
  // The version comes from VERIFIABLE_VERSION, the same constant extractRequired refuses to
  // deviate from, so the question asked here and the question the render poses can never
  // drift apart.
  return [
    'secrets',
    'versions',
    'describe',
    VERIFIABLE_VERSION,
    `--secret=${secret}`,
    `--project=${project}`,
    '--quiet',
    '--format=get(state)',
  ];
}

async function mapPool(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

async function readVersionStates(project, secrets, concurrency) {
  const states = {};
  await mapPool(secrets, concurrency, async (secret) => {
    const result = await runAsync('gcloud', buildVersionProbeArguments(project, secret), {
      shell: true,
    });
    if (result.status === 0) {
      states[secret] = result.stdout.trim();
      return;
    }
    const body = `${result.stdout}\n${result.stderr}`;
    const failure = classifyGcloudFailure(body);
    const detail = String(result.stderr || result.stdout)
      .split('\n')[0]
      .slice(0, 300);
    if (failure === 'NOT_FOUND') {
      // Stage A already proved the container exists, so NOT_FOUND here is unambiguously
      // "exists, no usable version" rather than "no such secret".
      states[secret] = NO_VERSION_SENTINEL;
      return;
    }
    states[secret] = { failure, detail };
  });
  return states;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.project) throw new Error('--project is required');
  if (args.charts.length === 0) throw new Error('at least one --chart is required');
  const concurrency = Number(args.concurrency ?? DEFAULT_CONCURRENCY);
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error(`--concurrency must be a positive integer, got ${args.concurrency}`);
  }

  const required = [];
  const mounts = [];
  const dangling = [];
  const charts = [];
  for (const group of args.charts) {
    let renderText;
    if (group.render) {
      renderText = readFileSync(group.render, 'utf8');
    } else {
      const helmArgs = ['template', group.release ?? 'release', group.chart];
      if (group.namespace) helmArgs.push('--namespace', group.namespace);
      for (const file of group.values) helmArgs.push('--values', file);
      helmArgs.push(...group.sets);
      const result = await runAsync('helm', helmArgs);
      if (result.status !== 0) {
        throw new Error(
          `helm template failed for ${group.chart} (exit ${result.status}): ` +
            `${String(result.stderr).split('\n').slice(0, 4).join(' ')}`,
        );
      }
      renderText = result.stdout;
    }
    const extracted = extractRequired(renderText, { chart: group.chart, release: group.release });
    const requiredCount = new Set(extracted.required.map((entry) => entry.secret)).size;
    assertChartFloor({
      chart: group.chart,
      spcCount: extracted.spcCount,
      requiredCount,
      expectsSecretProviderClass: chartExpectsSecretProviderClasses(group.chart),
    });
    required.push(...extracted.required);
    mounts.push(...extracted.mounts);
    dangling.push(...extracted.dangling);
    charts.push({
      chart: group.chart,
      release: group.release,
      spcCount: extracted.spcCount,
      requiredCount,
    });
  }

  let account = null;
  let existing;
  if (args.existing) {
    existing = parseExistingSecrets(readFileSync(args.existing, 'utf8'));
    account = '<--existing fixture>';
  } else {
    const who = await runAsync('gcloud', ['config', 'get-value', 'account', '--quiet'], {
      shell: true,
    });
    account = who.status === 0 ? who.stdout.trim() || null : null;
    const listed = await runAsync('gcloud', buildSecretsListArguments(args.project), {
      shell: true,
    });
    if (listed.status !== 0) {
      const body = `${listed.stdout}\n${listed.stderr}`;
      process.stderr.write(
        'CANNOT VERIFY - could not enumerate Secret Manager on project ' +
          `${args.project} as ${account ?? '<unknown account>'}: ` +
          `${classifyGcloudFailure(body)}\n  ${String(listed.stderr).split('\n')[0]}\n` +
          '  This is a gate fault, not a missing secret. Nothing is claimed either way.\n',
      );
      process.exitCode = 2;
      return;
    }
    existing = parseExistingSecrets(listed.stdout);
  }

  const wanted = [
    ...new Set(required.filter((e) => e.project === args.project).map((e) => e.secret)),
  ];
  const present = wanted.filter((secret) => existing.has(secret));
  let versionStates;
  let versionsChecked = true;
  if (args['version-states']) {
    versionStates = JSON.parse(readFileSync(args['version-states'], 'utf8'));
  } else if (present.length === wanted.length) {
    versionStates = await readVersionStates(args.project, present, concurrency);
  } else {
    // Stage A already found a hard failure, so skip ~90s of version probes that cannot
    // change the verdict. The report records versionsChecked:false rather than claiming a
    // check it did not run - a green field for an unasked question is how a gate lies.
    versionsChecked = false;
    versionStates = Object.fromEntries(present.map((secret) => [secret, 'ENABLED']));
  }

  let declaredSecretNames = null;
  if (args['target-tfvars']) {
    const tfvars = JSON.parse(readFileSync(args['target-tfvars'], 'utf8'));
    declaredSecretNames = new Set(tfvars.secret_names ?? []);
  }

  const report = evaluateSecrets({
    required,
    mounts,
    dangling,
    existing,
    versionStates,
    project: args.project,
    account,
    declaredSecretNames,
    targetTfvars: args['target-tfvars'] ?? null,
    charts,
    versionsChecked,
  });

  if (args.out) writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(args.json ? `${JSON.stringify(report, null, 2)}\n` : formatReport(report));
  if (report.counts.cannotVerify > 0) process.exitCode = 2;
  else if (!report.ok) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
