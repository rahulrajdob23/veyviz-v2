#!/usr/bin/env node
/**
 * Asserts that the workloads a Helm release just installed are actually alive.
 *
 * Why this exists, measured on veyviz-staging rather than imagined: the
 * `tailscale-operator` release sat at revision 5, status `deployed`, for 27 hours
 * while its only Deployment restarted 222 times and spent most of its life in
 * CrashLoopBackOff. The Deployment still reported `readyReplicas: 1`,
 * `availableReplicas: 1` and `Available=True`, because the upstream chart declares
 * neither a readinessProbe nor a livenessProbe - so Kubernetes marks the pod Ready
 * the instant the container process starts, and the container then runs ~40s and
 * fatals. Nothing in the deploy noticed, and nothing could have: `helm upgrade`
 * already passes `--atomic --wait --wait-for-jobs --timeout 20m`, and `--wait` is a
 * point-in-time check that was satisfied truthfully every time it ran. Sampled by
 * hand, that same pod read `1/1 Running`.
 *
 * The only thing that separates a healthy pod from that one is TIME, so this checker
 * takes two samples separated by an observation window and fails on the difference
 * as well as on either endpoint. Rule C - "restarted DURING the window" - is what
 * makes it precise rather than paranoid: a container that crashed once last week and
 * has been up since is ready in both samples and did not restart in between, so it
 * passes. A gate that goes red for that gets switched off, and a switched-off gate
 * is the real hazard.
 *
 *   node tools/deploy/assert-release-workloads-live.mjs \
 *     --namespace tailscale --release tailscale-operator [--observation-seconds 330] \
 *     [--out artifacts/workloads-live.json] [--json]
 *
 * SCOPING, stated plainly because it is a real limitation and not an oversight: this
 * checks every workload in the NAMESPACE, not only the ones the named release owns.
 * Helm release membership lives in the release secret and in
 * `app.kubernetes.io/managed-by` / `meta.helm.sh/release-name` annotations that not
 * every vendored chart sets, so filtering by it would silently skip exactly the
 * third-party workloads this exists to catch. The release name is carried into the
 * report for provenance only, and `--release` NEVER narrows what is inspected. This is
 * right where a namespace holds one release (`tailscale`) and deliberately conservative
 * where it holds several (`veyviz-staging`) - there, a sick neighbour fails the gate
 * too, which is the safe direction. The consequence is real and is why the report and
 * every failure line name the NAMESPACE rather than the release: a violation here says
 * "this namespace is not healthy", never "the named release owns this workload".
 */

import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

/**
 * The window has to be at least as long as the longest gap between crashes, or the
 * checker becomes the point-in-time check it replaces. Kubernetes caps CrashLoopBackOff
 * at 300s and any container past ~6 restarts is already at that cap, so a shorter
 * window can sit entirely inside one healthy-looking run.
 *
 * That is not a hypothetical: a 90s run of this tool against the live crash-looping
 * `tailscale-operator` returned `ok: true` and exit 0. Measured immediately after,
 * that container ran 04:44:46 -> 04:46:53 (exit 1) and did not restart until 04:52:15
 * - 2m07s up, 5m22s in backoff - and the 90s window had landed wholly inside the run
 * that started at 04:52:15.
 *
 * At 330s a container that is ALREADY in a backoff cycle cannot hide: either one sample
 * lands in the backoff phase (rules A and B) or a restart falls between the two samples
 * (rule C). 30s of margin over the 300s cap is what buys that; shortening this below 300
 * gives it up.
 *
 * RESIDUAL, stated because the paragraph above is about backoff and reads like a
 * guarantee about crashes: this bounds the BACKOFF, not the container's runtime. A
 * container on its FIRST run can be ready in both samples and fatal shortly after sample
 * B - the 27-hour operator ran ~40s per life, but a workload that dies after six minutes
 * passes this cleanly, once. It is caught on the NEXT deploy, not on the one that shipped
 * it. Any windowed check has this shape.
 *
 * Requiring the container to have been up for a full window BEFORE sample A would close
 * it and was deliberately not built: every pod in a fresh rollout started seconds ago, so
 * that rule fails every legitimate deploy, and a gate that fails every deploy gets
 * switched off. What IS closed cheaply is the narrower case where a replacement pod has
 * already restarted - see rule C.
 */
