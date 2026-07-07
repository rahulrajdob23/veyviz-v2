#!/usr/bin/env node
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const defaultBaseDir = path.join(repoRoot, 'deploy', 'k8s', 'base', 'live-video');

try {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    printUsage();
  } else {
    const report = await buildReport(args.baseDir);

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      printHumanReport(report);
    }

    if (!report.ok) {
      process.exitCode = 1;
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}

function parseArgs(rawArgs) {
  const args = {
    baseDir: defaultBaseDir,
    help: false,
    json: false,
  };

  for (let index = 0; index < rawArgs.length; index += 1) {
    const arg = rawArgs[index];

    if (arg === '--json') {
      args.json = true;
      continue;
    }

    if (arg === '--base-dir') {
      args.baseDir = path.resolve(process.cwd(), readRequiredValue(rawArgs, index, arg));
      index += 1;
      continue;
    }

    if (arg === '--help' || arg === '-h') {
      args.help = true;
      continue;
    }

    throw new Error(`Unknown option: ${arg}`);
  }

  return args;
}

function readRequiredValue(rawArgs, index, flag) {
  const value = rawArgs[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`${flag} requires a value.`);
  }

  return value;
}

function printUsage() {
  console.log(
    [
      'Usage: node tools/k8s/media-proof/check-turn-signaling.mjs [--json] [--base-dir <dir>]',
      '',
      'Checks the live-video base scaffold for TURN and signaling proof posture.',
      'Local manifest checks are executed. Stage/GKE and external browser/network items are emitted as checklist steps.',
    ].join('\n'),
  );
}

async function buildReport(baseDir) {
  try {
    const manifestFiles = await collectYamlFiles(baseDir);
    const manifestSet = await readManifestSet(manifestFiles);
    const localChecks = createLocalChecks(manifestSet, baseDir);
    const sections = [
      {
        id: 'local-manifest-checks',
        title: 'Local manifest checks',
        checks: localChecks,
      },
      {
        id: 'stage-gke-checks',
        title: 'Stage/GKE checks',
        checks: createStageChecks(),
      },
      {
        id: 'external-browser-network-checks',
        title: 'External browser/network checks',
        checks: createExternalChecks(),
      },
      {
        id: 'turn-public-listener-assumptions',
        title: 'TURN public listener assumptions',
        checks: createTurnListenerAssumptionChecks(manifestSet),
      },
    ];
    return createReport(baseDir, sections);
  } catch (error) {
    return createBlockedReport(baseDir, error);
  }
}

function createReport(baseDir, sections) {
  const summary = summarizeChecks(sections.flatMap((section) => section.checks));
  return {
    tool: 'check-turn-signaling',
    ok: summary.blocked === 0,
    baseDir: toPosixPath(path.relative(repoRoot, baseDir)),
    summary,
    sections,
  };
}

function createBlockedReport(baseDir, error) {
  return createReport(baseDir, [
    {
      id: 'manifest-parsing',
      title: 'Manifest parsing',
      checks: [
        check({
          id: 'manifest-yaml-parsing',
          status: 'blocked',
          description: 'YAML manifests must parse before TURN/signaling proof can run.',
          evidence: [error instanceof Error ? error.message : String(error)],
        }),
      ],
    },
  ]);
}

async function collectYamlFiles(rootDir) {
  const files = [];

  async function walk(currentDir) {
    for (const entry of await fs.readdir(currentDir, { withFileTypes: true })) {
      const entryPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(entryPath);
        continue;
      }

      if (entry.isFile() && /\.(ya?ml)$/i.test(entry.name)) {
        files.push(entryPath);
      }
    }
  }

  await walk(rootDir);
  return files.sort((left, right) => left.localeCompare(right));
}

