// The failure this suite exists for was measured, not imagined: Helm release
// `tailscale-operator` reported status `deployed` on veyviz-staging for 27 hours
// while its only Deployment restarted 222 times. The Deployment reported
// `readyReplicas: 1`, `availableReplicas: 1` and `Available=True` throughout,
// because the upstream chart declares no probes - so the pod is Ready the instant
// the process starts, runs ~40s, and fatals. Every point-in-time check, `helm
// --wait` included, was satisfied truthfully.
//
// The fixtures below are that pod and that Deployment. The second one is the nastier
// half of the same fault: both samples catch the container mid-run, `1/1 Running`,
// and only the restart counter moves. If rule C ever stops firing on it, the checker
// is back to being a point-in-time check with extra steps.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_OBSERVATION_SECONDS,
  collectSamples,
  evaluateSamples,
  parseSample,
  endpointHealthReport,
} from './assert-release-workloads-live.mjs';

test('native endpoint health receipt retains UID, image digest, restart and controller generation across the full window', () => {
  const pods = {
    items: [
      {
        metadata: { name: 'operator', uid: 'pod-native' },
        status: {
          phase: 'Running',
          containerStatuses: [
            {
              name: 'operator',
              ready: true,
              restartCount: 3,
              image: 'held@sha256:123',
              imageID: 'containerd://held@sha256:123',
            },
          ],
        },
      },
    ],
  };
  const workloads = {
    items: [
      {
        kind: 'Deployment',
        metadata: { name: 'operator', uid: 'deployment-native', generation: 7 },
        spec: { replicas: 1 },
        status: { readyReplicas: 1, observedGeneration: 7 },
      },
    ],
  };
  const first = parseSample(pods, workloads),
    second = parseSample(pods, workloads);
  const report = endpointHealthReport(first, second, {
    namespace: 'tailscale',
    release: 'tailscale-operator',
    observationSeconds: DEFAULT_OBSERVATION_SECONDS,
    startedAt: '2026-10-09T23:00:00Z',
    observedAt: '2026-10-09T23:05:30Z',
  });
  assert.equal(report.ok, true);
  assert.equal(report.nativeEndpoints.second.pods[0].uid, 'pod-native');
  assert.equal(report.nativeEndpoints.second.pods[0].containers[0].restartCount, 3);
  assert.equal(
    report.nativeEndpoints.second.pods[0].containers[0].imageID,
    'containerd://held@sha256:123',
  );
  assert.equal(report.nativeEndpoints.second.controllers[0].generation, 7);
  const restarted = structuredClone(second);
  restarted.pods[0].containers[0].restartCount++;
  assert.equal(
    endpointHealthReport(first, restarted, {
      namespace: 'tailscale',
      release: 'tailscale-operator',
      observationSeconds: 330,
    }).ok,
    false,
  );
});

function container({
  name = 'operator',
  ready = true,
  restartCount = 0,
  waiting = null,
  terminatedExitCode = null,
} = {}) {
  const state = waiting
    ? { waiting: { reason: waiting, message: `back-off restarting failed container` } }
    : terminatedExitCode !== null
      ? { terminated: { exitCode: terminatedExitCode, reason: 'Completed' } }
      : { running: { startedAt: '2026-08-13T04:19:11Z' } };
  return {
    name,
    ready,
    restartCount,
    started: ready,
    image: 'tailscale/k8s-operator:v1.82.5',
    state,
  };
}

function pod({
  name = 'operator-6d4f8b9c7d-2xk9n',
  phase = 'Running',
  containers = [],
  init = [],
  // `Job/mongodb-authority-proof` shorthand. Real `kubectl get pods -o json` always carries
  // this, and a fixture that leaves it off is modelling a bare pod - which is a different
  // workload, judged by a different rule, so the shorthand keeps it deliberate.
  owner = null,
  // Which OBJECT that owner is. A name is reusable; the uid is not, and it is what stops a
  // re-applied Job answering for a pod its predecessor killed.
  ownerUid = '0f0a',
}) {
  const [ownerKind, ownerName] = String(owner ?? '').split('/');
  return {
    apiVersion: 'v1',
    kind: 'Pod',
    metadata: {
      name,
      namespace: 'tailscale',
      ...(owner
        ? {
            ownerReferences: [
              {
                apiVersion: 'batch/v1',
                kind: ownerKind,
                name: ownerName,
                uid: ownerUid,
                controller: true,
                blockOwnerDeletion: true,
              },
            ],
          }
        : {}),
    },
    status: {
      phase,
      conditions: [{ type: 'Ready', status: containers.every((c) => c.ready) ? 'True' : 'False' }],
      ...(init.length ? { initContainerStatuses: init } : {}),
      containerStatuses: containers,
    },
  };
}

const list = (items) => JSON.stringify({ apiVersion: 'v1', kind: 'List', items, metadata: {} });

