// Three ways a fresh install of this product could not converge, each caught
// nowhere before it reached a real cluster.
//
// The Runtime phase installs in two passes (see
// tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1, 'Runtime'): pass 1
// brings up every workload with MongoDB sealed behind a closed NetworkPolicy,
// pass 2 opens the policy and waits with `--atomic`. Anything that makes a
// workload look permanently failed during pass 1, or that leaves a Mongo owner
// outside the allow-list after pass 2, breaks the install for good - `--atomic`
// rolls straight back to the sealed pass-1 state and the next attempt starts
// from the same place. (`--atomic` is still the default; -DisableAtomicRollback
// can drop it for a recovery run, which does not change what this test measures:
// the deadline must outlast the wait either way, because a Deployment that
// Kubernetes gives up on is failed whether or not helm then rolls back.)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { DEPLOYMENT_PROGRESS_DEADLINE_SECONDS } from './render-helm-runtime-bundle.mjs';

const read = (file) => fs.readFileSync(file, 'utf8');

const RUNTIME_BUNDLES = [
  'deploy/helm/veyviz-hub/templates/runtime-bundle.yaml',
  'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml',
];

const DEPLOY_SCRIPT = 'tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1';
const MONGO_NETWORK_POLICY = 'deploy/helm/veyviz-hub/templates/mongodb-network-policy.yaml';
const DATABASE_AUTHORITY = 'libs/data-authority/src/database-authority.ts';

// The enforced (pass 2) helm upgrade, the one that waits. Read out of the script
// rather than restated, so shortening it there cannot silently outrun the
// deadline the bundles declare.
function enforcedHelmWaitSeconds() {
  const script = read(DEPLOY_SCRIPT);
  // Anchored on the ENFORCED value set rather than on '--atomic'. --atomic moved into
  // $atomicArguments on 2026-08-13 so a recovery run can drop it, and this matcher was
  // keyed to the old inline literal: it stopped matching and failed this test, which is
  // the gate working. Anchoring on $enforcedHelmValueArguments also keeps it from
  // matching the tailscale-operator upgrade, which carries its own shorter timeout.
  const match = script.match(
    /\$enforcedHelmValueArguments \+ \$atomicArguments \+ @\(\s*'--wait',\s*'--wait-for-jobs',\s*'--timeout',\s*'(\d+)m'/,
  );
  assert.ok(match, `no enforced-pass helm --timeout found in ${DEPLOY_SCRIPT}`);
  return Number(match[1]) * 60;
}

test('every Deployment outlives the sealed-Mongo bootstrap window, in both bundles', () => {
  // Kubernetes defaults progressDeadlineSeconds to 600s. Pass 1 leaves the Mongo
  // owners crashlooping far longer than that - ~40 minutes measured on
  // veyviz-staging - so they were marked ProgressDeadlineExceeded before pass 2
  // even started, and helm's kstatus waiter reads that reason as terminal Failed.
  const waitSeconds = enforcedHelmWaitSeconds();
  assert.ok(
    DEPLOYMENT_PROGRESS_DEADLINE_SECONDS > waitSeconds,
    `progressDeadlineSeconds ${DEPLOYMENT_PROGRESS_DEADLINE_SECONDS}s must exceed the pass-2 ` +
      `helm --wait timeout of ${waitSeconds}s, or Kubernetes gives up before helm does`,
  );

  for (const bundle of RUNTIME_BUNDLES) {
    const text = read(bundle);
    const deployments = text.split('\nkind: Deployment\n').length - 1;
    assert.ok(deployments > 0, `${bundle} declares no Deployments`);

    const declared = [...text.matchAll(/^ {2}progressDeadlineSeconds: (\d+)$/gm)].map((match) =>
      Number(match[1]),
    );
    assert.equal(
      declared.length,
      deployments,
      `${bundle}: ${deployments} Deployments but ${declared.length} progressDeadlineSeconds`,
    );
    for (const value of declared) {
      assert.ok(
        value > waitSeconds,
        `${bundle}: progressDeadlineSeconds ${value}s does not outlast the pass-2 wait of ${waitSeconds}s`,
      );
    }
  }
});

// The workload-liveness assertion, and the two things `helm status deployed` cannot say.
//
// Both call sites are parsed out of the script and cross-checked against the helm upgrade
// they follow, rather than restated here: a checker pointed at the wrong namespace is
// green forever, and a test that hardcodes 'tailscale' would agree with it.
const HELM_UPGRADE_TAILSCALE =
  /'upgrade', '--install', 'tailscale-operator', \$tailscaleChartPath,\s*\r?\n\s*'--namespace', '([^']+)'/;
