import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { runMediaMtxReadinessChecks } from './check-mediamtx-readiness.mjs';

test('marks complete MediaMTX scaffold checks as checked', async () => {
  const repoRoot = await makeFixtureRepo();

  const report = await runMediaMtxReadinessChecks({ repoRoot });

  assert.equal(report.summary.blocked, 0);
  assert.equal(statusFor(report, 'mediamtx.service.present'), 'checked');
  assert.equal(statusFor(report, 'mediamtx.path-naming.expected'), 'checked');
  assert.equal(statusFor(report, 'mediamtx.rendered-manifests.reference-mediamtx'), 'checked');
  assert.equal(statusFor(report, 'mediamtx.whep.placeholder.available'), 'checked');
  assert.equal(statusFor(report, 'mediamtx.raw-rtsp.not-public'), 'checked');
});

test('blocks generated live-video service packs that omit MediaMTX', async () => {
  const repoRoot = await makeFixtureRepo({
    servicePackDecisions: {
      spec: {
        servicePacks: [
          {
            id: 'live-video',
            state: 'deployed',
            services: ['signaling', 'mqtt-bridge', 'vernemq', 'turn', 'live-transcoder'],
          },
        ],
      },
    },
  });

  const report = await runMediaMtxReadinessChecks({ repoRoot });

  const check = findCheck(report, 'mediamtx.rendered-manifests.reference-mediamtx');
  assert.equal(check.status, 'blocked');
  assert.match(check.message, /omits mediamtx/);
});

test('blocks public raw RTSP exposure in the MediaMTX service', async () => {
  const repoRoot = await makeFixtureRepo({
    serviceType: 'LoadBalancer',
    rawRtspPublic: 'true',
  });

  const report = await runMediaMtxReadinessChecks({ repoRoot });

  const check = findCheck(report, 'mediamtx.raw-rtsp.not-public');
  assert.equal(check.status, 'blocked');
  assert.match(check.message, /public raw RTSP exposure/i);
});

