#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const overlay = path.join(
  repoRoot,
  "deploy",
  "k8s",
  "overlays",
  "platform-core",
  "local-smoke",
);

function fail(message) {
  console.error(`platform-core local smoke validation failed: ${message}`);
  process.exit(1);
}

function requireMatch(rendered, pattern, message) {
  if (!pattern.test(rendered)) {
    fail(message);
  }
}

function forbidMatch(rendered, pattern, message) {
  if (pattern.test(rendered)) {
    fail(message);
  }
}

if (!existsSync(path.join(overlay, "kustomization.yaml"))) {
  fail("missing deploy/k8s/overlays/platform-core/local-smoke/kustomization.yaml");
}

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

forbidMatch(
  rendered,
  /secrets-store\.csi\.k8s\.io|SecretProviderClass|ExternalSecret|iam\.gke\.io\/gcp-service-account|<project-id>|projects\/<project-id>|GOOGLE_APPLICATION_CREDENTIALS/,
  "rendered local smoke output still requires cloud secret delivery, WIF, or project placeholders",
);

forbidMatch(
  rendered,
  /kind: (CapabilityPack|ServicePack|PlatformCoreConfigSecretBindingProfile|ServicePackScaffoldBinding|WorkloadIdentityProfile|SecretManagerDeliveryProfile|IstioMeshParticipationProfile|IstioPolicyPlaceholder|ConnectivityModeProfile|ConnectivityTierProfile|IngressSurfaceProfile|FoundationMetadataProfile)/,
  "rendered local smoke output includes scaffold-only custom resources",
);

for (const workload of ["web", "api-gateway-core", "topology-service", "keycloak"]) {
  requireMatch(
    rendered,
    new RegExp(`kind: Deployment\\nmetadata:\\n(?:  [^\\n]+\\n)*  name: ${workload}\\n`),
    `missing Deployment/${workload}`,
  );
  requireMatch(
    rendered,
    new RegExp(`kind: Service\\nmetadata:\\n(?:  [^\\n]+\\n)*  name: ${workload}\\n`),
    `missing Service/${workload}`,
  );
}

requireMatch(rendered, /name: veyviz-local-platform-core/, "missing local namespace");
requireMatch(rendered, /value: local-smoke/, "workloads are not marked with CONFIG_PROFILE=local-smoke");
requireMatch(rendered, /registry\.k8s\.io\/e2e-test-images\/agnhost:2\.53/, "local smoke image is not pinned");
requireMatch(rendered, /readinessProbe:[\s\S]*httpGet:/, "readiness probes do not use HTTP smoke endpoints");

console.log("platform-core local smoke overlay renders cloud-free Kubernetes resources");