async function readManifestSet(files) {
  const yaml = loadYamlParser();
  const documents = [];
  const rawByFile = new Map();

  for (const filePath of files) {
    const raw = (await fs.readFile(filePath, 'utf8')).replace(/^\uFEFF/, '');
    rawByFile.set(toRepoPath(filePath), raw);

    let parsedDocuments;
    try {
      parsedDocuments = yaml.loadAll(raw);
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      throw new Error(`YAML manifest parsing failed for ${toRepoPath(filePath)}: ${cause}`);
    }

    for (const document of parsedDocuments) {
      if (!document || typeof document !== 'object') {
        continue;
      }

      documents.push({
        ...document,
        __file: toRepoPath(filePath),
      });
    }
  }

  return { documents, rawByFile };
}

function loadYamlParser() {
  try {
    return require('js-yaml');
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new Error(
      `YAML manifest parsing requires js-yaml. Run: pnpm install --frozen-lockfile\nCause: ${cause}`,
    );
  }
}

function createLocalChecks(manifestSet, baseDir) {
  return [
    createSignalingServicePresenceCheck(manifestSet, baseDir),
    createWebsocketPathPlaceholderCheck(manifestSet),
    createTurnConfigPlaceholderCheck(manifestSet),
    createTurnNotOnPublicHttpsIngressCheck(manifestSet),
  ];
}

function createSignalingServicePresenceCheck(manifestSet, baseDir) {
  const signalingConfig = findResource(manifestSet, 'ConfigMap', 'signaling-config');
  const signalingDeployment = findResource(manifestSet, 'Deployment', 'signaling');
  const signalingService = findResource(manifestSet, 'Service', 'signaling');
  const servicePack = findResource(manifestSet, 'ServicePack', 'live-video');
  const rootKustomization = findKustomizationForDir(manifestSet, baseDir);
  const serviceEntry = servicePack?.spec?.services?.find((service) => service.name === 'signaling');
  const servicePort = signalingService?.spec?.ports?.find((port) => port.name === 'http');
  const missing = [];

  if (!signalingConfig) missing.push('ConfigMap/signaling-config');
  if (!signalingDeployment) missing.push('Deployment/signaling');
  if (!signalingService) missing.push('Service/signaling');
  if (!serviceEntry) missing.push('ServicePack.spec.services[name=signaling]');
  if (!rootKustomization?.resources?.includes('signaling')) {
    missing.push('root kustomization resource signaling');
  }
  if (signalingService && signalingService.spec?.type !== 'ClusterIP') {
    missing.push('Service/signaling type ClusterIP');
  }
  if (!servicePort || servicePort.port !== 5000 || servicePort.targetPort !== 'http') {
    missing.push('Service/signaling http port 5000 -> http');
  }
  if (serviceEntry && !serviceEntry.connectivitySurfaces?.includes('public-https')) {
    missing.push('ServicePack signaling public-https surface');
  }
  if (serviceEntry && !serviceEntry.connectivitySurfaces?.includes('private-machine-media')) {
    missing.push('ServicePack signaling private-machine-media surface');
  }

  return check({
    id: 'signaling-service-present',
    status: missing.length === 0 ? 'checked' : 'blocked',
    description:
      'Signaling service, deployment, config, service-pack entry, and root kustomization resource exist.',
    evidence:
      missing.length === 0
        ? [
            'ConfigMap/signaling-config',
            'Deployment/signaling',
            'Service/signaling ClusterIP http:5000',
            'ServicePack live-video services[name=signaling]',
            'root kustomization includes signaling',
          ]
        : missing,
  });
}

