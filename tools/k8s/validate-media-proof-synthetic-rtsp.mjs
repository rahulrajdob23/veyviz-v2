#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const overlay = path.join(repoRoot, "deploy", "k8s", "overlays", "media-proof", "synthetic-rtsp");
const internalRtspUrl = "rtsp://mediamtx:8554/media-proof/synthetic-testsrc";
const publicRouteKinds = new Set(["Ingress", "Gateway", "HTTPRoute", "TCPRoute", "TLSRoute", "UDPRoute"]);

function fail(message) {
  console.error(`media-proof synthetic RTSP validation failed: ${message}`);
  process.exit(1);
}

if (!existsSync(path.join(overlay, "kustomization.yaml"))) {
  fail("missing deploy/k8s/overlays/media-proof/synthetic-rtsp/kustomization.yaml");
}

const overlaySource = readOverlaySources(overlay);

forbidMatch(
  overlaySource,
  /rtsp:\/\/[^/\s]+@/i,
  "overlay contains RTSP credentials in a URL",
);

forbidMatch(
  overlaySource,
  /\b(veyviz-phase-3|asia-south1-[a-z]|app\.veyviz\.com|googleapis\.com|projects\/[a-z0-9-]+)\b/i,
  "overlay contains live cloud project, zone, host, or API values",
);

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
  if (publicRouteKinds.has(document.kind)) {
    fail(`rendered output exposes public route kind ${document.kind}`);
  }

  if (
    document.kind === "Service" &&
    /type:\s*(LoadBalancer|NodePort)\s*$/m.test(document.text) &&
    /(?:name:\s*rtsp|port:\s*8554)\s*$/m.test(document.text)
  ) {
    fail(`rendered Service/${document.name} exposes RTSP with ${RegExp.$1}`);
  }
}

requireDocument({ kind: "Namespace", name: "veyviz-media-proof" });
requireDocument({ kind: "ServiceAccount", name: "synthetic-rtsp-source", namespace: "veyviz-media-proof" });
requireDocument({
  kind: "NetworkPolicy",
  name: "media-proof-synthetic-rtsp-private-egress",
  namespace: "veyviz-media-proof",
});

const deployment = requireDocument({
  kind: "Deployment",
  name: "synthetic-rtsp-source",
  namespace: "veyviz-media-proof",
});
const configMap = requireDocument({
  kind: "ConfigMap",
  name: "synthetic-rtsp-source-script",
  namespace: "veyviz-media-proof",
});

requireMatch(
  deployment.text,
  /image:\s+ghcr\.io\/linuxserver\/ffmpeg:[0-9][^\s]*/m,
  "synthetic source does not use a pinned ffmpeg image",
);
forbidMatch(deployment.text, /:latest\b/, "synthetic source image uses latest");
requireMatch(
  deployment.text,
  new RegExp(`value:\\s+${escapeRegExp(internalRtspUrl)}\\s*$`, "m"),
  "synthetic source does not publish to the internal MediaMTX ClusterIP DNS path",
);
requireMatch(
  deployment.text,
  /connectivity\.veyviz\.com\/raw-rtsp-public:\s+["']?false["']?/m,
  "synthetic Deployment is not marked raw-rtsp-public=false",
);
forbidMatch(deployment.text, /secretKeyRef|valueFrom:\s*\n\s*secretKeyRef/m, "synthetic source reads Kubernetes secrets");

requireMatch(configMap.text, /\blavfi\b/, "synthetic source script does not use ffmpeg lavfi");
requireMatch(configMap.text, /\btestsrc2=/, "synthetic source script does not use a generated test pattern");
forbidMatch(configMap.text, /file:\s*\/|https?:\/\/|rtsp:\/\/[^/\s]+@/i, "synthetic script reads external media or embeds RTSP credentials");

console.log("media-proof synthetic RTSP overlay renders internal-only synthetic publisher");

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

function requireMatch(text, pattern, message) {
  if (!pattern.test(text)) {
    fail(message);
  }
}

function forbidMatch(text, pattern, message) {
  if (pattern.test(text)) {
    fail(message);
  }
}

function readOverlaySources(directory) {
  return readdirSync(directory)
    .flatMap((entry) => {
      const fullPath = path.join(directory, entry);
      if (statSync(fullPath).isDirectory()) {
        return readOverlaySources(fullPath);
      }

      return readFileSync(fullPath, "utf8");
    })
    .join("\n");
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