export const DEFAULT_OBSERVATION_SECONDS = 330;

/**
 * Container waiting reasons that mean "this will not start", as opposed to the
 * transient `ContainerCreating` / `PodInitializing` a healthy pod passes through.
 */
const BACKOFF_REASONS = new Set([
  'CrashLoopBackOff',
  'ImagePullBackOff',
  'ErrImagePull',
  'CreateContainerConfigError',
  'CreateContainerError',
  'InvalidImageName',
  'RunContainerError',
]);

/**
 * Rules A, B and C read only live pods. A finished Job pod has `ready: false` containers
 * forever - `mongodb-authority-proof` leaves one behind on every enforced upgrade - so
 * running rule B over it would fail every single deploy.
 *
 * THE DISTINCTION, stated precisely because getting it wrong in either direction is the
 * whole bug: `Succeeded` means every container in the pod exited 0, which is a one-shot
 * workload that DID its job and is the only reason the skip exists. `Failed` means the
 * pod stopped without doing its job - a container exited non-zero, or the pod was evicted
 * or preempted. That is not noise and it is not a leftover to shrug at: it is exactly
 * what this tool exists to catch, and it was invisible here. It gets its own rule (F)
 * rather than being folded into rule B, because a dead pod's containers are `ready:false`
 * for a different reason than a live pod's are.
 */
const EVALUATED_PHASES = new Set(['Running', 'Pending']);

/**
 * Every phase Kubernetes defines, and what happens to it here. The enumeration is written
 * out because the alternative - each rule filtering for the phases it cares about - is how
 * `Unknown` fell through every single rule and a dead pod passed the gate.
 *
 *   Running   - rules A, B, C (and D through its controller)
 *   Pending   - rules A, B, C, and rule G if it never gets a container
 *   Succeeded - SKIPPED, and this is the one defensible skip: every container exited 0,
 *               which is a one-shot workload that did its job. `mongodb-authority-proof`
 *               leaves one behind on every enforced upgrade.
 *   Failed    - rule F, unless a Job owns it and answers for it (see rule F below)
 *   Unknown   - rule H. The node stopped reporting, so the workload may be dead and nobody
 *               knows. Skipping it is not defensible; it is what this tool exists to catch.
 *
 * The totality is enforced at RUNTIME, not by this comment: a phase outside this set fires
 * rule H rather than falling through, so a phase added by a future Kubernetes cannot be
 * waved through silently by a checker that has never heard of it.
 */
const POD_PHASES = new Set(['Pending', 'Running', 'Succeeded', 'Failed', 'Unknown']);

/** Kinds that run to completion instead of holding replicas ready. */
const ONE_SHOT_KINDS = new Set(['Job', 'CronJob']);

/**
 * The Job controller marks a Job Failed once `status.failed` exceeds `spec.backoffLimit`,
 * whose API default is 6. Reading the default here rather than treating a missing field as
 * 0 is the difference between "retried once" and "out of retries".
 */
const DEFAULT_BACKOFF_LIMIT = 6;

const isEvaluable = (pod) => EVALUATED_PHASES.has(pod.phase);
const containerKey = (pod, container) => `${pod.name}/${container.name}`;

function readContainer(status, init) {
  return {
    name: String(status?.name ?? '<unnamed>'),
    image: status?.image ?? null,
    imageID: status?.imageID ?? null,
    init,
    ready: status?.ready === true,
    restartCount: Number(status?.restartCount ?? 0),
    waitingReason: status?.state?.waiting?.reason ?? null,
  };
}

/**
 * The controller that owns this pod, if any. `kubectl get pods -o json` always carries
 * `ownerReferences`, so this needs no extra query - and without it a Job's failed attempts
 * cannot be told apart from a pod nobody is responsible for, which is rule F's whole
 * judgement.
 *
 * THE UID IS CARRIED, and dropping it is what let a dead workload through. A Kubernetes
 * name is reusable: delete a Job and re-apply it and the new object answers to the same
 * `Job/name`. Matching a failed pod to "the Job called j" therefore let a FRESH Job vouch
 * for a pod the OLD one killed - the successor is healthy, the corpse is forgiven, and the
 * gate is green over a Job that genuinely exhausted its retries. `ownerReferences[].uid` is
 * the only field that separates the two objects and it costs no extra query.
 */