function createWebsocketPathPlaceholderCheck(manifestSet) {
  const capabilityPack = findResource(manifestSet, 'CapabilityPack', 'live-video');
  const servicePack = findResource(manifestSet, 'ServicePack', 'live-video');
  const privateMedia = findResource(
    manifestSet,
    'PrivateMediaIngressBindingProfile',
    'live-video-private-media-ingress-placeholders',
  );
  const scaffold = findResource(manifestSet, 'ServicePackScaffoldBinding', 'live-video');
  const signalingService = servicePack?.spec?.services?.find(
    (service) => service.name === 'signaling',
  );
  const publicRouteConsumer = servicePack?.spec?.routeConsumers?.find(
    (consumer) => consumer.name === 'public-https-gateway',
  );
  const privateConnectorRoute = privateMedia?.spec?.routeIntents?.find(
    (route) => route.name === 'connector-signaling',
  );
  const missing = [];

  if (!capabilityPack?.spec?.routes?.humanBrowser?.includes('/ws/live')) {
    missing.push('CapabilityPack humanBrowser route /ws/live');
  }
  if (!publicRouteConsumer?.browserRoutes?.includes('/ws/live')) {
    missing.push('ServicePack public-https-gateway browser route /ws/live');
  }
  if (!signalingService?.routeSurfaces?.publicHttps?.includes('live.signaling.websocket')) {
    missing.push('ServicePack signaling public route live.signaling.websocket');
  }
  if (
    !signalingService?.routeSurfaces?.privateMachineMedia?.includes('connector.signaling.websocket')
  ) {
    missing.push('ServicePack signaling private route connector.signaling.websocket');
  }
  if (privateConnectorRoute?.protocol !== 'https-websocket') {
    missing.push('PrivateMediaIngress connector-signaling protocol https-websocket');
  }
  if (
    !scaffold?.spec?.connectivity?.publicHttps?.browserRouteIntents?.includes(
      'signaling-events-websocket',
    )
  ) {
    missing.push('Scaffold publicHttps browserRouteIntents signaling-events-websocket');
  }

  return check({
    id: 'websocket-path-placeholder-present',
    status: missing.length === 0 ? 'checked' : 'blocked',
    description:
      'Browser and connector websocket route placeholders are documented without creating raw public media ingress.',
    evidence:
      missing.length === 0
        ? [
            '/ws/live browser placeholder',
            'live.signaling.websocket public route surface',
            'connector.signaling.websocket private-machine-media route surface',
            'connector-signaling protocol https-websocket',
          ]
        : missing,
  });
}