const HELM_UPGRADE_PRODUCT =
  /'upgrade', (\$\w+), \$chartPath, '--namespace', (\$\w+)\s*\r?\n\s*\) \+ \$enforcedHelmValueArguments/;
const LIVENESS_CALL =
  /Assert-HelmReleaseHealthy -Release (\S+) -Namespace (\S+) `\r?\n\s*-StatusPath (\S+) -WorkloadsPath (\S+)(?: (-DeferFailure))?\r?\n/g;

function livenessCallSites() {
  const script = read(DEPLOY_SCRIPT);
  const sites = [...script.matchAll(LIVENESS_CALL)].map((match) => ({
    index: match.index,
    release: match[1],
    namespace: match[2],
    statusPath: match[3],
    workloadsPath: match[4],
    deferred: match[5] === '-DeferFailure',
  }));
  assert.equal(
    sites.length,
    2,
    `expected exactly two Assert-HelmReleaseHealthy call sites in ${DEPLOY_SCRIPT}, found ${sites.length}`,
  );
  return sites;
}

test('both helm releases are checked for live workloads, not just a deployed status', () => {
  const script = read(DEPLOY_SCRIPT);
  const [tailscale, product] = livenessCallSites();

  const tailscaleUpgrade = script.match(HELM_UPGRADE_TAILSCALE);
  assert.ok(tailscaleUpgrade, `no tailscale-operator helm upgrade found in ${DEPLOY_SCRIPT}`);
  const productUpgrade = script.match(HELM_UPGRADE_PRODUCT);
  assert.ok(productUpgrade, `no enforced product helm upgrade found in ${DEPLOY_SCRIPT}`);

  // Each assertion follows its own upgrade, and the tailscale one comes first so the
  // admin plane is sampled before the ~30 minute product pass, not after it.
  assert.ok(
    tailscaleUpgrade.index < tailscale.index && tailscale.index < productUpgrade.index,
    'the tailscale workload-liveness assertion must sit between the tailscale upgrade and the product upgrade',
  );
  assert.ok(
    productUpgrade.index < product.index,
    'the product workload-liveness assertion must follow the enforced product upgrade',
  );

  // Read, do not restate: the release and namespace each checker is pointed at must be
  // the ones its own upgrade just installed.
  assert.equal(tailscale.release, "'tailscale-operator'");
  assert.equal(tailscale.namespace, `'${tailscaleUpgrade[1]}'`);
  assert.equal(product.release, productUpgrade[1]);
  assert.equal(product.namespace, productUpgrade[2]);

  // Distinct evidence files, or the second write erases the first release's proof.
  assert.notEqual(tailscale.statusPath, product.statusPath);
  assert.notEqual(tailscale.workloadsPath, product.workloadsPath);

  // The observation window is the entire gate. Shortening it at the call site would let a
  // CrashLoopBackOff sample land inside one healthy-looking run, which is measured in
  // tools/deploy/assert-release-workloads-live.mjs.
  assert.doesNotMatch(script, /assert-release-workloads-live[\s\S]{0,400}?--observation-seconds/);
});

test('a dead tailscale operator defers rather than aborting, and still fails the run', () => {
  const script = read(DEPLOY_SCRIPT);
  const [tailscale, product] = livenessCallSites();

  // Aborting here would let an admin-plane fault block every customer-facing deploy.
  assert.ok(
    tailscale.deferred,
    'the tailscale liveness assertion must pass -DeferFailure so it cannot block the product upgrade',
  );
  assert.ok(
    !product.deferred,
    'the product liveness assertion must throw where it is found; nothing runs after it',
  );

  // -DeferFailure is only honest if something drains the list. Without this throw the run
  // reports success over a dead component, which is the defect being closed.
  const drain = script.match(
    /if \(\$script:deferredRuntimeFailures\.Count -gt 0\) \{\s*\r?\n\s*throw \(/,
  );
  assert.ok(drain, 'no deferred-failure drain found; a deferred failure would be an ignored one');
  assert.ok(
    drain.index > product.index,
    'the deferred-failure drain must run after the product release is deployed',
  );
  assert.match(script, /\$script:deferredRuntimeFailures \+= \$message/);
});

test('a recorded deferred failure survives a product exception thrown before the drain', () => {
  // The drain above is only REACHED on the happy path. A product lint/template/upgrade/
  // health exception thrown after a tailscale violation was recorded skipped it, so the
  // run failed on the product error and never mentioned that the admin door was shut -
  // the same "green over a dead component" defect this lane closes one level up.
  const script = read(DEPLOY_SCRIPT);

  const helper = script.match(/function Add-DeferredRuntimeFailureDetail \{[\s\S]*?\n\}/);
  assert.ok(helper, 'no Add-DeferredRuntimeFailureDetail helper found');

  // The product exception must come FIRST and the deferred detail must be APPENDED to it.
  // Substituting one for the other would mask a product failure behind an admin-plane one.
  assert.match(
    helper[0],
    /return \(\$Message \+ \[Environment\]::NewLine \+/,
    'the deferred detail must be appended to the caller message, not substituted for it',
  );
  assert.match(
    helper[0],
    /if \(\$script:deferredRuntimeFailures\.Count -eq 0\) \{ return \$Message \}/,
    'with nothing deferred the message must come back untouched',
  );

  // The catch has to sit on the phase loop, which is the only construct every exit path
  // out of Runtime passes through.
  const guard = script.match(
    /\$manifestFailure = Update-ReleaseRunManifestSafely\s*\r?\n\s*if \(\$script:deferredRuntimeFailures\.Count -eq 0 -and -not \$manifestFailure\) \{ throw \}\s*\r?\n\s*\$failureDetail = Add-DeferredRuntimeFailureDetail -Message \$_\.Exception\.Message/,
  );
  assert.ok(
    guard,
    'the phase loop must append deferred failures to any exception and still update the manifest',
  );

  // It has to enclose the WHOLE phase - a catch inside the Runtime case would be skipped
  // by the same exceptions it is meant to survive.
  const [, product] = livenessCallSites();
  const drain = script.indexOf('if ($script:deferredRuntimeFailures.Count -gt 0) {');
  assert.ok(product.index < drain && drain < guard.index, 'the guard must sit outside the drain');
});

test('a manifest write that fails cannot erase the failure already in flight', () => {
  // PowerShell's language specification: an exception thrown from a `finally` block
  // REPLACES the one already being handled. The manifest update used to run in the phase
  // loop's `finally`, and Update-ReleaseRunManifest hashes every artifact and writes JSON -
  // a locked file or an unreadable artifact throws. That would have destroyed the product
  // failure AND the deferred admin-plane failure appended to it, leaving a manifest-write
  // error as the run's only reported cause. Confirmed by running it:
  //   powershell -Command "try { try { throw 'product' } finally { throw 'manifest' } }
  //                        catch { $_.Exception.Message }"   ->   manifest
  const script = read(DEPLOY_SCRIPT);

  assert.doesNotMatch(
    script,
    /\} finally \{\s*\r?\n\s*Update-ReleaseRunManifest\s*\r?\n\s*\}/,
    'the manifest update must not run in a finally; an exception thrown there replaces the one in flight',
  );

  // The wrapper is what makes that safe, and it is only safe if it cannot throw.
  const safely = script.match(/function Update-ReleaseRunManifestSafely \{[\s\S]*?\n\}/);
  assert.ok(safely, 'no Update-ReleaseRunManifestSafely wrapper found');
  assert.match(
    safely[0],
    /try \{\s*\r?\n\s*Update-ReleaseRunManifest\s*\r?\n\s*return ''\s*\r?\n\s*\} catch \{\s*\r?\n\s*return \$_\.Exception\.Message\s*\r?\n\s*\}/,
    'the wrapper must swallow its own failure and hand the message back, never throw it',
  );

  // ORDERING, and it is the whole point rather than presentation: the product error is why
  // the run stopped and comes first, the deferred admin-plane failure is appended to it,
  // and the manifest failure is appended LAST. It is the least of the three and must
  // displace neither.
  const failurePath = script.match(
    /\$manifestFailure = Update-ReleaseRunManifestSafely[\s\S]*?throw \$failureDetail/,
  );
  assert.ok(failurePath, 'no combined failure path found in the phase loop catch');
  assert.ok(
    failurePath[0].indexOf('Add-DeferredRuntimeFailureDetail -Message $_.Exception.Message') <
      failurePath[0].indexOf("'The release run manifest could not be updated either"),
    'the manifest failure must be appended after the product and deferred detail, not before',
  );

  // A manifest failure on its own still has to reach the operator: a run whose manifest was
  // not updated has stale artifact digests, and the bare rethrow would have dropped it.
  assert.match(
    script,
    /if \(\$script:deferredRuntimeFailures\.Count -eq 0 -and -not \$manifestFailure\) \{ throw \}/,
    'the bare rethrow must be taken only when there is nothing else to report',
  );

  // And on the success path it throws normally: a phase that cannot record what it
  // produced has not finished.
  assert.match(
    script,
    /throw \$failureDetail\s*\r?\n\s*\}\s*\r?\n(?:\s*#[^\r\n]*\r?\n)*\s*Update-ReleaseRunManifest\s*\r?\n\}/,
    'the success path must still update the manifest, outside any finally',
  );
});

test('the tailscale helm upgrade is inside the deferral guard, not outside it', () => {
  // Round 1 deferred only the health assertion. If the tailscale `helm upgrade` itself
  // exits non-zero the product upgrade never starts, so the deferral bought nothing in
  // exactly the case it exists for - an admin-plane fault blocking a customer-facing one.
  const script = read(DEPLOY_SCRIPT);
  const [tailscale] = livenessCallSites();

  const guard = script.match(
    /try \{\s*\r?\n\s*Invoke-NativeCommand -Stage \$currentPhase -FilePath 'helm' -Arguments \(@\(\s*\r?\n\s*'upgrade', '--install', 'tailscale-operator',[\s\S]*?\} catch \{[\s\S]*?\$script:deferredRuntimeFailures \+= \$tailscaleFailure\s*\r?\n\s*\}/,
  );
  assert.ok(
    guard,
    'the tailscale upgrade and its liveness assertion must share one deferral guard',
  );
  assert.ok(
    guard.index < tailscale.index && tailscale.index < guard.index + guard[0].length,
    'the tailscale liveness assertion must sit inside that same guard',
  );

  // The guard must not swallow: a caught admin-plane failure still has to reach the list
  // the drain reads.
  assert.match(guard[0], /Write-Warning \$tailscaleFailure/);

  // ...and it must not extend over the product upgrade, or a product failure would be
  // downgraded to a deferred warning.
  assert.doesNotMatch(guard[0], /'upgrade', \$release/);
});

// Deployment name for a data-authority serviceId. Almost all of them are
// `<serviceId>-service`; the one that is not is named here rather than guessed.
const DEPLOYMENT_NAME_OVERRIDES = { 'runtime-config': 'runtime-config-controller' };

function mongoAuthorityServiceIds() {
  const source = read(DATABASE_AUTHORITY);
  const entries = [...source.matchAll(/serviceId: '([^']+)',\s*\n[\s\S]*?provider: '([^']+)',/g)];
  const mongo = entries.filter(([, , provider]) => provider === 'mongodb').map(([, id]) => id);
  assert.ok(mongo.length >= 10, `only ${mongo.length} mongodb authorities parsed; parser is stale`);
  return mongo;
}

test('every MongoDB authority is allowed through the Mongo NetworkPolicy', () => {
  // tenancy-service owned veyviz_tenancy and was absent from this list, so it
  // would have stayed sealed out of its own database after pass 2 opened the
  // policy for everyone else. Nothing compared the two lists, which is why the
  // gap shipped. This test is that comparison, so the next Mongo owner cannot
  // repeat it.
  const policy = read(MONGO_NETWORK_POLICY);
  const runtimeClients = policy.slice(
    policy.indexOf('{{- $runtimeClients := list'),
    policy.indexOf('{{- $allowedClients :='),
  );
  assert.ok(runtimeClients.includes('"name"'), 'runtime client list not found in the policy');

  const missing = mongoAuthorityServiceIds().filter((serviceId) => {
    const deployment = DEPLOYMENT_NAME_OVERRIDES[serviceId] ?? `${serviceId}-service`;
    return !runtimeClients.includes(`"name" "${deployment}"`);
  });

  assert.deepEqual(
    missing,
    [],
    'these services own a MongoDB database but cannot reach it once the policy closes to ' +
      `clients: ${missing.join(', ')}. Add them to $runtimeClients in ${MONGO_NETWORK_POLICY}.`,
  );
});

test('runtimeBundle.profile and runtimeBundle.sourceOverlay tell the same story', () => {
  // profile is what actually selects a bundle; sourceOverlay only documents where
  // that bundle was rendered from. Two live values files claimed profile
  // cost-cell alongside the prod overlay, which sends anyone debugging a rendered
  // resource to the wrong source tree.
  const overlayForProfile = {
    default: 'deploy/k8s/overlays/env/prod',
    'cost-cell': 'deploy/k8s/overlays/env/cost-cell',
  };

  const valuesFiles = fs
    .readdirSync('deploy/helm/veyviz-hub')
    .filter((name) => name.endsWith('.yaml'))
    .map((name) => `deploy/helm/veyviz-hub/${name}`);

  let checked = 0;
  for (const file of valuesFiles) {
    const text = read(file);
    const profile = text.match(/^ {2}profile: (\S+)$/m)?.[1];
    const overlay = text.match(/^ {2}sourceOverlay: (\S+)$/m)?.[1];
    if (!profile || !overlay) continue;
    checked += 1;
    assert.equal(
      overlay,
      overlayForProfile[profile],
      `${file}: profile ${profile} is rendered from ${overlayForProfile[profile]}, not ${overlay}`,
    );
  }
  assert.ok(checked >= 4, `only ${checked} values files declared both fields; selector is stale`);
});
