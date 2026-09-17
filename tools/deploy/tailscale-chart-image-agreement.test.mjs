#!/usr/bin/env node
// The Tailscale operator crash-looped on veyviz-staging for 27 hours and shut the
// Keycloak admin door with it: the vendored Helm chart was pinned at 1.82.5, which
// ships five tailscale.com CRDs, while the mirrored operator image had drifted ahead
// and demanded three more kinds (Tailnet, ProxyGroupPolicy, PeerRelay). The pod fatals
// on `failed to wait for caches to sync ... Kind *v1alpha1.ProxyGroup`, the admin
// Ingress never gets a proxy, and `helm upgrade tailscale-operator` still reports the
// release `deployed` - a release can go green over a dead operator, so no deploy ever
// reported it.
//
// Nothing tied the chart version to the image version because a digest carries no
// version. So the approved reference in EXPECTED_EXTERNAL_SOURCES now writes the tag
// alongside the digest - `docker.io/tailscale/k8s-operator:v1.102.2@sha256:...` - which
// is the exact string Cloud Build pulls and tags. Docker resolves such a reference by
// digest and ignores the tag, so the mirror stays digest-pinned; the tag is the version
// made legible, and this suite is what reads it.
//
// WHAT IS ACTUALLY ANCHORED, corrected 2026-08-13 after a review pointed out that the
// earlier wording here claimed more than the code did. The archive's FILENAME is a label;
// anyone can write one. Two things about the archive are checkable without a network and
// both are now checked:
//
//   1. the upstream filename ends in the sha256 of the archive's own bytes, so renaming a
//      mismatched tarball onto a conforming name is refused - the hash will not agree;
//   2. the archive's internal Chart.yaml carries `version` and `appVersion`, so the
//      version is read out of the bytes Helm installs rather than out of the label.
//
// KNOWN CEILING, stated rather than smoothed over, and NARROWER than it used to be: this
// still cannot catch a DIGEST swapped while the `:v<version>` tag is left alone in both
// EXPECTED_EXTERNAL_SOURCES and cloudbuild.external-images.yaml. Nothing in this
// repository can - a digest carries no version, so proving the digest belongs to that tag
// needs a live registry lookup, which a gate must not do. What it does close is the drift
// that actually happened: a chart and an image moving independently, with nothing red
// anywhere.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import yaml from 'js-yaml';

import { EXPECTED_EXTERNAL_SOURCES } from './generate-helm-image-values.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const chartDir = path.join(root, 'deploy/helm/tailscale-operator');

// Both images ship from the same upstream release and must move together.
const TAILSCALE_IMAGES = ['tailscale-operator', 'tailscale-proxy'];

// Upstream publishes `tailscale-operator-<version>-<epoch>-<sha256>.tgz`, and that trailing
// hash is the sha256 of the archive itself - which is what makes the filename verifiable
// rather than decorative.
const VENDORED_TARBALL = /^tailscale-operator-(\d+\.\d+\.\d+)-\d+-([a-f0-9]{64})\.tgz$/u;

// A pinned reference must carry BOTH a `:v<version>` tag and an immutable digest.
// The digest half is not decoration: a tag-only reference is mutable and must stay
// refused however this gate is edited.
const PINNED_REFERENCE = /^[^:@\s]+:v(\d+\.\d+\.\d+)@sha256:[a-f0-9]{64}$/u;

function loadYaml(relativePath) {
  return yaml.load(readFileSync(path.join(root, relativePath), 'utf8'));
}

// The vendored archive is ~478 KiB decompressed. `gunzipSync` with no ceiling will expand
// whatever it is given, so a crafted archive is a denial of service on the gate itself -
// Helm's own loader is bounded for the same reason. Sixteen times the real size is room for
// an upstream chart that grows, and far short of anything that hurts.
const MAX_DECOMPRESSED_BYTES = 8 * 1024 * 1024;

// ustar typeflags. '0' and NUL are a regular file; everything else is not a file whose
// bytes Helm installs at this name.
const REGULAR_TYPEFLAGS = new Set(['0', '\0']);

// GNU long name/link ('L', 'K') and PAX records ('x', 'g') RENAME the entry that follows
// them, so a walker that reads the 100-byte name field raw sees a different name than Helm
// does. Rather than implement them - Helm charts do not need them, and a half-implemented
// rename is worse than none - the archive is refused outright.
const RENAMING_TYPEFLAGS = new Set(['L', 'K', 'x', 'g']);