function readOwner(metadata) {
  const references = Array.isArray(metadata?.ownerReferences) ? metadata.ownerReferences : [];
  const owner = references.find((entry) => entry?.controller === true) ?? references[0];
  if (!owner) return null;
  return {
    kind: String(owner.kind ?? '<unknown>'),
    name: String(owner.name ?? '<unnamed>'),
    uid: owner.uid === undefined || owner.uid === null ? null : String(owner.uid),
  };
}

/**
 * One controller object, told apart from a later object that merely reuses its name. Fails
 * CLOSED on a half-populated pair: a pod owner carrying a uid and a controller carrying none
 * produce different keys and do not match, which is the safe direction - real
 * `kubectl get -o json` stamps `metadata.uid` on every object, so the only way to reach the
 * mismatched shape is with something that is not what the cluster reported.
 */
const identityKey = (kind, name, uid) => `${kind}/${name} ${uid ?? ''}`;
const controllerKey = (controller) => identityKey(controller.kind, controller.name, controller.uid);
const ownerKey = (owner) => identityKey(owner.kind, owner.name, owner.uid);

function readPod(pod) {
  const status = pod?.status ?? {};
  return {
    name: String(pod?.metadata?.name ?? '<unnamed>'),
    uid: pod?.metadata?.uid ?? null,
    deletionTimestamp: pod?.metadata?.deletionTimestamp ?? null,
    phase: String(status.phase ?? 'Unknown'),
    owner: readOwner(pod?.metadata),
    containers: [
      // Init containers carry rules A and C only. A completed init container reports
      // `ready` inconsistently across Kubernetes versions, so rule B on it would be a
      // version-dependent false red - and a pod genuinely stuck in Init leaves its
      // controller under-replicated, which rule D catches anyway.
      ...(status.initContainerStatuses ?? []).map((entry) => readContainer(entry, true)),
      ...(status.containerStatuses ?? []).map((entry) => readContainer(entry, false)),
    ],
  };
}

function inferKind(spec, status) {
  // `kubectl get deployments,statefulsets,daemonsets,jobs,cronjobs -o json` stamps `kind`
  // on every item; these shape checks are the fallback for a single-kind get that does not.
  if (status.desiredNumberScheduled !== undefined) return 'DaemonSet';
  if (spec.schedule !== undefined || spec.jobTemplate !== undefined) return 'CronJob';
  if (spec.completions !== undefined || status.succeeded !== undefined) return 'Job';
  return 'Deployment';
}

function readController(item) {
  const status = item?.status ?? {};
  const spec = item?.spec ?? {};
  const kind = String(item?.kind ?? inferKind(spec, status));
  const daemonSet = kind === 'DaemonSet';
  const oneShot = ONE_SHOT_KINDS.has(kind);
  const uid = item?.metadata?.uid;
  return {
    kind,
    name: String(item?.metadata?.name ?? '<unnamed>'),
    uid: uid === undefined || uid === null ? null : String(uid),
    generation: item?.metadata?.generation ?? null,
    observedGeneration: status.observedGeneration ?? null,
    oneShot,
    // Replica counters, and ONLY for kinds that have them. A Job's `completions` and
    // `succeeded` look like `desired`/`ready` and are not: an in-flight Job reads 0 of 1,
    // so rule D over it would fail every deploy that is still running one. One-shot kinds
    // are zeroed here and carry rule F instead.
    desired: oneShot ? 0 : Number((daemonSet ? status.desiredNumberScheduled : spec.replicas) ?? 0),
    ready: oneShot ? 0 : Number((daemonSet ? status.numberReady : status.readyReplicas) ?? 0),
    suspended: spec.suspend === true,
    // A Job counts its own pods; a CronJob lists the Jobs it currently has running.
    active: Array.isArray(status.active) ? status.active.length : Number(status.active ?? 0),
    succeeded: Number(status.succeeded ?? 0),
    // A Job's own verdict on itself, which is what rule F reads instead of judging each
    // retained pod. The condition is authoritative; the counter is the same judgement the
    // Job controller makes and is read too, because a Job sampled between its last failed
    // attempt and the condition being written has the counter and not yet the condition.
    failed: Number(status.failed ?? 0),
    backoffLimit: Number(spec.backoffLimit ?? DEFAULT_BACKOFF_LIMIT),
    failedCondition: (Array.isArray(status.conditions) ? status.conditions : []).some(
      (entry) => entry?.type === 'Failed' && String(entry?.status) === 'True',
    ),
  };
}

