#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import yaml from 'js-yaml';

import { EXPECTED_IMAGES } from './validate-cloudbuild-images.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

export const EXTERNAL_IMAGES = [
  'clamav',
  'cloud-sdk',
  'cloud-sql-proxy',
  'coturn',
  'haproxy',
  'kubectl',
  'mediamtx',
  'mongodb',
  'redis-publisher-gateway',
  'tailscale-operator',
  'tailscale-proxy',
  'vernemq',
];
export const EXPECTED_EXTERNAL_SOURCES = new Map([
  [
    'clamav',
    'docker.io/clamav/clamav@sha256:d06c1d6a451d616e1dd79b42f44c8c8c291bba9cf4e75ebc4d0e43c1c6dd87bb',
  ],
  [
    'cloud-sdk',
    'gcr.io/google.com/cloudsdktool/google-cloud-cli@sha256:77c7c274a0dbfd939f9dd559dbc925cd751c1778daa551c55b038c600ff1eca0',
  ],
  [
    'cloud-sql-proxy',
    'gcr.io/cloud-sql-connectors/cloud-sql-proxy@sha256:48db501efb291f48f26f1d2cdb341e847a6264da9c29fa4187eb2e50e4ef43bd',
  ],
  [
    'coturn',
    'docker.io/coturn/coturn@sha256:0d2550a1c0d3d28660b08b8cef0b6f02fcefe4f438bb4eaf66b76eb06d8ca709',
  ],
  [
    'haproxy',
    'docker.io/library/haproxy@sha256:c7f5037a567378929d0aba734eb78b73497209c72456519420ce5e68a42d60ac',
  ],
  [
    'kubectl',
    'registry.k8s.io/kubectl@sha256:3aa73a9c4cf5a830a02ee108238011b7f8d9084b9b88432b7851e489420bacc6',
  ],
  [
    'mediamtx',
    'docker.io/bluenviron/mediamtx@sha256:54657b8fa8f4db2494ec09fa436a52c3f33e72faa66486a98466f37b208be2de',
  ],
  [
    'mongodb',
    'docker.io/library/mongo@sha256:62a4bb399b36c7eb8477d855ca59d0424957dbffb446644fbec16862fce04243',
  ],
  [
    'redis-publisher-gateway',
    'docker.io/library/redis@sha256:6ab0b6e7381779332f97b8ca76193e45b0756f38d4c0dcda72dbb3c32061ab99',
  ],
  // The two tailscale refs carry `:v<version>` as well as the digest because the
  // operator image and the vendored Helm chart under deploy/helm/tailscale-operator
  // must be the same upstream release - a chart that lags its image is missing the
  // CRDs that image requires, which crash-loops the operator. The tag is the only
  // place that version is legible (a digest carries no version), and
  // tools/deploy/tailscale-chart-image-agreement.test.mjs fails when it and the
  // chart disagree. Docker resolves such a reference by digest and ignores the tag,
  // so this stays digest-pinned; the tag is documentation the gate can read.
  //
  // What that gate does NOT prove, said here rather than left to be discovered: it
  // compares the TAG to the version inside the vendored chart archive. It cannot tell
  // whether the DIGEST beside the tag is really that release - proving that needs a live
  // registry lookup and a gate must not do network. Change one of these two lines and the
  // other, and the gate stays green.
  [
    'tailscale-operator',
    'docker.io/tailscale/k8s-operator:v1.102.2@sha256:eaef921470ada74a84ca8bbbf4a6a89452ed2581d51a0551758507aca8dc2a01',
  ],
  [
    'tailscale-proxy',
    'docker.io/tailscale/tailscale:v1.102.2@sha256:321ce041508c19079b57a28b6666c8d81ab0b08accc0a2585b3ab663d557ac24',
  ],
  [
    'vernemq',
    'docker.io/vernemq/vernemq@sha256:8dd22d25b24d2876298b65ca5649e5c8410b0efc38d588df76b5ca9e948d34af',
  ],
]);
const SHA256_DIGEST = /^sha256:[a-f0-9]{64}$/;

export function parseArgs(argv) {
  const args = {
    build: '',
    external: '',
    out: '',
    registry: '',
    errors: [],
  };

  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--build') {
      args.build = argv[index + 1] ?? '';
      index += 1;
      continue;
    }
    if (value === '--external') {
      args.external = argv[index + 1] ?? '';
      index += 1;
      continue;
    }
    if (value === '--out') {
      args.out = argv[index + 1] ?? '';
      index += 1;
      continue;
    }
    if (value === '--registry') {
      args.registry = argv[index + 1] ?? '';
      index += 1;
      continue;
    }

    args.errors.push(`unknown argument ${value}`);
  }

  if (!args.build) {
    args.errors.push('--build is required');
  }
  if (!args.external) {
    args.errors.push('--external is required');
  }
  if (!args.out) {
    args.errors.push('--out is required');
  }

  return args;
}