function job({
  name = 'mongodb-authority-proof',
  succeeded = 1,
  active = 0,
  suspend,
  failed = 0,
  backoffLimit = 3,
  failedCondition = false,
  // Real `kubectl get jobs -o json` stamps `metadata.uid` on every object, and the pod
  // fixture's ownerReference already carried one. The default matches it, so an ordinary
  // fixture is an ordinary owner/owned pair; passing a DIFFERENT uid is how a same-name
  // replacement is modelled.
  uid = '0f0a',
} = {}) {
  return {
    apiVersion: 'batch/v1',
    kind: 'Job',
    metadata: { name, namespace: 'tailscale', uid },
    // `completions: 1` reads exactly like `replicas: 1` and must NOT be counted as one.
    spec: { completions: 1, backoffLimit, ...(suspend === undefined ? {} : { suspend }) },
    status: {
      succeeded,
      active,
      failed,
      ...(failedCondition
        ? { conditions: [{ type: 'Failed', status: 'True', reason: 'BackoffLimitExceeded' }] }
        : {}),
    },
  };
}

/** The pod a Job actually owns, which is the only shape `status.active` can honestly mean. */
const jobPod = ({ name = 'mongodb-authority-proof-mn4pq', jobName, ...rest }) =>
  pod({ name, owner: `Job/${jobName}`, ...rest });

function cronJob({ name = 'mongodb-logical-backup', suspend = false, active = [] } = {}) {
  return {
    apiVersion: 'batch/v1',
    kind: 'CronJob',
    metadata: { name, namespace: 'tailscale' },
    spec: { schedule: '0 2 * * *', suspend, jobTemplate: {} },
    status: { active },
  };
}

function deployment({ name = 'operator', replicas = 1, readyReplicas = 1 } = {}) {
  return {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name, namespace: 'tailscale' },
    spec: { replicas },
    status: {
      replicas,
      readyReplicas,
      availableReplicas: readyReplicas,
      // The live release carried exactly this while the pod was crash-looping.
      conditions: [
        { type: 'Available', status: 'True', reason: 'MinimumReplicasAvailable' },
        { type: 'Progressing', status: 'True', reason: 'NewReplicaSetAvailable' },
      ],
    },
  };
}

const sample = (pods, controllers = [deployment()]) => parseSample(list(pods), list(controllers));

const rulesOf = (violations) => [...new Set(violations.map((entry) => entry.rule))].sort();

test('the measured tailscale-operator failure is caught', () => {
  // Sample A catches the container mid-run; sample B catches the same container in
  // its CrashLoopBackOff pause. The Deployment says Available=True in both.
  const first = sample([pod({ containers: [container({ ready: true, restartCount: 222 })] })]);
  const second = sample([
    pod({
      containers: [container({ ready: false, restartCount: 223, waiting: 'CrashLoopBackOff' })],
    }),
  ]);

  const { ok, violations } = evaluateSamples(first, second);
  assert.equal(ok, false);
  assert.deepEqual(rulesOf(violations), ['A', 'B', 'C']);
  const crash = violations.find((entry) => entry.rule === 'A');
  assert.equal(crash.subject, 'operator-6d4f8b9c7d-2xk9n');
  assert.equal(crash.container, 'operator');
  assert.match(crash.detail, /CrashLoopBackOff/u);
  assert.match(
    violations.find((entry) => entry.rule === 'C').detail,
    /222 -> 223/u,
    'the restart delta must name both counts, or an operator cannot tell a crash loop from a rollout',
  );
});

test('a crash looper caught Running in BOTH samples still fails, on rule C alone', () => {
  // The point-in-time check passes this one. It is the same pod as the test above,
  // observed 40s either side of a restart instead of on top of one.
  const first = sample([pod({ containers: [container({ ready: true, restartCount: 222 })] })]);
  const second = sample([pod({ containers: [container({ ready: true, restartCount: 223 })] })]);

  const { ok, violations } = evaluateSamples(first, second);
  assert.equal(ok, false);
  assert.deepEqual(rulesOf(violations), ['C']);
});

test('a healthy release passes', () => {
  const pods = [
    pod({ name: 'operator-6d4f8b9c7d-2xk9n', containers: [container()] }),
    pod({
      name: 'proxy-0',
      containers: [container({ name: 'tailscale' }), container({ name: 'sidecar' })],
    }),
  ];
  const { ok, violations } = evaluateSamples(
    sample(pods, [deployment(), deployment({ name: 'proxy', replicas: 1, readyReplicas: 1 })]),
    sample(pods, [deployment(), deployment({ name: 'proxy', replicas: 1, readyReplicas: 1 })]),
  );
  assert.equal(ok, true);
  assert.deepEqual(violations, []);
});

test('a container that crashed long ago and has been up since passes', () => {
  // The false-red guard. A gate that fails this gets switched off, and a
  // switched-off gate would not have caught the 222-restart operator either.
  const stable = [pod({ containers: [container({ ready: true, restartCount: 3 })] })];
  const { ok, violations } = evaluateSamples(sample(stable), sample(stable));
  assert.equal(ok, true);
  assert.deepEqual(violations, []);
});

test('a finished Job pod beside a healthy release does not fail the gate', () => {
  // veyviz-staging leaves `mongodb-authority-proof` Completed after every enforced
  // upgrade. Its containers are `ready: false` forever, so evaluating it would fail
  // rule B on every run of every deploy.
  const pods = [
    pod({ containers: [container()] }),
    pod({
      name: 'mongodb-authority-proof-mn4pq',
      phase: 'Succeeded',
      containers: [container({ name: 'proof', ready: false, terminatedExitCode: 0 })],
    }),
  ];
  const { ok, violations } = evaluateSamples(sample(pods), sample(pods));
  assert.equal(ok, true, `unexpected violations: ${JSON.stringify(violations)}`);
});