function itemsOf(output) {
  const parsed = typeof output === 'string' ? JSON.parse(output) : (output ?? {});
  if (Array.isArray(parsed.items)) return parsed.items;
  return parsed.kind ? [parsed] : [];
}

/** Turns raw `kubectl ... -o json` output into one comparable sample. */
export function parseSample(podsOutput, workloadsOutput) {
  return {
    pods: itemsOf(podsOutput).map(readPod),
    controllers: itemsOf(workloadsOutput).map(readController),
  };
}

/**
 * The whole judgement, over two already-parsed samples. Every violation is reported,
 * not just the first - one dead workload usually drags several others with it, and an
 * operator reading a single line re-runs the gate to find the next one.
 *
 * `subject` is the pod name for rules A, B and C, and `Kind/name` for rule D.
 */
export function evaluateSamples(first, second) {
  const violations = [];

  for (const [label, sample] of [
    ['A', first],
    ['B', second],
  ]) {
    for (const pod of sample.pods.filter(isEvaluable)) {
      for (const container of pod.containers) {
        if (BACKOFF_REASONS.has(container.waitingReason)) {
          violations.push({
            rule: 'A',
            sample: label,
            subject: pod.name,
            container: container.name,
            detail: `waiting on ${container.waitingReason}`,
          });
        }
        if (!container.init && !container.ready) {
          violations.push({
            rule: 'B',
            sample: label,
            subject: pod.name,
            container: container.name,
            detail: 'container is not ready',
          });
        }
      }
    }
  }

  const before = new Map();
  const podsInFirst = new Set(first.pods.map((pod) => pod.name));
  for (const pod of first.pods) {
    for (const container of pod.containers) {
      before.set(containerKey(pod, container), container.restartCount);
    }
  }
  for (const pod of second.pods.filter(isEvaluable)) {
    for (const container of pod.containers) {
      const previous = before.get(containerKey(pod, container));
      if (previous !== undefined && container.restartCount > previous) {
        violations.push({
          rule: 'C',
          sample: 'A->B',
          subject: pod.name,
          container: container.name,
          detail: `restarted during the observation window (${previous} -> ${container.restartCount})`,
        });
        continue;
      }
      // A pod that was NOT in sample A was created inside the window, so every restart it
      // already carries happened inside the window too. Reading it as a delta is impossible
      // - there is no counterpart to subtract - but the absolute count is evidence on its
      // own, and this is the one crash loop the "pod replacement passes" rule above would
      // otherwise wave through: the replacement pod that is already failing.
      if (previous === undefined && !podsInFirst.has(pod.name) && container.restartCount > 0) {
        violations.push({
          rule: 'C',
          sample: 'A->B',
          subject: pod.name,
          container: container.name,
          detail: `appeared during the observation window and has already restarted ${container.restartCount} time(s)`,
        });
      }
    }
  }

  // A pod that ended in failure is the thing this whole checker exists to notice, and it
  // is invisible to rules A, B and C because they read live pods only. `Succeeded` is
  // deliberately NOT here: those containers exited 0.
  //
  // A JOB'S FAILED PODS ARE HISTORY, NOT A FAULT, and reading them as faults is worse than
  // not reading them at all. Kubernetes recreates a Job's failed pod until `backoffLimit`
  // and RETAINS every attempt as ordinary Job history, so judging each retained pod
  // independently makes one transient attempt red every later deploy for as long as that
  // pod object is kept - and a gate that reddens on healthy history gets switched off,
  // which is the failure mode this whole file exists to avoid.
  //
  // So a Job's health is its CONTROLLER's outcome, decided by rule F over the Job below:
  // succeeded is history, still retrying inside `backoffLimit` is history, out of retries
  // is a fault. What is left here is every Failed pod that no Job answers for - a bare pod
  // nothing will replace, or one whose owning Job is gone from the namespace and can
  // therefore never be judged.
  for (const [label, sample] of [
    ['A', first],
    ['B', second],
  ]) {
    // Keyed by IDENTITY, not by name. A Job deleted and re-applied answers to the same
    // `Job/name`, so a name-keyed lookup let the successor answer for a pod its predecessor
    // killed - green over a Job that was out of retries.
    const jobIdentities = new Set(
      sample.controllers.filter((entry) => entry.kind === 'Job').map(controllerKey),
    );
    for (const pod of sample.pods.filter((entry) => entry.phase === 'Failed')) {
      if (pod.owner?.kind === 'Job' && jobIdentities.has(ownerKey(pod.owner))) continue;
      violations.push({
        rule: 'F',
        sample: label,
        subject: pod.name,
        container: null,
        detail: pod.owner
          ? `pod ended in phase Failed and its owner ${pod.owner.kind}/${pod.owner.name} is not in this namespace to answer for it (owners are matched by uid, so a later object reusing that name does not answer for it)`
          : 'pod ended in phase Failed with no controller to answer for it (it stopped without completing its work)',
      });
    }
  }

  // Never scheduled. A Pending pod reports no container statuses at all until a kubelet
  // accepts it, so rules A and B have nothing to read and rule D sees nothing when the pod
  // has no Deployment/StatefulSet/DaemonSet behind it. Six workloads sat exactly like this
  // on veyviz-staging because the chart demanded two topology zones and the cluster had
  // one. Requiring it in BOTH samples is what keeps a pod that is merely being scheduled
  // right now out of it - 330 seconds is not "still starting".
  const unscheduledInFirst = new Set(
    first.pods
      .filter((pod) => pod.phase === 'Pending' && pod.containers.length === 0)
      .map((pod) => pod.name),
  );
  for (const pod of second.pods) {
    if (pod.phase !== 'Pending' || pod.containers.length > 0) continue;
    if (!unscheduledInFirst.has(pod.name)) continue;
    violations.push({
      rule: 'G',
      sample: 'A->B',
      subject: pod.name,
      container: null,
      detail: 'pending with no container started for the whole observation window',
    });
  }

  // Nobody is reporting. `Unknown` is the phase a pod takes when its node stops answering,
  // so the containers may be running, may be dead, and nothing on the cluster knows which.
  // It was read by no rule at all: A/B/C take Running and Pending, F took Failed, G takes
  // Pending. A Job could report `active: 1` over a pod that had been Unknown for the whole
  // window and the gate returned ok.
  //
  // SAMPLE B ALONE DECIDES IT, and requiring both samples - which is what this did, by
  // analogy with rule G - was wrong. Rule G's subject is a pod that has not STARTED yet, so
  // seeing it once proves nothing and the second sample is what turns "starting" into
  // "stuck". `Unknown` is the opposite shape: sample B is the LAST thing observed, so a pod
  // Unknown there is a component Kubernetes could not account for at the moment the deploy
  // declared itself finished. That is precisely what this tool exists to catch, and
  // `Running -> Unknown` - a node going away mid-deploy, the worst of the two orderings -
  // was the case the both-samples rule waved through.
  //
  // The other ordering is deliberately GREEN: `Unknown -> Running` with a ready container is
  // a missed kubelet heartbeat that the cluster then recovered from, and rules A/B/C judge
  // the recovered pod on its own merits. Failing that would redden an ordinary node blip and
  // a gate that reddens on recovery gets switched off - the failure mode this file exists to
  // avoid. So the transient direction passes and the terminal direction does not.
  const unknownInFirst = new Set(
    first.pods.filter((pod) => pod.phase === 'Unknown').map((pod) => pod.name),
  );
  for (const pod of second.pods) {
    if (pod.phase !== 'Unknown') continue;
    violations.push({
      rule: 'H',
      sample: unknownInFirst.has(pod.name) ? 'A->B' : 'B',
      subject: pod.name,
      container: null,
      detail: unknownInFirst.has(pod.name)
        ? 'phase Unknown for the whole observation window (its node stopped reporting, so nothing knows whether the workload is alive)'
        : 'phase Unknown at the end of the observation window (its node stopped reporting, so nothing knows whether the workload is alive)',
    });
  }

  // And the phase this checker has never heard of. Kubernetes can add one; a rule set that
  // enumerates phases by filtering for the ones it likes passes everything else silently,
  // which is precisely how Unknown got through. Failing closed on an unrecognised phase is
  // what makes the enumeration above TOTAL rather than merely written down.
  for (const [label, sample] of [
    ['A', first],
    ['B', second],
  ]) {
    for (const pod of sample.pods.filter((entry) => !POD_PHASES.has(entry.phase))) {
      violations.push({
        rule: 'H',
        sample: label,
        subject: pod.name,
        container: null,
        detail: `unrecognised pod phase ${pod.phase}; this checker has no rule for it and will not pass it silently`,
      });
    }
  }

  // One-shot workloads. `helm --wait-for-jobs` is point-in-time in exactly the way
  // `--wait` is, and a CronJob's work never goes through it at all.
  const firstJobs = new Map(
    first.controllers
      .filter((entry) => entry.oneShot)
      .map((entry) => [controllerKey(entry), entry]),
  );
  // JUDGED FROM WHICHEVER SAMPLE OBSERVED IT, not from sample B alone. A Job's `ttlSecondsAfter
  // Finished` deletes it and its pods once it finishes, so a Job that exhausted its retries
  // early in the window exists in sample A and is gone from sample B - and reading only B
  // returned `ok: true` over it. The pod side could not catch it either: in sample A the pod
  // correctly deferred to a Job that was present, and the Job it deferred to was then never
  // judged by anything. Keyed by identity so a same-name replacement is a second entry rather
  // than an overwrite; sample B still wins where both observed the SAME object, because B is
  // the later truth.
  const observedOneShots = new Map();
  for (const [label, sample] of [
    ['A', first],
    ['B', second],
  ]) {
    for (const controller of sample.controllers.filter((entry) => entry.oneShot)) {
      observedOneShots.set(controllerKey(controller), { controller, label });
    }
  }
  for (const { controller, label } of observedOneShots.values()) {
    const subject = `${controller.kind}/${controller.name}`;
    if (controller.suspended) {
      violations.push({
        rule: 'F',
        sample: label,
        subject,
        container: null,
        detail: 'suspended, so it will never run',
      });
      continue;
    }
    // Only Jobs. A CronJob with no successful run yet is the normal state of a fresh
    // install waiting for its first schedule, and failing that would fail every new cell;
    // the Jobs it eventually creates are queried here and carry the rule instead.
    if (controller.kind !== 'Job') continue;
    // THE VERDICT the pod-level rule F defers to. A Job out of retries is dead however
    // many pod objects it left behind, and this fires whether or not the Job existed in
    // sample A - a Job that burnt through its retries INSIDE the window is a fault found
    // by this run, not history from a previous one.
    if (controller.failedCondition || controller.failed > controller.backoffLimit) {
      violations.push({
        rule: 'F',
        sample: label,
        subject,
        container: null,
        detail: `exhausted its retries (${controller.failed} failed attempt(s) against backoffLimit ${controller.backoffLimit})`,
      });
      continue;
    }
    // Everything below compares the two samples against each other, so it needs the SAME Job
    // in both. A Job only sample A ever saw has no window to have stalled across, and reading
    // it against itself would redden an ordinary mid-window deletion.
    if (label !== 'B') continue;
    const earlier = firstJobs.get(controllerKey(controller));
    if (!earlier || earlier.suspended) continue;
    // An `active` count that never becomes a live pod is not activity. `active` is what
    // suppresses the stall check below, so a Job holding a stale count over a pod that is
    // Unknown, gone, or dead silences the one rule that would have reported it.
    if (controller.active > 0 && earlier.active > 0) {
      const alive = (sample) =>
        sample.pods.some(
          (pod) =>
            pod.owner?.kind === 'Job' &&
            ownerKey(pod.owner) === controllerKey(controller) &&
            isEvaluable(pod),
        );
      if (!alive(first) && !alive(second)) {
        violations.push({
          rule: 'F',
          sample: 'A->B',
          subject,
          container: null,
          detail: `reports ${controller.active} active pod(s) but owns no running or pending pod in either sample`,
        });
        continue;
      }
    }
    if (controller.succeeded > 0 || controller.active > 0) continue;
    if (earlier.succeeded > 0 || earlier.active > 0) continue;
    violations.push({
      rule: 'F',
      sample: 'A->B',
      subject,
      container: null,
      detail: `no pod running and no completion for the whole observation window (${controller.succeeded} succeeded, ${controller.active} active)`,
    });
  }

  for (const controller of second.controllers) {
    if (controller.oneShot) continue;
    if (controller.ready < controller.desired) {
      violations.push({
        rule: 'D',
        sample: 'B',
        subject: `${controller.kind}/${controller.name}`,
        container: null,
        detail: `${controller.ready} of ${controller.desired} ready`,
      });
    }
  }

  // A release that installed nothing is not a passing release. Without this an empty
  // or misspelled namespace is the quietest possible green.
  if (!second.pods.some(isEvaluable)) {
    violations.push({
      rule: 'E',
      sample: 'B',
      subject: null,
      container: null,
      detail: `no running or pending pods found (${second.pods.length} pod(s) in the namespace)`,
    });
  }

  return { ok: violations.length === 0, violations };
}