/**
 * Reads one file out of a gzipped tar without a dependency. Helm chart archives are plain
 * ustar: 512-byte header (name at 0, octal size at 124, typeflag at 156, magic at 257,
 * prefix at 345), then the body padded to 512.
 *
 * IT WALKS THE WHOLE ARCHIVE rather than returning at the first name match, because Helm
 * does: `loader.LoadArchiveFiles` reads every entry and the LAST `Chart.yaml` is the
 * metadata that takes effect. Returning the first one let an archive carrying two of them
 * pass this gate on metadata Helm would never use. A chart archive with two entries at one
 * path is not a legitimate artifact, so it is refused rather than resolved - saying that
 * plainly is stronger than guessing which one wins.
 *
 * A ustar PATH IS `prefix + '/' + name`, NOT `name`. Reading only the 100-byte name field
 * reopened the duplicate bypass this walker exists to close: an archive carrying raw
 * `tailscale-operator/Chart.yaml` alongside a second entry split as
 * `prefix=tailscale-operator, name=Chart.yaml` is ONE match to a name-only reader and TWO to
 * Helm, whose Go `archive/tar` joins the fields - so the duplicate refusal never fired and
 * the metadata that shipped was the one this gate never read. `prefix` is read only when the
 * header declares POSIX ustar magic (`ustar\0` + version `00`), because old GNU headers put
 * atime/ctime at that same offset; GNU's own long names arrive as typeflag 'L', which is
 * refused below rather than half-implemented.
 */
function readFromArchive(archive, entryName) {
  const tar = gunzipSync(archive, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
  const matches = [];
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const field = (start, length) =>
      tar.toString('utf8', offset + start, offset + start + length).replace(/\0.*$/su, '');
    const name = field(0, 100);
    if (!name) break; // two zero blocks terminate the archive
    const posixUstar = tar.toString('latin1', offset + 257, offset + 265) === 'ustar\0' + '00';
    const prefix = posixUstar ? field(345, 155) : '';
    const path = prefix ? `${prefix}/${name}` : name;
    const typeflag = String.fromCharCode(tar[offset + 156]);
    const size = Number.parseInt(
      tar
        .toString('utf8', offset + 124, offset + 136)
        .replace(/\0.*$/su, '')
        .trim() || '0',
      8,
    );
    assert.ok(
      !RENAMING_TYPEFLAGS.has(typeflag),
      `archive carries an extended header (typeflag ${typeflag}) at ${path}; it renames the entry that follows and this reader would misread it. Refused rather than guessed.`,
    );
    if (path === entryName) {
      matches.push({
        typeflag,
        body: tar.toString('utf8', offset + 512, offset + 512 + size),
      });
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }

  assert.ok(
    matches.length <= 1,
    `archive carries ${matches.length} entries named ${entryName}; Helm reads every one and the LAST is what takes effect, so nothing here can honestly say which metadata ships`,
  );
  if (matches.length === 0) return null;
  assert.ok(
    REGULAR_TYPEFLAGS.has(matches[0].typeflag),
    `archive entry ${entryName} is typeflag ${matches[0].typeflag}, not a regular file; its bytes are not what Helm installs at that path`,
  );
  return matches[0].body;
}

/**
 * The anchor is the archive's CONTENT, not its name. The filename is checked too, but only
 * because upstream builds the archive's own sha256 into it - so the name is a claim the
 * bytes can be made to answer for, rather than a label taken on trust.
 */
function vendoredChartVersion() {
  const tarballs = readdirSync(path.join(chartDir, 'charts')).filter((name) =>
    name.endsWith('.tgz'),
  );
  assert.deepEqual(
    tarballs.length,
    1,
    `deploy/helm/tailscale-operator/charts must vendor exactly one upstream tarball, found: ${tarballs.join(', ') || '<none>'}`,
  );
  const match = VENDORED_TARBALL.exec(tarballs[0]);
  assert.ok(match, `vendored tarball ${tarballs[0]} does not name an upstream version`);

  const archive = readFileSync(path.join(chartDir, 'charts', tarballs[0]));
  assert.equal(
    createHash('sha256').update(archive).digest('hex'),
    match[2],
    `${tarballs[0]} does not hash to the sha256 in its own name; the archive was renamed or altered`,
  );

  const upstream = yaml.load(readFromArchive(archive, 'tailscale-operator/Chart.yaml') ?? '');
  assert.ok(upstream, `${tarballs[0]} does not contain tailscale-operator/Chart.yaml`);
  // Upstream writes `version: 1.102.2` and `appVersion: v1.102.2`. Both are read: the
  // chart version is what Helm resolves the dependency by, and appVersion is the operator
  // release the chart expects - the two drifting apart inside one archive is the same
  // class of fault as the chart and the image drifting apart outside it.
  assert.equal(
    String(upstream.version),
    match[1],
    `the archive's own Chart.yaml says version ${upstream.version} but its filename says ${match[1]}`,
  );
  assert.equal(
    String(upstream.appVersion).replace(/^v/u, ''),
    match[1],
    `the archive's own Chart.yaml says appVersion ${upstream.appVersion} but its filename says ${match[1]}`,
  );
  return match[1];
}

/**
 * A minimal ustar writer, only as much of one as these tests need. The header checksum is
 * left zero deliberately: this reader never reads it, and writing one would imply it did.
 */
function tarEntry(name, body, typeflag = '0', prefix = '') {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, 'utf8');
  header.write('000644 \0', 100, 8, 'utf8');
  header.write(`${Buffer.byteLength(body).toString(8).padStart(11, '0')} `, 124, 12, 'utf8');
  header.write(typeflag, 156, 1, 'utf8');
  header.write('ustar\0' + '00', 257, 8, 'utf8');
  // The other half of a ustar path. GNU tar splits a long path here rather than truncating
  // it, so an entry written this way is an ordinary archive to every standard reader.
  if (prefix) header.write(prefix, 345, 155, 'utf8');
  const content = Buffer.from(body, 'utf8');
  return Buffer.concat([
    header,
    content,
    Buffer.alloc((512 - (content.length % 512)) % 512),
    // two zero blocks terminate the archive
  ]);
}