async function makeFixtureRepo(overrides = {}) {
  const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'veyviz-mediamtx-readiness-'));
  const liveVideoBase = path.join(repoRoot, 'deploy', 'k8s', 'base', 'live-video');
  const mediamtxDir = path.join(liveVideoBase, 'mediamtx');
  const renderedDir = path.join(repoRoot, 'rendered', 'k8s', 'prod', 'premium-cell', 'acme');
  const whepRouteDir = path.join(
    repoRoot,
    'apps',
    'web',
    'app',
    'web-api',
    'live',
    'whep',
    '[...path]',
  );

  await fs.mkdir(mediamtxDir, { recursive: true });
  await fs.mkdir(renderedDir, { recursive: true });
  await fs.mkdir(whepRouteDir, { recursive: true });

  await writeFile(
    path.join(liveVideoBase, 'kustomization.yaml'),
    `
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - mediamtx
  - service-pack.yaml
  - private-media-ingress-placeholders.yaml
  - network-policy.yaml
`,
  );
  await writeFile(
    path.join(mediamtxDir, 'kustomization.yaml'),
    `
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - workload.yaml
`,
  );
  await writeFile(
    path.join(mediamtxDir, 'workload.yaml'),
    `
apiVersion: v1
kind: ConfigMap
metadata:
  name: mediamtx-config
  annotations:
    connectivity.veyviz.com/raw-rtsp-public: '${overrides.rawRtspPublic ?? 'false'}'
    playback.veyviz.com/path-template: tenants/{tenantId}/agents/{agentId}/{cameraId}/{variant}
    playback.veyviz.com/allowed-variants: sd,hd_hevc,hd_ai
data:
  mediamtx.yml: |-
    paths:
      all_others:
        source: publisher
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mediamtx
  annotations:
    connectivity.veyviz.com/raw-rtsp-public: '${overrides.rawRtspPublic ?? 'false'}'
spec:
  selector:
    matchLabels:
      app.kubernetes.io/name: mediamtx
  template:
    metadata:
      labels:
        app.kubernetes.io/name: mediamtx
      annotations:
        connectivity.veyviz.com/public-https-control-plane: whep-only-through-gateway-or-api-proxy
        connectivity.veyviz.com/raw-rtsp-public: '${overrides.rawRtspPublic ?? 'false'}'
    spec:
      serviceAccountName: mediamtx
      containers:
        - name: mediamtx
          ports:
            - name: rtsp
              containerPort: 8554
            - name: whep
              containerPort: 8889
            - name: control-api
              containerPort: 9997
---
apiVersion: v1
kind: Service
metadata:
  name: mediamtx
  annotations:
    connectivity.veyviz.com/public-https-control-plane: whep-only-through-gateway-or-api-proxy
    connectivity.veyviz.com/raw-rtsp-public: '${overrides.rawRtspPublic ?? 'false'}'
spec:
  type: ${overrides.serviceType ?? 'ClusterIP'}
  selector:
    app.kubernetes.io/name: mediamtx
  ports:
    - name: rtsp
      port: 8554
      targetPort: rtsp
    - name: whep
      port: 8889
      targetPort: whep
    - name: control-api
      port: 9997
      targetPort: control-api
`,
  );
  await writeFile(
    path.join(liveVideoBase, 'service-accounts.yaml'),
    `
apiVersion: v1
kind: ServiceAccount
metadata:
  name: mediamtx
`,
  );
  await writeFile(
    path.join(liveVideoBase, 'service-pack.yaml'),
    `
apiVersion: veyviz.io/v1alpha1
kind: ServicePack
metadata:
  name: live-video
spec:
  deployBindingRefs:
    serviceAccounts:
      - mediamtx
  services:
    - name: mediamtx
      ports:
        - name: rtsp
          port: 8554
        - name: whep
          port: 8889
        - name: control-api
          port: 9997
      routeSurfaces:
        privateMachineMedia:
          - connector.rtsp.publish
          - machine.rtsp.read
        publicHttps:
          - browser.whep.proxied
  guardrails:
    rawRtspPublicExposureAllowedByDefault: false
`,
  );
  await writeFile(
    path.join(liveVideoBase, 'private-media-ingress-placeholders.yaml'),
    `
apiVersion: veyviz.io/v1alpha1
kind: PrivateMediaIngressBindingProfile
metadata:
  name: live-video-private-media-ingress-placeholders
spec:
  routeIntents:
    - name: connector-rtsp-publish
      protocol: rtsp-tcp
      serviceRef: mediamtx
      servicePort: 8554
      publicByDefault: false
    - name: machine-rtsp-read
      protocol: rtsp-tcp
      serviceRef: mediamtx
      servicePort: 8554
      publicByDefault: false
  deniedPublicExposure:
    rawRtspPublish: true
`,
  );
  await writeFile(
    path.join(liveVideoBase, 'network-policy.yaml'),
    `
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: live-video-private-first-boundary
  annotations:
    connectivity.veyviz.com/raw-rtsp-public-exposure: 'false'
spec:
  podSelector: {}
`,
  );
  await writeFile(
    path.join(renderedDir, 'service-pack-decisions.json'),
    JSON.stringify(
      overrides.servicePackDecisions ?? {
        spec: {
          servicePacks: [
            {
              id: 'live-video',
              state: 'deployed',
              services: ['signaling', 'mqtt-bridge', 'vernemq', 'mediamtx', 'turn'],
            },
            {
              id: 'recordings',
              state: 'deployed',
              services: ['recordings-service', 'mediamtx'],
            },
          ],
        },
      },
      null,
      2,
    ),
  );
  await writeFile(path.join(whepRouteDir, 'route.ts'), 'export async function POST() {}\n');

  return repoRoot;
}

async function writeFile(filePath, contents) {
  await fs.writeFile(filePath, contents.trimStart(), 'utf8');
}

function statusFor(report, id) {
  return findCheck(report, id).status;
}

function findCheck(report, id) {
  const check = report.checks.find((candidate) => candidate.id === id);
  assert.ok(check, `missing check ${id}`);
  return check;
}