function kubectl(args) {
  const result = spawnSync('kubectl', args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`kubectl ${args.join(' ')} failed: ${(result.stderr ?? '').trim()}`);
  }
  return result.stdout;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Two samples of one namespace, separated by the observation window. */
export async function collectSamples(
  { namespace, observationSeconds = DEFAULT_OBSERVATION_SECONDS },
  dependencies = {},
) {
  const runKubectl = dependencies.runKubectl ?? kubectl;
  const sleep = dependencies.sleep ?? wait;
  const take = () =>
    parseSample(
      runKubectl(['get', 'pods', '-n', namespace, '-o', 'json']),
      runKubectl([
        'get',
        'deployments,statefulsets,daemonsets,jobs,cronjobs',
        '-n',
        namespace,
        '-o',
        'json',
      ]),
    );

  const first = take();
  await sleep(observationSeconds * 1000);
  return [first, take()];
}

export function endpointHealthReport(
  first,
  second,
  { namespace, release, observationSeconds, startedAt, observedAt },
) {
  return {
    schemaVersion: 1,
    ...evaluateSamples(first, second),
    namespace,
    release,
    observationSeconds,
    startedAt,
    observedAt,
    nativeEndpoints: { first, second },
  };
}

export function formatReport(report) {
  // "namespace <ns>", not "release <r>". The scope really is the namespace (see the
  // header comment), so a line that read `FAIL <release>` would send an operator looking
  // for a workload that release does not own.
  const header =
    `${report.ok ? 'PASS' : 'FAIL'} namespace ${report.namespace} ` +
    `(checked while deploying release ${report.release}; scope is the whole namespace) - ` +
    `${report.violations.length} violation(s) over ${report.observationSeconds}s\n`;
  const lines = report.violations.map((violation) => {
    const where = [violation.subject, violation.container && `container ${violation.container}`]
      .filter(Boolean)
      .join(' ');
    return `  [${violation.rule}] ${where || report.namespace}: ${violation.detail} (sample ${violation.sample})\n`;
  });
  return header + lines.join('');
}

function parseArgs(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith('--')) throw new Error(`invalid argument ${key}`);
    const name = key.slice(2);
    if (name === 'json') {
      values.json = true;
      continue;
    }
    if (index + 1 >= argv.length) throw new Error(`--${name} needs a value`);
    values[name] = argv[(index += 1)];
  }
  return values;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const namespace = args.namespace;
  const release = args.release;
  if (!namespace || !release) {
    throw new Error('--namespace and --release are required');
  }
  const observationSeconds = Number(args['observation-seconds'] ?? DEFAULT_OBSERVATION_SECONDS);
  if (!Number.isFinite(observationSeconds) || observationSeconds < 0) {
    throw new Error(
      `--observation-seconds must be a non-negative number, got ${args['observation-seconds']}`,
    );
  }

  const startedAt = new Date().toISOString();
  const [first, second] = await collectSamples({ namespace, observationSeconds });
  const report = endpointHealthReport(first, second, {
    namespace,
    release,
    observationSeconds,
    startedAt,
    observedAt: new Date().toISOString(),
  });

  if (args.out) writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(args.json ? `${JSON.stringify(report, null, 2)}\n` : formatReport(report));
  if (!report.ok) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