export function buildHelmImageValues({ build, external, registry }) {
  const issues = [];
  const images = {};
  const buildImages = normalizeBuildImages(build, registry);
  const externalImages = normalizeExternalImages(external);

  for (const key of EXPECTED_IMAGES) {
    const entry = buildImages.get(key);
    if (!entry) {
      issues.push(`missing Cloud Build digest for ${key}`);
      continue;
    }
    // Carried, never read by the chart. `helm get values -a` on the deployed release is the
    // only authority for what is live, and a digest alone cannot say which commit produced
    // it - so an incremental run has no way to prove a carried-forward image is still fresh.
    // Recording the per-image commit here makes the deployed release self-describing.
    addImageEntry(images, key, entry, issues, {
      registry,
      sourceRevision: sourceRevisionFor(build, key),
      originBuildId: originBuildIdFor(build, key),
    });
  }

  for (const key of EXTERNAL_IMAGES) {
    const entry = externalImages.get(key);
    if (!entry) {
      issues.push(`missing external mirror digest for ${key}`);
      continue;
    }
    addImageEntry(images, key, entry, issues, {
      expectedSource: EXPECTED_EXTERNAL_SOURCES.get(key),
      registry,
    });
  }

  for (const key of buildImages.keys()) {
    if (!EXPECTED_IMAGES.includes(key)) {
      issues.push(`unexpected Cloud Build image key ${key}`);
    }
  }
  for (const key of externalImages.keys()) {
    if (!EXTERNAL_IMAGES.includes(key)) {
      issues.push(`unexpected external image key ${key}`);
    }
  }

  return {
    valid: issues.length === 0,
    issues,
    values: {
      imagePolicy: {
        requireDigestImages: true,
      },
      images,
    },
  };
}

function normalizeBuildImages(build, registry) {
  const resultImages = Array.isArray(build?.results?.images) ? build.results.images : [];
  return new Map(
    resultImages
      .map((entry) => {
        const tagRef = entry.name ?? entry.tag ?? '';
        const digest = entry.digest ?? entry.digestSha256 ?? '';
        const key = imageKeyFromRef(tagRef, registry);
        if (!key) {
          return null;
        }
        return [
          key,
          {
            digest,
            repository: repositoryFromRef(tagRef),
            source: tagRef,
          },
        ];
      })
      .filter(Boolean),
  );
}

function normalizeExternalImages(external) {
  const images = external?.images && typeof external.images === 'object' ? external.images : {};
  return new Map(
    Object.entries(images).map(([key, value]) => [
      key,
      {
        digest: value.digest,
        repository: value.repository,
        source: value.source,
      },
    ]),
  );
}

/**
 * The commit an image was actually built from. Merged evidence carries it per image (a
 * reused digest keeps its ORIGINAL commit); a plain full build carries one for the whole
 * submission.
 */
function sourceRevisionFor(build, key) {
  const revision =
    build?.imageOrigins?.[key]?.sourceRevision ?? build?.substitutions?._SOURCE_REVISION ?? '';
  return /^[a-f0-9]{40,64}$/.test(String(revision)) ? String(revision) : '';
}

function originBuildIdFor(build, key) {
  return String(build?.imageOrigins?.[key]?.buildId || build?.id || '');
}

function addImageEntry(
  images,
  key,
  entry,
  issues,
  { expectedSource = '', registry = '', sourceRevision = '', originBuildId = '' } = {},
) {
  if (!entry.repository) {
    issues.push(`missing repository for ${key}`);
  }
  if (!SHA256_DIGEST.test(entry.digest ?? '')) {
    issues.push(`invalid sha256 digest for ${key}`);
  }
  if (expectedSource && entry.source !== expectedSource) {
    issues.push(`external image ${key} must mirror approved source ${expectedSource}`);
  }
  const normalizedRegistry = registry ? trimSlashes(registry) : '';
  if (normalizedRegistry && !(entry.repository ?? '').startsWith(`${normalizedRegistry}/`)) {
    issues.push(`production image ${key} must use ${normalizedRegistry}`);
  }
  if (/^(docker\.io|quay\.io|ghcr\.io|gcr\.io)\//.test(entry.repository ?? '')) {
    issues.push(`production image ${key} must use mirrored Artifact Registry repository`);
  }

  images[key] = {
    repository: entry.repository,
    digest: entry.digest,
    ...(sourceRevision ? { sourceRevision } : {}),
    ...(originBuildId ? { originBuildId } : {}),
  };
}

function imageKeyFromRef(ref, registry) {
  const repository = repositoryFromRef(ref);
  if (!repository) {
    return '';
  }
  const normalizedRegistry = registry ? trimSlashes(registry) : '';
  if (normalizedRegistry && !repository.startsWith(`${normalizedRegistry}/`)) {
    return '';
  }
  return repository.split('/').at(-1) ?? '';
}

function repositoryFromRef(ref) {
  if (!ref || typeof ref !== 'string') {
    return '';
  }
  return ref.split('@')[0].split(':')[0];
}

function trimSlashes(value) {
  return value.replace(/\/+$/, '');
}

async function readYamlOrJson(filePath) {
  const fullPath = path.resolve(repoRoot, filePath);
  return yaml.load(await fs.readFile(fullPath, 'utf8'));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.errors.length > 0) {
    console.error('FAIL Helm image values generation');
    for (const issue of args.errors) {
      console.error(`- ${issue}`);
    }
    process.exitCode = 2;
    return;
  }

  const result = buildHelmImageValues({
    build: await readYamlOrJson(args.build),
    external: await readYamlOrJson(args.external),
    registry: args.registry,
  });

  if (!result.valid) {
    console.error('FAIL Helm image values generation');
    for (const issue of result.issues) {
      console.error(`- ${issue}`);
    }
    process.exitCode = 1;
    return;
  }

  const outputPath = path.resolve(repoRoot, args.out);
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(
    outputPath,
    yaml.dump(result.values, { lineWidth: 120, noRefs: true }),
    'utf8',
  );
  console.log(`OK Helm image values written: ${path.relative(repoRoot, outputPath)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
