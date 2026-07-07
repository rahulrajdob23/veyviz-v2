#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const overlay = path.join(repoRoot, "deploy", "k8s", "overlays", "local-cluster-smoke");
const smokeScript = path.join(repoRoot, "tools", "k8s", "run-local-cluster-bootstrap-smoke.ps1");
const localImage = "registry.k8s.io/e2e-test-images/agnhost:2.53";

const requiredDeployments = [
  { name: "web", namespace: "veyviz-local-platform-core", port: 3000 },
  { name: "api-gateway-core", namespace: "veyviz-local-platform-core", port: 3001 },
  { name: "topology-service", namespace: "veyviz-local-platform-core", port: 7001 },
  { name: "keycloak", namespace: "veyviz-local-platform-core", port: 8080 },
  { name: "runtime-config-controller", namespace: "veyviz-local-runtime-config", port: 4012 },
];

const requiredServices = ["web", "api-gateway-core", "topology-service", "keycloak"];
const requiredRuntimeConfigMaps = [
  "runtime-config-request",
  "runtime-config-status",
  "runtime-config-mqtt-acl",
  "runtime-config-processor-cameras",
  "runtime-config-live-transcoder-cameras",
];
const requiredFoundationConfigMaps = [
  "foundation-common-metadata",
  "cert-manager-foundation-bootstrap",
  "secret-delivery-foundation-bootstrap",
  "selective-istio-foundation",
  "velero-foundation-bootstrap",
];
const requiredNamespaces = [
  "veyviz-system",
  "veyviz-shared",
  "veyviz-ingress",
  "cert-manager",
  "external-secrets",
  "istio-system",
  "velero",
  "veyviz-local-platform-core",
  "veyviz-local-runtime-config",
];
const forbiddenKinds = new Set([
  "CapabilityPack",
  "ServicePack",
  "PlatformCoreConfigSecretBindingProfile",
  "ServicePackScaffoldBinding",
  "WorkloadIdentityProfile",
  "SecretManagerDeliveryProfile",
  "IstioMeshParticipationProfile",
  "IstioPolicyPlaceholder",
  "ConnectivityModeProfile",
  "ConnectivityTierProfile",
  "IngressSurfaceProfile",
  "FoundationMetadataProfile",
  "SecretProviderClass",
  "ExternalSecret",
]);

function fail(message) {
  console.error(`local cluster bootstrap smoke validation failed: ${message}`);
  process.exit(1);
}

if (!existsSync(path.join(overlay, "kustomization.yaml"))) {
  fail("missing deploy/k8s/overlays/local-cluster-smoke/kustomization.yaml");
}

validateSmokeScript();