const tarball = (...entries) => gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));

const CHART_ENTRY = 'tailscale-operator/Chart.yaml';

test('the archive reader refuses an archive whose metadata Helm would read differently', () => {
  // The reader used to return the FIRST entry with a matching name. Helm's loader reads
  // every entry, so a second `Chart.yaml` is what actually takes effect - a tar carrying
  // both passed this gate on a version that would never ship. Refusing is stronger than
  // resolving: two entries at one path is not a legitimate chart archive, and saying so
  // beats guessing which one wins.
  assert.throws(
    () =>
      readFromArchive(
        tarball(
          tarEntry(CHART_ENTRY, 'version: 1.102.2\nappVersion: v1.102.2\n'),
          tarEntry(CHART_ENTRY, 'version: 1.82.5\nappVersion: v1.82.5\n'),
        ),
        CHART_ENTRY,
      ),
    /carries 2 entries named tailscale-operator\/Chart\.yaml/u,
  );

  // The same bypass, dressed as a legitimate ustar path split. `prefix=tailscale-operator,
  // name=Chart.yaml` IS `tailscale-operator/Chart.yaml` to Helm and to every standard tar
  // reader; a walker that reads only the 100-byte name field counted one entry where there
  // are two and passed on metadata that would never ship.
  assert.throws(
    () =>
      readFromArchive(
        tarball(
          tarEntry(CHART_ENTRY, 'version: 1.102.2\nappVersion: v1.102.2\n'),
          tarEntry(
            'Chart.yaml',
            'version: 1.82.5\nappVersion: v1.82.5\n',
            '0',
            'tailscale-operator',
          ),
        ),
        CHART_ENTRY,
      ),
    /carries 2 entries named tailscale-operator\/Chart\.yaml/u,
  );

  // ...and the split path is read on its own, so the refusals below apply to it too rather
  // than only to entries that happen to fit in 100 bytes.
  assert.equal(
    readFromArchive(
      tarball(tarEntry('Chart.yaml', 'version: 1.102.2\n', '0', 'tailscale-operator')),
      CHART_ENTRY,
    ),
    'version: 1.102.2\n',
  );
  assert.throws(
    () =>
      readFromArchive(tarball(tarEntry('Chart.yaml', '', '2', 'tailscale-operator')), CHART_ENTRY),
    /not a regular file/u,
  );
  assert.throws(
    () =>
      readFromArchive(
        tarball(
          tarEntry('@LongLink', `${CHART_ENTRY}\0`, 'L', 'tailscale-operator'),
          tarEntry('Chart.yaml', 'version: 1.82.5\n', '0', 'tailscale-operator'),
        ),
        CHART_ENTRY,
      ),
    /extended header \(typeflag L\) at tailscale-operator\/@LongLink/u,
  );

  // GNU long-name and PAX headers RENAME the entry that follows them, so reading the
  // 100-byte name field raw sees a different path than Helm does. Refused, not half-read.
  for (const typeflag of ['L', 'K', 'x', 'g']) {
    assert.throws(
      () =>
        readFromArchive(
          tarball(
            tarEntry('././@LongLink', `${CHART_ENTRY}\0`, typeflag),
            tarEntry(CHART_ENTRY, 'version: 1.82.5\n'),
          ),
          CHART_ENTRY,
        ),
      /extended header \(typeflag .\)/u,
      `typeflag ${typeflag} must be refused`,
    );
  }

  // A symlink at that path is not the bytes Helm installs there.
  assert.throws(
    () => readFromArchive(tarball(tarEntry(CHART_ENTRY, '', '2')), CHART_ENTRY),
    /not a regular file/u,
  );

  // An archive bomb is a denial of service on the gate itself; Helm's own loader is
  // bounded for the same reason.
  assert.throws(
    () => readFromArchive(gzipSync(Buffer.alloc(MAX_DECOMPRESSED_BYTES + 1)), CHART_ENTRY),
    /larger than/u,
  );

  // The false-red guard: an ordinary single-entry archive still reads.
  assert.equal(
    readFromArchive(tarball(tarEntry(CHART_ENTRY, 'version: 1.102.2\n')), CHART_ENTRY),
    'version: 1.102.2\n',
  );
  assert.equal(readFromArchive(tarball(tarEntry('other.yaml', 'x')), CHART_ENTRY), null);
});