test('a bare Failed pod beside a healthy one fails the gate', () => {
  // The hole this suite shipped with: rules A, B and C read live pods only, so a
  // one-shot workload that ended in failure was invisible next to any healthy pod and
  // the whole gate returned ok:true. Nothing will replace a pod with no controller, so
  // there is nobody else to ask and the pod itself carries the verdict.
  const pods = [
    pod({ containers: [container()] }),
    pod({
      name: 'orphaned-proof-mn4pq',
      phase: 'Failed',
      containers: [container({ name: 'proof', ready: false, terminatedExitCode: 1 })],
    }),
  ];
  const { ok, violations } = evaluateSamples(sample(pods), sample(pods));
  assert.equal(ok, false);
  assert.deepEqual(rulesOf(violations), ['F']);
  assert.equal(violations[0].subject, 'orphaned-proof-mn4pq');
  assert.match(violations[0].detail, /no controller to answer for it/u);
});

test('a Failed pod whose Job later SUCCEEDED is history, not a fault', () => {
  // THE FALSE-RED GUARD, and the most important one in this file. Kubernetes recreates a
  // Job's failed pod until `backoffLimit` and KEEPS every attempt as ordinary Job history.
  // Judging each retained pod on its own made one transient attempt red every later deploy
  // for as long as that pod object was retained - and a gate that reddens on healthy
  // history is switched off, after which it catches nothing at all.
  const pods = [
    pod({ containers: [container()] }),
    jobPod({
      name: 'mongodb-authority-proof-attempt1',
      jobName: 'mongodb-authority-proof',
      phase: 'Failed',
      containers: [container({ name: 'proof', ready: false, terminatedExitCode: 1 })],
    }),
    jobPod({
      name: 'mongodb-authority-proof-attempt2',
      jobName: 'mongodb-authority-proof',
      phase: 'Succeeded',
      containers: [container({ name: 'proof', ready: false, terminatedExitCode: 0 })],
    }),
  ];
  const controllers = [deployment(), job({ succeeded: 1, active: 0, failed: 1 })];
  const { ok, violations } = evaluateSamples(sample(pods, controllers), sample(pods, controllers));
  assert.equal(ok, true, `unexpected violations: ${JSON.stringify(violations)}`);
});

test('a Failed pod whose Job is still retrying inside backoffLimit is history too', () => {
  const pods = [
    pod({ containers: [container()] }),
    jobPod({
      name: 'mongodb-authority-proof-attempt1',
      jobName: 'mongodb-authority-proof',
      phase: 'Failed',
      containers: [container({ name: 'proof', ready: false, terminatedExitCode: 1 })],
    }),
    jobPod({
      name: 'mongodb-authority-proof-attempt2',
      jobName: 'mongodb-authority-proof',
      containers: [container({ name: 'proof' })],
    }),
  ];
  // 1 failed attempt against backoffLimit 3: the Job controller will try again.
  const controllers = [deployment(), job({ succeeded: 0, active: 1, failed: 1 })];
  const { ok, violations } = evaluateSamples(sample(pods, controllers), sample(pods, controllers));
  assert.equal(ok, true, `unexpected violations: ${JSON.stringify(violations)}`);
});

test('a Job that exhausted its backoffLimit fails, by either counter or condition', () => {
  // The real `mongodb-authority-proof` fault - it failed on a hardcoded authority count and
  // took veyviz-staging down. The verdict now comes from the CONTROLLER rather than from
  // each retained pod, so the retries are history and running out of them is the fault.
  const pods = [
    pod({ containers: [container()] }),
    jobPod({
      name: 'mongodb-authority-proof-attempt4',
      jobName: 'mongodb-authority-proof',
      phase: 'Failed',
      containers: [container({ name: 'proof', ready: false, terminatedExitCode: 1 })],
    }),
  ];

  // `failed > backoffLimit` is the Job controller's own arithmetic, read here because a Job
  // sampled between its last failed attempt and the condition being written has the counter
  // and not yet the condition.
  for (const dead of [
    job({ succeeded: 0, active: 0, failed: 4, backoffLimit: 3 }),
    job({ succeeded: 0, active: 0, failed: 4, backoffLimit: 3, failedCondition: true }),
    // A condition with a counter that has not caught up is still dead.
    job({ succeeded: 0, active: 1, failed: 2, backoffLimit: 3, failedCondition: true }),
  ]) {
    const controllers = [deployment(), dead];
    const { ok, violations } = evaluateSamples(
      sample(pods, controllers),
      sample(pods, controllers),
    );
    assert.equal(ok, false, `${JSON.stringify(dead.status)} must fail the gate`);
    assert.deepEqual(rulesOf(violations), ['F']);
    assert.equal(violations[0].subject, 'Job/mongodb-authority-proof');
    assert.match(violations[0].detail, /exhausted its retries/u);
  }

  // The boundary, and the reason `backoffLimit` is read rather than assumed: failed ===
  // backoffLimit is a Job with one retry left, which the Job controller will take - and it
  // is taking it, so the retry's pod is live.
  const retryingPods = [
    ...pods,
    jobPod({
      name: 'mongodb-authority-proof-attempt5',
      jobName: 'mongodb-authority-proof',
      containers: [container({ name: 'proof' })],
    }),
  ];
  const retrying = [deployment(), job({ succeeded: 0, active: 1, failed: 3, backoffLimit: 3 })];
  assert.deepEqual(
    evaluateSamples(sample(retryingPods, retrying), sample(retryingPods, retrying)).violations,
    [],
  );
});