let rendered = "";
try {
  rendered = execFileSync("kubectl", ["kustomize", overlay], {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
} catch (error) {
  const stderr = error.stderr ? String(error.stderr).trim() : "";
  fail(`kubectl kustomize failed${stderr ? `: ${stderr}` : ""}`);
}

const documents = parseRenderedDocuments(rendered);

for (const document of documents) {
  if (forbiddenKinds.has(document.kind)) {
    fail(`rendered output includes scaffold-only or cloud-only kind ${document.kind}`);
  }

  if (/^\s+iam\.gke\.io\/gcp-service-account:/m.test(document.text)) {
    fail("rendered output includes a Workload Identity GSA annotation");
  }

  if (/^\s+driver:\s+secrets-store\.csi\.k8s\.io\s*$/m.test(document.text)) {
    fail("rendered output includes Secret Manager CSI volume wiring");
  }

  if (/GOOGLE_APPLICATION_CREDENTIALS/.test(document.text)) {
    fail("rendered output includes GOOGLE_APPLICATION_CREDENTIALS");
  }
}

for (const namespace of requiredNamespaces) {
  requireDocument({ kind: "Namespace", name: namespace });
}

for (const name of requiredFoundationConfigMaps) {
  requireDocument({ kind: "ConfigMap", name });
}

for (const name of requiredRuntimeConfigMaps) {
  requireDocument({
    kind: "ConfigMap",
    name,
    namespace: "veyviz-local-runtime-config",
  });
}

for (const name of requiredServices) {
  requireDocument({
    kind: "Service",
    name,
    namespace: "veyviz-local-platform-core",
  });
}

for (const deployment of requiredDeployments) {
  const document = requireDocument({
    kind: "Deployment",
    name: deployment.name,
    namespace: deployment.namespace,
  });

  if (!/^\s+veyviz\.io\/local-smoke:\s+"?true"?\s*$/m.test(document.text)) {
    fail(`Deployment/${deployment.name} is not marked veyviz.io/local-smoke=true`);
  }

  if (!new RegExp(`^\\s+image:\\s+${escapeRegExp(localImage)}\\s*$`, "m").test(document.text)) {
    fail(`Deployment/${deployment.name} does not use pinned ${localImage}`);
  }

  if (!/- name:\s+CONFIG_PROFILE\s*\n\s+value:\s+local-smoke/m.test(document.text)) {
    fail(`Deployment/${deployment.name} does not set CONFIG_PROFILE=local-smoke`);
  }

  if (
    !new RegExp(`-\\s+netexec\\s*\\n\\s+-\\s+--http-port=${deployment.port}\\s*`, "m").test(
      document.text,
    )
  ) {
    fail(`Deployment/${deployment.name} does not run agnhost netexec on ${deployment.port}`);
  }

  if (
    !/readinessProbe:[\s\S]*?httpGet:/m.test(document.text) ||
    !/livenessProbe:[\s\S]*?httpGet:/m.test(document.text)
  ) {
    fail(`Deployment/${deployment.name} does not expose HTTP readiness and liveness probes`);
  }
}

console.log("local cluster bootstrap smoke overlay renders foundation, platform-core, and runtime-config-controller without cloud bindings");

function validateSmokeScript() {
  if (!existsSync(smokeScript)) {
    fail("missing tools/k8s/run-local-cluster-bootstrap-smoke.ps1");
  }

  const script = readFileSync(smokeScript, "utf8").replace(/\r\n/g, "\n");

  requireScriptPattern(
    script,
    /\[ValidateSet\("render",\s*"apply",\s*"rollout-check"\)\]\s*\[string\]\$Mode\s*=\s*"render"/,
    "smoke script must expose render/apply/rollout-check modes with render as default",
  );
  requireScriptPattern(script, /Checked:/, "smoke script output must include checked items");
  requireScriptPattern(script, /Skipped:/, "smoke script output must include skipped items");
  requireScriptPattern(script, /Blocked:/, "smoke script output must include blocked items");
  requireScriptPattern(
    script,
    /Next manual command:/,
    "smoke script output must include next manual command",
  );
  requireScriptPattern(
    script,
    /gke_|production|prod|veyviz-phase-3|app\.veyviz\.com/i,
    "smoke script must explicitly refuse GKE/production context markers",
  );
  requireScriptPattern(
    script,
    /kind-|k3d-|minikube|docker-desktop|rancher-desktop|microk8s/i,
    "smoke script must only allow known local context markers",
  );

  if (/AllowNonLocalContext/.test(script)) {
    fail("smoke script must not expose an override for non-local contexts");
  }
}

function requireScriptPattern(script, pattern, message) {
  if (!pattern.test(script)) {
    fail(message);
  }
}

function requireDocument({ kind, name, namespace }) {
  const document = documents.find((candidate) => {
    if (candidate.kind !== kind || candidate.name !== name) {
      return false;
    }

    if (namespace && candidate.namespace !== namespace) {
      return false;
    }

    return true;
  });

  if (!document) {
    fail(`missing ${kind}/${name}${namespace ? ` in namespace ${namespace}` : ""}`);
  }

  return document;
}

function parseRenderedDocuments(manifest) {
  return manifest
    .replace(/\r\n/g, "\n")
    .split(/\n---\n/g)
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text) => {
      return {
        text,
        kind: readTopLevelField(text, "kind"),
        name: readMetadataField(text, "name"),
        namespace: readMetadataField(text, "namespace"),
      };
    });
}

function readTopLevelField(text, field) {
  const match = new RegExp(`^${escapeRegExp(field)}:\\s*(.+?)\\s*$`, "m").exec(text);
  return match?.[1] ?? "";
}

function readMetadataField(text, field) {
  let inMetadata = false;
  const pattern = new RegExp(`^  ${escapeRegExp(field)}:\\s*(.+?)\\s*$`);

  for (const line of text.split("\n")) {
    if (line === "metadata:") {
      inMetadata = true;
      continue;
    }

    if (!inMetadata) {
      continue;
    }

    if (/^\S/.test(line)) {
      break;
    }

    const match = pattern.exec(line);
    if (match) {
      return match[1];
    }
  }

  return "";
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