test('the wrapper chart declares the upstream version it actually vendors', () => {
  const vendored = vendoredChartVersion();
  const chart = loadYaml('deploy/helm/tailscale-operator/Chart.yaml');
  const lock = loadYaml('deploy/helm/tailscale-operator/Chart.lock');
  const dependency = (chart.dependencies ?? []).find(
    (entry) => entry.name === 'tailscale-operator',
  );
  const locked = (lock.dependencies ?? []).find((entry) => entry.name === 'tailscale-operator');

  assert.equal(
    String(chart.appVersion),
    vendored,
    `Chart.yaml appVersion must match the vendored tarball (${vendored})`,
  );
  assert.ok(dependency, 'Chart.yaml must declare the upstream tailscale-operator dependency');
  assert.equal(
    String(dependency.version),
    vendored,
    `Chart.yaml dependency version must match the vendored tarball (${vendored})`,
  );
  assert.ok(locked, 'Chart.lock must pin the upstream tailscale-operator dependency');
  assert.equal(
    String(locked.version),
    vendored,
    `Chart.lock must pin the vendored tarball's version (${vendored})`,
  );
});

test('both mirrored Tailscale images pin the version the chart vendors', () => {
  const vendored = vendoredChartVersion();

  for (const key of TAILSCALE_IMAGES) {
    const reference = EXPECTED_EXTERNAL_SOURCES.get(key);
    assert.ok(reference, `${key} must have an approved external source`);
    const match = PINNED_REFERENCE.exec(reference);
    assert.ok(
      match,
      `${key} must pin <repository>:v<version>@sha256:<digest>; a tag-only or version-less reference is refused. Got: ${reference}`,
    );
    assert.equal(
      match[1],
      vendored,
      `${key} pins upstream v${match[1]} but the vendored chart is ${vendored}; the operator image and its chart must be the same release`,
    );
  }
});

test('Cloud Build pulls and tags exactly the approved Tailscale references', () => {
  const external = loadYaml('cloudbuild.external-images.yaml');
  const step = (id) => (external.steps ?? []).find((entry) => entry.id === id);

  for (const key of TAILSCALE_IMAGES) {
    const reference = EXPECTED_EXTERNAL_SOURCES.get(key);
    assert.deepEqual(
      step(`pull-${key}`)?.args,
      ['pull', '--platform=linux/amd64', reference],
      `pull-${key} must pull the approved reference`,
    );
    assert.deepEqual(
      step(`tag-${key}`)?.args,
      ['tag', reference, `\${_REGISTRY}/${key}:\${_MIRROR_TAG}`],
      `tag-${key} must mirror the approved reference`,
    );
  }
});