test('a Failed pod whose owning Job is gone from the namespace still fails', () => {
  // Deferring to the controller only works while there IS one. A Job deleted out from
  // under its pod leaves a failure nothing will ever judge, so the pod carries it again.
  const pods = [
    pod({ containers: [container()] }),
    jobPod({
      name: 'mongodb-authority-proof-mn4pq',
      jobName: 'mongodb-authority-proof',
      phase: 'Failed',
      containers: [container({ name: 'proof', ready: false, terminatedExitCode: 1 })],
    }),
  ];
  const { ok, violations } = evaluateSamples(sample(pods), sample(pods));
  assert.equal(ok, false);
  assert.deepEqual(rulesOf(violations), ['F']);
  assert.equal(violations[0].subject, 'mongodb-authority-proof-mn4pq');
  assert.match(violations[0].detail, /Job\/mongodb-authority-proof is not in this namespace/u);
});

test('a Job that failed and was TTL-deleted inside the window still fails', () => {
  // The hole the pod-defers-to-its-Job design left behind. `ttlSecondsAfterFinished` deletes
  // a finished Job and its pods, so a Job that exhausted its retries early in the window is
  // in sample A and gone from sample B. Sample A's pod correctly deferred to a Job that WAS
  // present; the Job verdict then read sample B only, where the Job no longer exists - so
  // nothing judged it and the gate returned ok over a component that died.
  const healthy = pod({ containers: [container()] });
  const dead = jobPod({
    name: 'mongodb-authority-proof-mn4pq',
    jobName: 'mongodb-authority-proof',
    phase: 'Failed',
    containers: [container({ name: 'proof', ready: false, terminatedExitCode: 1 })],
  });
  const doomed = job({
    succeeded: 0,
    active: 0,
    failed: 1,
    backoffLimit: 0,
    failedCondition: true,
  });

  const { ok, violations } = evaluateSamples(
    sample([healthy, dead], [deployment(), doomed]),
    sample([healthy], [deployment()]),
  );
  assert.equal(ok, false, 'a Job that burnt through its retries must not vanish into a pass');
  assert.deepEqual(rulesOf(violations), ['F']);
  assert.equal(violations[0].subject, 'Job/mongodb-authority-proof');
  assert.equal(violations[0].sample, 'A', 'the verdict must name the sample that observed it');
  assert.match(violations[0].detail, /exhausted its retries/u);

  // The false-red guard for the same change: a Job that SUCCEEDED and was TTL-deleted the
  // ordinary way is history, not a fault, and `mongodb-authority-proof` does exactly this on
  // every enforced upgrade.
  assert.deepEqual(
    evaluateSamples(
      sample([healthy], [deployment(), job({ succeeded: 1 })]),
      sample([healthy], [deployment()]),
    ).violations,
    [],
  );
});

test('a re-applied Job does not answer for the pod its predecessor killed', () => {
  // A Kubernetes name is reusable: delete a Job and re-apply it and the new object answers
  // to the same `Job/mongodb-authority-proof`. Matching a failed pod to its owner BY NAME
  // therefore let the healthy successor vouch for the corpse, and the gate went green over
  // a failure nothing had judged. The uid is the only field that tells the two objects
  // apart, and `ownerReferences` carries it on every pod.
  const healthy = pod({ containers: [container()] });
  const orphan = jobPod({
    name: 'mongodb-authority-proof-mn4pq',
    jobName: 'mongodb-authority-proof',
    ownerUid: 'old-uid',
    phase: 'Failed',
    containers: [container({ name: 'proof', ready: false, terminatedExitCode: 1 })],
  });
  const successor = [deployment(), job({ succeeded: 1, uid: 'new-uid' })];

  const { ok, violations } = evaluateSamples(
    sample([healthy, orphan], successor),
    sample([healthy, orphan], successor),
  );
  assert.equal(ok, false, 'a successor Job must not answer for its predecessor’s failed pod');
  assert.deepEqual(rulesOf(violations), ['F']);
  assert.equal(violations[0].subject, 'mongodb-authority-proof-mn4pq');
  assert.match(violations[0].detail, /matched by uid/u);

  // The false-red guard: the SAME object still answers for its own retained attempts, which
  // is what stops one transient attempt reddening every later deploy.
  assert.deepEqual(
    evaluateSamples(
      sample([healthy, orphan], [deployment(), job({ succeeded: 1, uid: 'old-uid' })]),
      sample([healthy, orphan], [deployment(), job({ succeeded: 1, uid: 'old-uid' })]),
    ).violations,
    [],
  );
});

test('a Succeeded pod stays green, which is the false-red guard for rule F', () => {
  // The distinction rule F rests on: Succeeded means every container exited 0. If this
  // ever goes red, every enforced upgrade fails on its own proof job and the gate is
  // switched off within a day.
  const pods = [
    pod({ containers: [container()] }),
    pod({
      name: 'mongodb-authority-proof-mn4pq',
      phase: 'Succeeded',
      containers: [container({ name: 'proof', ready: false, terminatedExitCode: 0 })],
    }),
  ];
  const { ok, violations } = evaluateSamples(sample(pods), sample(pods));
  assert.equal(ok, true, `unexpected violations: ${JSON.stringify(violations)}`);
});

