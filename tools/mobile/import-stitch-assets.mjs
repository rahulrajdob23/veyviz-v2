#!/usr/bin/env node
import { inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const repoRoot = process.cwd();
const sourceZip = process.argv[2];
const destination = path.resolve(
  repoRoot,
  process.argv[3] ?? 'apps/mobile/assets/stitch-source',
);

const bundlePrefix = 'stitch_screen_upload_manager/stitch_screen_upload_manager/';

const requiredFiles = [
  'a02_sign_in_redesigned/code.html',
  'a04_mfa_challenge_redesigned/code.html',
  'a06_unified_scope_selection_functional_interactivity/code.html',
  'c01_dashboard_operator_center_v3/code.html',
  'd01_live_grid_high_visibility/code.html',
  'd05_camera_detail_hq_entrance_1/code.html',
  'd06_fullscreen_live_camera_1/code.html',
  'd07_camera_diagnostics/code.html',
  'e01_alert_inbox_live_queue/code.html',
  'e03_alert_detail_investigation/code.html',
  'e04_evidence_viewer_sector_a_breach_1/code.html',
  'f01_lnpr_visit_list_live_feed/code.html',
  'f04_plate_hit_triage_critical_hit/code.html',
  'f04_plate_visit_detail_standard/code.html',
  'g01_recordings_browser_wired/code.html',
  'h02_profile_detail_redesigned/code.html',
  'i01_offline_global_state_redesigned/code.html',
  'i05_permission_denied_redesigned/code.html',
  'i10_maintenance_mode_redesigned/code.html',
  'h01_settings_home_1e9fb22b.png/screen.png',
  'h13_security_settings_9961a2fe.png/screen.png',
  'i14_device_storage_full_e70ea8c6.png/screen.png',
];

if (!sourceZip) {
  console.error('Usage: node tools/mobile/import-stitch-assets.mjs /path/to/stitch_screen_upload_manager.zip [destination]');
  process.exit(1);
}

const archive = readFileSync(sourceZip);
const entries = readCentralDirectory(archive);
const extracted = [];

for (const entry of entries) {
  if (!entry.name.startsWith(bundlePrefix) || entry.name.endsWith('/')) {
    continue;
  }

  const relativePath = entry.name.slice(bundlePrefix.length);
  if (!relativePath || relativePath.includes('..') || path.isAbsolute(relativePath)) {
    throw new Error(`Refusing unsafe asset path: ${entry.name}`);
  }

  const content = readEntryContent(archive, entry);
  const target = path.resolve(destination, relativePath);
  if (!target.startsWith(destination + path.sep)) {
    throw new Error(`Refusing path outside destination: ${entry.name}`);
  }

  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
  extracted.push({ path: relativePath, bytes: content.length, sha256: sha256(content) });
}

const extractedPaths = new Set(extracted.map((entry) => entry.path));
const missingRequired = requiredFiles.filter((file) => !extractedPaths.has(file));
const manifest = {
  generatedAt: new Date().toISOString(),
  sourceZip: path.basename(sourceZip),
  destination: path.relative(repoRoot, destination),
  count: extracted.length,
  totalBytes: extracted.reduce((sum, entry) => sum + entry.bytes, 0),
  missingRequired,
  files: extracted,
};

writeFileSync(
  path.join(destination, 'asset-manifest.generated.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
);

console.log(`Imported ${extracted.length} Stitch asset files into ${path.relative(repoRoot, destination)}`);

if (missingRequired.length > 0) {
  console.warn('Missing required assets:');
  for (const file of missingRequired) {
    console.warn(`- ${file}`);
  }
  process.exitCode = 2;
}

function readCentralDirectory(buffer) {
  const endOfCentralDirectoryOffset = findEndOfCentralDirectory(buffer);
  const centralDirectorySize = buffer.readUInt32LE(endOfCentralDirectoryOffset + 12);
  const centralDirectoryOffset = buffer.readUInt32LE(endOfCentralDirectoryOffset + 16);
  const end = centralDirectoryOffset + centralDirectorySize;
  const entries = [];
  let offset = centralDirectoryOffset;

  while (offset < end) {
    const signature = buffer.readUInt32LE(offset);
    if (signature !== 0x02014b50) {
      throw new Error(`Invalid central directory signature at offset ${offset}`);
    }

    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const fileNameLength = buffer.readUInt16LE(offset + 28);
    const extraFieldLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + fileNameLength);

    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    offset += 46 + fileNameLength + extraFieldLength + commentLength;
  }

  return entries;
}

function findEndOfCentralDirectory(buffer) {
  const minOffset = Math.max(0, buffer.length - 0xffff - 22);
  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      return offset;
    }
  }
  throw new Error('Could not find ZIP end-of-central-directory record.');
}

function readEntryContent(buffer, entry) {
  const offset = entry.localHeaderOffset;
  const signature = buffer.readUInt32LE(offset);
  if (signature !== 0x04034b50) {
    throw new Error(`Invalid local file header for ${entry.name}`);
  }

  const fileNameLength = buffer.readUInt16LE(offset + 26);
  const extraFieldLength = buffer.readUInt16LE(offset + 28);
  const dataOffset = offset + 30 + fileNameLength + extraFieldLength;
  const compressed = buffer.subarray(dataOffset, dataOffset + entry.compressedSize);

  if (entry.method === 0) {
    return compressed;
  }

  if (entry.method === 8) {
    const inflated = inflateRawSync(compressed);
    if (inflated.length !== entry.uncompressedSize) {
      throw new Error(`Unexpected uncompressed size for ${entry.name}`);
    }
    return inflated;
  }

  throw new Error(`Unsupported ZIP compression method ${entry.method} for ${entry.name}`);
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}