function createTurnConfigPlaceholderCheck(manifestSet) {
  const turnConfig = findResource(manifestSet, 'ConfigMap', 'turn-config');
  const bindingProfile = findResource(
    manifestSet,
    'LiveVideoConfigSecretBindingProfile',
    'live-video-config-secret-bindings',
  );
  const secretProvider = findResource(
    manifestSet,
    'SecretProviderClass',
    'live-video-secret-manager-placeholder',
  );
  const turnConf = turnConfig?.data?.['turnserver.conf'] ?? '';
  const turnBinding = bindingProfile?.spec?.configRefs?.find((entry) => entry.workload === 'turn');
  const secretProviderSecrets = secretProvider?.spec?.parameters?.secrets ?? '';
  const turnRaw = [
    manifestSet.rawByFile.get('deploy/k8s/base/live-video/turn/workload.yaml') ?? '',
    manifestSet.rawByFile.get('deploy/k8s/base/live-video/turn-edge-placeholders.yaml') ?? '',
  ].join('\n');
  const missing = [];

  if (!turnConfig) missing.push('ConfigMap/turn-config');
  if (!turnConf.includes('static-auth-secret=<secret-manager-overlay-required>')) {
    missing.push('turnserver.conf static-auth-secret placeholder');
  }
  if (!turnConf.includes('realm=<turn-realm-overlay>')) {
    missing.push('turnserver.conf realm placeholder');
  }
  if (!turnConf.includes('external-ip=<turn-external-ip-overlay-only>')) {
    missing.push('turnserver.conf external-ip overlay placeholder');
  }
  if (!turnConf.includes('min-port=49160') || !turnConf.includes('max-port=49200')) {
    missing.push('turnserver.conf relay port range placeholder');
  }
  if (!turnConf.includes('cert=/run/secrets/veyviz/live-video/TURN_TLS_CERT')) {
    missing.push('turnserver.conf TLS cert file mount');
  }
  if (!turnConf.includes('pkey=/run/secrets/veyviz/live-video/TURN_TLS_KEY')) {
    missing.push('turnserver.conf TLS key file mount');
  }
  if (turnConfig?.metadata?.annotations?.['secrets.veyviz.com/no-secret-values'] !== 'true') {
    missing.push('turn-config no-secret-values annotation');
  }
  if (
    turnConfig?.metadata?.annotations?.['connectivity.veyviz.com/public-https-control-plane'] !==
    'false'
  ) {
    missing.push('turn-config public-https-control-plane=false annotation');
  }
  if (!turnBinding?.turnEdgeSeparateFromPublicHttps) {
    missing.push('config binding turnEdgeSeparateFromPublicHttps=true');
  }
  for (const secretPath of ['TURN_STATIC_AUTH_SECRET', 'TURN_TLS_CERT', 'TURN_TLS_KEY']) {
    if (!turnBinding?.secretFiles?.includes(secretPath)) {
      missing.push(`config binding secret file ${secretPath}`);
    }
    if (!secretProviderSecrets.includes(`path: "${secretPath}"`)) {
      missing.push(`SecretProviderClass placeholder path ${secretPath}`);
    }
  }
  if (containsRealPublicAddress(turnConf)) {
    missing.push('turnserver.conf must not contain real public IPs');
  }
  if (
    /\bveyviz-(?:prod|phase)-[a-z0-9-]*\b/i.test(turnRaw) ||
    /\b(?:https?|turns?|stun):\/\/[^<\s"]*\.veyviz\.com\b/i.test(turnRaw)
  ) {
    missing.push('TURN manifests must not contain live project-like IDs or product hostnames');
  }

  return check({
    id: 'turn-config-placeholders-present',
    status: missing.length === 0 ? 'checked' : 'blocked',
    description:
      'TURN config uses overlay placeholders and Secret Manager file mounts, not inline credentials or live public addresses.',
    evidence:
      missing.length === 0
        ? [
            'static-auth-secret, realm, external-ip are overlay placeholders',
            'TURN TLS values are file mounts',
            'TURN static auth and TLS files are SecretProviderClass placeholder paths',
            'no live project ID, hostname, or public IP in TURN scaffold files',
          ]
        : missing,
  });
}

function createTurnNotOnPublicHttpsIngressCheck(manifestSet) {
  const servicePack = findResource(manifestSet, 'ServicePack', 'live-video');
  const turnEdge = findResource(
    manifestSet,
    'TurnEdgeBindingProfile',
    'live-video-turn-edge-placeholders',
  );
  const turnDeployment = findResource(manifestSet, 'Deployment', 'turn');
  const turnService = findResource(manifestSet, 'Service', 'turn');
  const turnConfig = findResource(manifestSet, 'ConfigMap', 'turn-config');
  const scaffold = findResource(manifestSet, 'ServicePackScaffoldBinding', 'live-video');
  const publicRouteConsumer = servicePack?.spec?.routeConsumers?.find(
    (consumer) => consumer.name === 'public-https-gateway',
  );
  const turnServicePack = servicePack?.spec?.services?.find((service) => service.name === 'turn');
  const publicIngressKinds = ['Gateway', 'HTTPRoute', 'Ingress'];
  const publicIngressTurnRefs = manifestSet.documents.filter(
    (document) =>
      publicIngressKinds.includes(document.kind) &&
      JSON.stringify(document).toLowerCase().includes('turn'),
  );
  const missing = [];

  if (publicRouteConsumer?.turnTrafficAllowedOnHttpsGateway !== false) {
    missing.push('ServicePack public-https-gateway turnTrafficAllowedOnHttpsGateway=false');
  }
  if (
    !Array.isArray(turnServicePack?.routeSurfaces?.publicHttps) ||
    turnServicePack.routeSurfaces.publicHttps.length !== 0
  ) {
    missing.push('ServicePack turn routeSurfaces.publicHttps is empty');
  }
  if (!turnServicePack?.connectivitySurfaces?.includes('turn-edge')) {
    missing.push('ServicePack turn connectivitySurfaces includes turn-edge');
  }
  if (turnServicePack?.connectivitySurfaces?.includes('public-https')) {
    missing.push('ServicePack turn connectivitySurfaces must not include public-https');
  }
  if (turnEdge?.spec?.separateFromPublicHttpsGateway !== true) {
    missing.push('TurnEdgeBindingProfile separateFromPublicHttpsGateway=true');
  }
  if (turnEdge?.spec?.guardrails?.turnOnPublicHttpsGatewayAllowed !== false) {
    missing.push('TurnEdgeBindingProfile guardrail turnOnPublicHttpsGatewayAllowed=false');
  }
  for (const resource of [turnConfig, turnDeployment, turnService]) {
    if (
      resource?.metadata?.annotations?.['connectivity.veyviz.com/public-https-control-plane'] !==
      'false'
    ) {
      missing.push(
        `${resource?.kind ?? 'TURN resource'}/${resource?.metadata?.name ?? 'unknown'} public-https-control-plane=false`,
      );
    }
  }
  if (turnService?.spec?.type !== 'ClusterIP') {
    missing.push('Service/turn remains ClusterIP in base');
  }
  if (scaffold?.spec?.connectivity?.publicHttps?.turnTrafficAllowed !== false) {
    missing.push('Scaffold publicHttps turnTrafficAllowed=false');
  }
  if (scaffold?.spec?.connectivity?.turn?.separateFromPublicHttpsGateway !== true) {
    missing.push('Scaffold turn separateFromPublicHttpsGateway=true');
  }
  if (publicIngressTurnRefs.length > 0) {
    missing.push(
      `Gateway/HTTPRoute/Ingress resources must not reference turn: ${publicIngressTurnRefs
        .map((document) => document.__file)
        .join(', ')}`,
    );
  }

  return check({
    id: 'turn-not-on-public-https-ingress',
    status: missing.length === 0 ? 'checked' : 'blocked',
    description:
      'TURN stays on the turn-edge surface and is not routed through public HTTPS Gateway placeholders.',
    evidence:
      missing.length === 0
        ? [
            'public-https-gateway turnTrafficAllowedOnHttpsGateway=false',
            'turn routeSurfaces.publicHttps=[]',
            'turn resources public-https-control-plane=false',
            'TurnEdgeBindingProfile separateFromPublicHttpsGateway=true',
            'no Gateway/HTTPRoute/Ingress resource references turn',
          ]
        : missing,
  });
}

function createStageChecks() {
  return [
    manualCheck({
      id: 'stage-gke-signaling-presence',
      description: 'Verify stage overlay renders and applies Deployment/Service signaling.',
      evidence: [
        'kubectl -n <stage-namespace> get deploy/signaling svc/signaling',
        'kubectl -n <stage-namespace> get deploy/signaling -o jsonpath={.spec.template.metadata.annotations.connectivity\\.veyviz\\.com/public-https-control-plane}',
      ],
    }),
    manualCheck({
      id: 'stage-gke-websocket-route-placeholder',
      description: 'Verify stage public HTTPS route binds only browser signaling/websocket paths.',
      evidence: [
        'kubectl -n <stage-namespace> get httproute,gateway',
        'Expected browser paths include /api/live/signaling, /api/live/ice, and /ws/live when overlay adds Gateway API resources.',
      ],
    }),
    manualCheck({
      id: 'stage-gke-turn-edge-separate',
      description:
        'Verify TURN overlay uses separate edge listener resources, not the public HTTPS Gateway.',
      evidence: [
        'kubectl -n <stage-namespace> get svc/turn -o yaml',
        'Expected: public HTTPS Gateway has no backendRef to Service/turn; TURN listener plan lives on turn-edge overlay resources.',
      ],
    }),
    manualCheck({
      id: 'stage-gke-turn-secret-placeholders-replaced-by-secret-manager-refs',
      description:
        'Verify stage overlay replaces placeholder refs with Secret Manager resource names only.',
      evidence: [
        'kubectl -n <stage-namespace> get secretproviderclass/live-video-secret-manager-placeholder -o yaml',
        'Expected: no literal TURN credentials; only provider resource references and mounted file paths.',
      ],
    }),
  ];
}

function createExternalChecks() {
  return [
    manualCheck({
      id: 'external-browser-signaling-websocket',
      description: 'Verify browser clients use HTTPS/WSS control-plane paths for signaling.',
      evidence: [
        'Browser DevTools network check: WSS or HTTPS route under the app host for /ws/live or the overlay-selected signaling websocket path.',
        'Expected: no browser attempt to open raw RTSP or MQTT endpoints.',
      ],
    }),
    manualCheck({
      id: 'external-turn-candidate-path',
      description:
        'Verify WebRTC ICE uses TURN only through the separately planned TURN edge endpoint.',
      evidence: [
        'Browser WebRTC internals or packet capture confirms relayed candidate when peer path needs TURN.',
        'Expected: TURN endpoint is not the public HTTPS Gateway address unless an explicit separate TURN edge plan says so.',
      ],
    }),
    manualCheck({
      id: 'external-public-https-no-turn-listener',
      description: 'Verify public HTTPS host does not accept TURN traffic or relay ports.',
      evidence: [
        'Network probe from outside stage: HTTPS host serves browser/control-plane routes only.',
        'Expected: UDP/TCP TURN ports and relay range belong to TURN edge listener plan, not app HTTPS ingress.',
      ],
    }),
  ];
}

function createTurnListenerAssumptionChecks(manifestSet) {
  const turnEdge = findResource(
    manifestSet,
    'TurnEdgeBindingProfile',
    'live-video-turn-edge-placeholders',
  );
  const missing = [];
  const listenerIntents = turnEdge?.spec?.listenerIntents ?? [];

  if (turnEdge?.spec?.implementationState !== 'placeholder-only') {
    missing.push('TurnEdgeBindingProfile implementationState=placeholder-only');
  }
  if (turnEdge?.spec?.serviceRef !== 'turn') {
    missing.push('TurnEdgeBindingProfile serviceRef=turn');
  }
  if (!Array.isArray(listenerIntents) || listenerIntents.length === 0) {
    missing.push('TurnEdgeBindingProfile listenerIntents present');
  }
  if (!listenerIntents.every((listener) => listener.publicHttpsGatewayAllowed === false)) {
    missing.push('all TURN listenerIntents publicHttpsGatewayAllowed=false');
  }
  if (
    !listenerIntents.some(
      (listener) =>
        listener.name === 'turn-udp' && listener.protocol === 'UDP' && listener.port === 3478,
    )
  ) {
    missing.push('listenerIntents include turn-udp UDP/3478');
  }
  if (
    !listenerIntents.some(
      (listener) =>
        listener.name === 'turn-tcp' && listener.protocol === 'TCP' && listener.port === 3478,
    )
  ) {
    missing.push('listenerIntents include turn-tcp TCP/3478');
  }
  if (
    !listenerIntents.some(
      (listener) =>
        listener.name === 'turns-tcp' && listener.protocol === 'TCP' && listener.port === 5349,
    )
  ) {
    missing.push('listenerIntents include turns-tcp TCP/5349');
  }
  if (turnEdge?.spec?.relayPortRange?.overlayMustPlanFirewall !== true) {
    missing.push('relayPortRange overlayMustPlanFirewall=true');
  }
  if (turnEdge?.spec?.relayPortRange?.baseServiceExposesRange !== false) {
    missing.push('relayPortRange baseServiceExposesRange=false');
  }
  if (turnEdge?.spec?.addressDecision?.staticExternalIpDeferredToOverlay !== true) {
    missing.push('addressDecision staticExternalIpDeferredToOverlay=true');
  }
  if (turnEdge?.spec?.addressDecision?.notCoveredByHttpsStaticIpPolicy !== true) {
    missing.push('addressDecision notCoveredByHttpsStaticIpPolicy=true');
  }
  if (turnEdge?.spec?.credentialSource?.realSecretValuesInGitAllowed !== false) {
    missing.push('credentialSource realSecretValuesInGitAllowed=false');
  }

  const localStatus = missing.length === 0 ? 'checked' : 'blocked';
  return [
    check({
      id: 'turn-public-listener-assumptions-documented',
      status: localStatus,
      description:
        'TURN public listener assumptions are documented in a separate TurnEdgeBindingProfile, apart from public HTTPS ingress.',
      evidence:
        missing.length === 0
          ? [
              'listener intents: UDP/3478, TCP/3478, TCP/5349',
              'relay port firewall plan deferred to overlay',
              'static external IP deferred to overlay',
              'HTTPS static IP policy does not cover TURN',
              'credential source is Secret Manager placeholder only',
            ]
          : missing,
    }),
    manualCheck({
      id: 'turn-edge-overlay-address-plan',
      description:
        'Overlay must document the actual TURN edge address, listener type, firewall, and relay range.',
      evidence: [
        'Required later: separate TURN edge static address or load-balancer decision.',
        'Required later: UDP/TCP 3478, TCP/TLS 5349, and relay range firewall policy.',
        'Not allowed here: real public IPs, live hostnames, or TURN credentials in base manifests.',
      ],
    }),
  ];
}

function check({ id, status, description, evidence }) {
  return {
    id,
    status,
    description,
    evidence,
  };
}

function manualCheck({ id, description, evidence }) {
  return check({
    id,
    status: 'skipped',
    description,
    evidence,
  });
}

function summarizeChecks(checks) {
  return {
    checked: checks.filter((checkEntry) => checkEntry.status === 'checked').length,
    skipped: checks.filter((checkEntry) => checkEntry.status === 'skipped').length,
    blocked: checks.filter((checkEntry) => checkEntry.status === 'blocked').length,
    total: checks.length,
  };
}

function findResource(manifestSet, kind, name) {
  return manifestSet.documents.find(
    (document) => document.kind === kind && document.metadata?.name === name,
  );
}

function findKustomizationForDir(manifestSet, dirPath) {
  const repoPath = toRepoPath(path.join(dirPath, 'kustomization.yaml'));
  return manifestSet.documents.find(
    (document) => document.kind === 'Kustomization' && document.__file === repoPath,
  );
}

function containsRealPublicAddress(value) {
  const addressRegex = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g;
  const allowedPrivateOrDocumentation = [
    /^10\./,
    /^172\.(?:1[6-9]|2\d|3[0-1])\./,
    /^192\.168\./,
    /^127\./,
    /^0\.0\.0\.0$/,
  ];

  for (const match of value.matchAll(addressRegex)) {
    if (!allowedPrivateOrDocumentation.some((pattern) => pattern.test(match[0]))) {
      return true;
    }
  }

  return false;
}

function printHumanReport(report) {
  console.log(`TURN/signaling media proof: ${report.ok ? 'PASS' : 'FAIL'}`);
  console.log(`Base: ${report.baseDir}`);

  for (const section of report.sections) {
    console.log('');
    console.log(section.title);
    for (const checkEntry of section.checks) {
      console.log(`${checkEntry.status.toUpperCase()} ${checkEntry.id}`);
      console.log(`  ${checkEntry.description}`);
      for (const evidence of checkEntry.evidence) {
        console.log(`  - ${evidence}`);
      }
    }
  }

  console.log('');
  console.log(
    [
      `Summary: checked=${report.summary.checked}`,
      `skipped=${report.summary.skipped}`,
      `blocked=${report.summary.blocked}`,
      `total=${report.summary.total}`,
    ].join(' '),
  );
}

function toRepoPath(filePath) {
  return toPosixPath(path.relative(repoRoot, filePath));
}

function toPosixPath(value) {
  return value.split(path.sep).join('/');
}