test('a pod that never gets scheduled fails on rule G, and one merely starting does not', () => {
  // Six workloads sat exactly like this on veyviz-staging: Pending, no container
  // statuses at all, no Deployment counter moving because nothing was under-replicated
  // in the shapes queried. Rules A and B have nothing to read on a pod the kubelet has
  // not accepted.
  const stuck = [
    pod({ containers: [container()] }),
    {
      ...pod({ name: 'never-scheduled-0', phase: 'Pending', containers: [] }),
      status: { phase: 'Pending' },
    },
  ];
  const { ok, violations } = evaluateSamples(sample(stuck), sample(stuck));
  assert.equal(ok, false);
  assert.deepEqual(rulesOf(violations), ['G']);
  assert.equal(violations[0].subject, 'never-scheduled-0');

  // Present in only ONE sample is a pod being scheduled, not a pod that cannot be.
  const healthy = [pod({ containers: [container()] })];
  assert.deepEqual(evaluateSamples(sample(healthy), sample(stuck)).violations, []);
  assert.deepEqual(evaluateSamples(sample(stuck), sample(healthy)).violations, []);
});

test('a Job reporting active pods it does not own fails the gate', () => {
  // `active` is what suppresses the stall check, so a stale count silences the one rule
  // that would have reported the Job. An active count that never becomes a live pod is
  // not activity.
  const pods = [pod({ containers: [container()] })];
  const phantom = [deployment(), job({ succeeded: 0, active: 1 })];
  const { ok, violations } = evaluateSamples(sample(pods, phantom), sample(pods, phantom));
  assert.equal(ok, false);
  assert.deepEqual(rulesOf(violations), ['F']);
  assert.equal(violations[0].subject, 'Job/mongodb-authority-proof');
  assert.match(violations[0].detail, /owns no running or pending pod in either sample/u);

  // A Job whose pod appears during the window has converged, not stalled - so only a count
  // that is phantom in BOTH samples is read as phantom.
  const working = [
    ...pods,
    jobPod({ jobName: 'mongodb-authority-proof', containers: [container({ name: 'proof' })] }),
  ];
  assert.deepEqual(evaluateSamples(sample(pods, phantom), sample(working, phantom)).violations, []);
});

test('a pod Unknown for the whole window fails on rule H, even under an active Job', () => {
  // The reproduction that made this necessary: a Job reports `active: 1` while its only pod
  // stays Unknown across both samples, beside a healthy neighbour so rule E cannot fire.
  // Unknown was read by NO rule - A/B/C take Running and Pending, F took Failed, G takes
  // Pending - so the gate returned ok over a workload nothing could account for.
  const pods = [
    pod({ containers: [container()] }),
    jobPod({
      name: 'mongodb-authority-proof-mn4pq',
      jobName: 'mongodb-authority-proof',
      phase: 'Unknown',
      containers: [],
    }),
  ];
  const controllers = [deployment(), job({ succeeded: 0, active: 1 })];
  const { ok, violations } = evaluateSamples(sample(pods, controllers), sample(pods, controllers));
  assert.equal(ok, false);
  assert.ok(
    violations.some(
      (entry) => entry.rule === 'H' && entry.subject === 'mongodb-authority-proof-mn4pq',
    ),
    `rule H did not fire: ${JSON.stringify(violations)}`,
  );
  assert.match(violations.find((entry) => entry.rule === 'H').detail, /node stopped reporting/u);
});

test('a pod that goes Running -> Unknown fails, and one that recovers does not', () => {
  // This is the ordering the both-samples rule waved through, and declaring it acceptable
  // was wrong: sample B is the LAST thing observed, so a pod Unknown there is a component
  // Kubernetes could not account for at the moment the deploy called itself finished. A node
  // going away mid-deploy is the worst of the two orderings, not the forgivable one.
  const controllers = [deployment(), job({ succeeded: 1, active: 0 })];
  const neighbour = pod({ containers: [container()] });
  const live = jobPod({
    name: 'mongodb-authority-proof-mn4pq',
    jobName: 'mongodb-authority-proof',
    containers: [container({ name: 'proof' })],
  });
  const lost = { ...live, status: { ...live.status, phase: 'Unknown', containerStatuses: [] } };

  const { ok, violations } = evaluateSamples(
    sample([neighbour, live], controllers),
    sample([neighbour, lost], controllers),
  );
  assert.equal(ok, false, 'a component last seen Unknown must not pass');
  assert.deepEqual(rulesOf(violations), ['H']);
  assert.equal(violations[0].subject, 'mongodb-authority-proof-mn4pq');
  assert.equal(violations[0].sample, 'B');
  assert.match(violations[0].detail, /at the end of the observation window/u);

  // THE FALSE-RED GUARD, and the other ordering is deliberately the opposite verdict: a
  // missed kubelet heartbeat the cluster then recovered from is a pod that IS accounted for
  // at the end of the window, and rules A/B/C judge the recovered pod on its own merits. A
  // gate that reddens on recovery gets switched off, which is the whole hazard this file
  // exists to avoid.
  assert.deepEqual(
    evaluateSamples(sample([neighbour, lost], controllers), sample([neighbour, live], controllers))
      .violations,
    [],
  );
});

test('every pod phase has a stated verdict, and an unrecognised one fails closed', () => {
  // The enumeration is written out here rather than imported, so it is an independent
  // statement of the Kubernetes contract and not the source restating itself. Each phase is
  // checked BEHAVIOURALLY, beside a healthy neighbour and an owning Job that is doing fine,
  // so the only thing under test is what the phase itself does.
  const neighbour = pod({ containers: [container()] });
  const controllers = [deployment(), job({ succeeded: 1, active: 0 })];
  const verdictFor = (phase) => {
    const subject = jobPod({
      name: 'phase-probe',
      jobName: 'mongodb-authority-proof',
      phase,
      containers: [container({ name: 'proof', ready: phase === 'Running' })],
    });
    const both = sample([neighbour, subject], controllers);
    return rulesOf(evaluateSamples(both, both).violations);
  };

  assert.deepEqual(
    Object.fromEntries(
      ['Pending', 'Running', 'Succeeded', 'Failed', 'Unknown'].map((phase) => [
        phase,
        verdictFor(phase),
      ]),
    ),
    {
      // Evaluated by A/B/C. A ready container in both samples with no restart is clean.
      Running: [],
      // Evaluated by A/B/C too; this one has a container, so rule G does not apply and rule
      // B catches it being unready.
      Pending: ['B'],
      // The one defensible skip: every container exited 0.
      Succeeded: [],
      // Its Job succeeded, so the retained attempt is history.
      Failed: [],
      // Nothing knows whether it is alive.
      Unknown: ['H'],
    },
  );

  // And the phase this checker has never heard of. A rule set that filters for the phases
  // it likes passes everything else silently, which is exactly how Unknown got through.
  assert.deepEqual(verdictFor('Zombie'), ['H']);
  assert.match(
    evaluateSamples(
      sample([neighbour, jobPod({ name: 'z', jobName: 'x', phase: 'Zombie' })], controllers),
      sample([neighbour, jobPod({ name: 'z', jobName: 'x', phase: 'Zombie' })], controllers),
    ).violations.find((entry) => entry.rule === 'H').detail,
    /unrecognised pod phase Zombie/u,
  );
});

test('a replacement pod that has already restarted fails on rule C', () => {
  // Rule C deliberately passes pod replacement - there is no counterpart to subtract
  // from. That waves through the replacement that is ITSELF crash-looping, so the
  // absolute count is read when there is no delta to read.
  const before = sample([pod({ containers: [container({ restartCount: 7 })] })]);
  const crashing = sample([
    pod({ name: 'operator-6d4f8b9c7d-newpod', containers: [container({ restartCount: 2 })] }),
  ]);
  const { ok, violations } = evaluateSamples(before, crashing);
  assert.equal(ok, false);
  assert.deepEqual(rulesOf(violations), ['C']);
  assert.match(violations[0].detail, /already restarted 2 time\(s\)/u);

  // A clean replacement still passes: restartCount 0 is a pod that has not crashed.
  const clean = sample([
    pod({ name: 'operator-6d4f8b9c7d-newpod', containers: [container({ restartCount: 0 })] }),
  ]);
  assert.deepEqual(evaluateSamples(before, clean).violations, []);
});

test('a Job that never ran fails on rule F, and a running or finished one does not', () => {
  const pods = [pod({ containers: [container()] })];
  const idle = [deployment(), job({ succeeded: 0, active: 0 })];
  const { ok, violations } = evaluateSamples(sample(pods, idle), sample(pods, idle));
  assert.equal(ok, false);
  assert.deepEqual(rulesOf(violations), ['F']);
  assert.equal(violations[0].subject, 'Job/mongodb-authority-proof');

  // The two false reds this rule must not produce. An `active: 1` Job owns a live pod -
  // that is the only thing the count can honestly mean, and a fixture without one is
  // modelling the phantom-active fault instead (see the test for it below).
  const working = [
    ...pods,
    jobPod({ jobName: 'mongodb-authority-proof', containers: [container({ name: 'proof' })] }),
  ];
  for (const [alive, livePods] of [
    [job({ succeeded: 0, active: 1 }), working],
    [job({ succeeded: 1, active: 0 }), pods],
  ]) {
    const controllers = [deployment(), alive];
    assert.deepEqual(
      evaluateSamples(sample(livePods, controllers), sample(livePods, controllers)).violations,
      [],
      `${JSON.stringify(alive.status)} must not fail the gate`,
    );
  }

  // A Job that started working inside the window has converged, not stalled.
  assert.deepEqual(
    evaluateSamples(
      sample(pods, [deployment(), job({ succeeded: 0, active: 0 })]),
      sample(pods, [deployment(), job({ succeeded: 1, active: 0 })]),
    ).violations,
    [],
  );
});

test('a Job is never counted as replicas, which is the false-red guard for rule D', () => {
  // `completions: 1` with `succeeded: 0` reads as "0 of 1 ready" through the Deployment
  // path. An in-flight Job is the normal state during a deploy and rule D must not see it.
  const pods = [
    pod({ containers: [container()] }),
    jobPod({ jobName: 'mongodb-authority-proof', containers: [container({ name: 'proof' })] }),
  ];
  const running = [deployment(), job({ succeeded: 0, active: 1 })];
  const { violations } = evaluateSamples(sample(pods, running), sample(pods, running));
  assert.deepEqual(violations, []);
});

test('a suspended CronJob fails, and a scheduled one that has not fired yet does not', () => {
  const pods = [pod({ containers: [container()] })];
  const off = [deployment(), cronJob({ suspend: true })];
  const { ok, violations } = evaluateSamples(sample(pods, off), sample(pods, off));
  assert.equal(ok, false);
  assert.deepEqual(rulesOf(violations), ['F']);
  assert.equal(violations[0].subject, 'CronJob/mongodb-logical-backup');
  assert.match(violations[0].detail, /suspended/u);

  // A fresh cell's backup CronJob has never run and is not a defect; the Jobs it creates
  // are what carry the rule.
  const waiting = [deployment(), cronJob()];
  assert.deepEqual(evaluateSamples(sample(pods, waiting), sample(pods, waiting)).violations, []);
});

test('the parser reads Jobs and CronJobs without inventing replica counters', () => {
  const parsed = parseSample(list([]), list([job({ succeeded: 1 }), cronJob({ active: [{}] })]));
  assert.deepEqual(
    parsed.controllers.map((entry) => [
      entry.kind,
      entry.oneShot,
      entry.desired,
      entry.ready,
      entry.active,
      entry.succeeded,
    ]),
    [
      ['Job', true, 0, 0, 0, 1],
      // A CronJob's `status.active` is a LIST of Job references, not a count.
      ['CronJob', true, 0, 0, 1, 0],
    ],
  );
});

test('an empty namespace fails with its own reason', () => {
  const empty = sample([], []);
  const { ok, violations } = evaluateSamples(empty, empty);
  assert.equal(ok, false);
  assert.deepEqual(rulesOf(violations), ['E']);
  assert.match(violations[0].detail, /no running or pending pods/u);
});

test('rule A fires alone on every named backoff reason', () => {
  for (const reason of [
    'CrashLoopBackOff',
    'ImagePullBackOff',
    'ErrImagePull',
    'CreateContainerConfigError',
    'CreateContainerError',
    'InvalidImageName',
    'RunContainerError',
  ]) {
    // ready stays true so rule B cannot cover for rule A, and the counts do not move
    // so rule C cannot either.
    const stuck = [pod({ containers: [container({ ready: true, waiting: reason })] })];
    const { ok, violations } = evaluateSamples(sample(stuck), sample(stuck));
    assert.equal(ok, false, `${reason} was not treated as a failure`);
    assert.deepEqual(rulesOf(violations), ['A'], `${reason} fired the wrong rule`);
  }

  // A transient reason on the way up is not a defect.
  const starting = [
    pod({ containers: [container({ ready: true, waiting: 'ContainerCreating' })] }),
  ];
  assert.equal(evaluateSamples(sample(starting), sample(starting)).ok, true);
});

test('rule B fires alone on a container that is not ready', () => {
  const notReady = [pod({ containers: [container({ ready: false, restartCount: 0 })] })];
  const { ok, violations } = evaluateSamples(sample(notReady), sample(notReady));
  assert.equal(ok, false);
  assert.deepEqual(rulesOf(violations), ['B']);
  assert.equal(violations.length, 2, 'a container unready in both samples is reported for both');
});

test('rule B fires when only ONE of the two samples is unready', () => {
  // The crash looper is ready in one sample and not the other; sampling only the end
  // of the window would miss half of these.
  const ready = sample([pod({ containers: [container({ ready: true })] })]);
  const unready = sample([pod({ containers: [container({ ready: false })] })]);
  assert.deepEqual(rulesOf(evaluateSamples(ready, unready).violations), ['B']);
  assert.deepEqual(rulesOf(evaluateSamples(unready, ready).violations), ['B']);
});

test('rule C fires alone on a restart inside the window and ignores one outside it', () => {
  const before = sample([pod({ containers: [container({ restartCount: 7 })] })]);
  const after = sample([pod({ containers: [container({ restartCount: 8 })] })]);
  assert.deepEqual(rulesOf(evaluateSamples(before, after).violations), ['C']);

  // A pod replaced mid-window has no counterpart in sample A: no delta to read, and
  // inventing one from a different pod's counter would be a lie.
  const replaced = sample([
    pod({ name: 'operator-6d4f8b9c7d-newpod', containers: [container({ restartCount: 0 })] }),
  ]);
  assert.deepEqual(evaluateSamples(before, replaced).violations, []);
});

test('rule D fires alone when a controller is under-replicated', () => {
  const pods = [pod({ containers: [container()] })];
  const short = evaluateSamples(
    sample(pods, [deployment({ replicas: 2, readyReplicas: 1 })]),
    sample(pods, [deployment({ replicas: 2, readyReplicas: 1 })]),
  );
  assert.equal(short.ok, false);
  assert.deepEqual(rulesOf(short.violations), ['D']);
  assert.equal(short.violations[0].subject, 'Deployment/operator');
  assert.match(short.violations[0].detail, /1 of 2 ready/u);

  // A missing readyReplicas is zero ready, not "unknown, assume fine".
  const missing = { ...deployment({ replicas: 1 }) };
  delete missing.status.readyReplicas;
  assert.deepEqual(
    rulesOf(evaluateSamples(sample(pods, [missing]), sample(pods, [missing])).violations),
    ['D'],
  );

  // Only the SECOND sample decides: a controller that filled up during the window
  // has converged, and failing it would fail every deploy that is still settling.
  const converged = evaluateSamples(
    sample(pods, [deployment({ replicas: 2, readyReplicas: 1 })]),
    sample(pods, [deployment({ replicas: 2, readyReplicas: 2 })]),
  );
  assert.deepEqual(converged.violations, []);
});

test('rule D reads a DaemonSet by its own counters', () => {
  const daemonSet = {
    apiVersion: 'apps/v1',
    kind: 'DaemonSet',
    metadata: { name: 'node-agent', namespace: 'tailscale' },
    status: { desiredNumberScheduled: 3, numberReady: 2, currentNumberScheduled: 3 },
  };
  const pods = [pod({ containers: [container()] })];
  const { violations } = evaluateSamples(sample(pods, [daemonSet]), sample(pods, [daemonSet]));
  assert.deepEqual(rulesOf(violations), ['D']);
  assert.equal(violations[0].subject, 'DaemonSet/node-agent');
  assert.match(violations[0].detail, /2 of 3 ready/u);
});

test('the parser reads a real kubectl List envelope, including init containers', () => {
  const parsed = parseSample(
    list([
      pod({
        containers: [container({ name: 'operator', restartCount: 222 })],
        init: [container({ name: 'sysctler', ready: true, terminatedExitCode: 0 })],
      }),
    ]),
    list([deployment(), { ...deployment({ name: 'proxy' }), kind: 'StatefulSet' }]),
  );

  assert.equal(parsed.pods.length, 1);
  assert.equal(parsed.pods[0].phase, 'Running');
  assert.deepEqual(
    parsed.pods[0].containers.map((entry) => [entry.name, entry.init, entry.restartCount]),
    [
      ['sysctler', true, 0],
      ['operator', false, 222],
    ],
  );
  assert.deepEqual(
    parsed.controllers.map((entry) => [entry.kind, entry.name, entry.desired, entry.ready]),
    [
      ['Deployment', 'operator', 1, 1],
      ['StatefulSet', 'proxy', 1, 1],
    ],
  );

  // An empty namespace parses to an empty sample rather than throwing, so rule E is
  // what reports it.
  assert.deepEqual(parseSample('{"kind":"List","apiVersion":"v1","items":[]}', list([])), {
    pods: [],
    controllers: [],
  });
});

test('a crash-looping INIT container fails, and a completed one does not', () => {
  const looping = [
    pod({
      containers: [container()],
      init: [container({ name: 'sysctler', ready: false, waiting: 'CrashLoopBackOff' })],
    }),
  ];
  assert.deepEqual(rulesOf(evaluateSamples(sample(looping), sample(looping)).violations), ['A']);

  // A finished init container reports `ready` inconsistently across Kubernetes
  // versions, so rule B deliberately does not read it.
  const done = [
    pod({
      containers: [container()],
      init: [container({ name: 'sysctler', ready: false, terminatedExitCode: 0 })],
    }),
  ];
  assert.equal(evaluateSamples(sample(done), sample(done)).ok, true);
});

test('collectSamples waits between samples and shells out per sample', async () => {
  const calls = [];
  const slept = [];
  const outputs = [
    list([pod({ containers: [container({ restartCount: 222 })] })]),
    list([deployment()]),
    list([pod({ containers: [container({ restartCount: 223 })] })]),
    list([deployment()]),
  ];
  const [first, second] = await collectSamples(
    { namespace: 'tailscale', observationSeconds: 90 },
    {
      runKubectl: (args) => {
        calls.push(args.join(' '));
        return outputs[calls.length - 1];
      },
      sleep: (ms) => {
        slept.push(ms);
        return Promise.resolve();
      },
    },
  );

  assert.deepEqual(slept, [90_000], 'the window must be honoured, and must be injectable');
  assert.deepEqual(calls, [
    'get pods -n tailscale -o json',
    'get deployments,statefulsets,daemonsets,jobs,cronjobs -n tailscale -o json',
    'get pods -n tailscale -o json',
    'get deployments,statefulsets,daemonsets,jobs,cronjobs -n tailscale -o json',
  ]);
  assert.deepEqual(rulesOf(evaluateSamples(first, second).violations), ['C']);
});

test('the default window outlasts the CrashLoopBackOff cap, and is the one actually used', async () => {
  // A 90s window was tried against the live crash-looping tailscale-operator and
  // returned ok:true, exit 0. Measured on the same pod seconds later: it ran
  // 04:44:46 -> 04:46:53 (exit 1) and did not restart until 04:52:15, so the window
  // sat wholly inside one 2m07s run. Kubernetes caps the backoff at 300s, so any
  // window at or below that can repeat it and this checker becomes the point-in-time
  // check it exists to replace.
  assert.ok(
    DEFAULT_OBSERVATION_SECONDS > 300,
    `a ${DEFAULT_OBSERVATION_SECONDS}s window can sit entirely inside one run of a crash looper`,
  );

  const slept = [];
  await collectSamples(
    { namespace: 'tailscale' },
    {
      runKubectl: () => '{"kind":"List","items":[]}',
      sleep: (ms) => {
        slept.push(ms);
        return Promise.resolve();
      },
    },
  );
  assert.deepEqual(slept, [DEFAULT_OBSERVATION_SECONDS * 1000]);
});
