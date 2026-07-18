#!/usr/bin/env node
import { inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const sourceZip = process.argv[2];
const repoRoot = process.cwd();
const defaultDestination = path.resolve(repoRoot, 'apps/mobile/assets/stitch-source/additional_screens');
const destination = path.resolve(repoRoot, process.argv[3] ?? defaultDestination);
const bundlePrefix = 'additional_screens/';
const maxArchiveBytes = 50 * 1024 * 1024;
const maxEntries = 1000;
const maxFileBytes = 25 * 1024 * 1024;
const maxTotalBytes = 100 * 1024 * 1024;

if (!sourceZip) {
  console.error('Usage: node tools/mobile/import-additional-screens.mjs /path/to/additional_screens.zip [destination]');
  process.exit(1);
}

if (destination !== defaultDestination && !destination.startsWith(defaultDestination + path.sep)) {
  console.error(`Refusing destination outside ${path.relative(repoRoot, defaultDestination)}`);
  process.exit(1);
}

const archive = readFileSync(sourceZip);
if (archive.length > maxArchiveBytes) {
  throw new Error(`Archive is too large: ${archive.length} bytes`);
}

const entries = readCentralDirectory(archive);
if (entries.length > maxEntries) {
  throw new Error(`Archive has too many entries: ${entries.length}`);
}

const candidateEntries = entries.filter((entry) => entry.name.startsWith(bundlePrefix) && !entry.name.endsWith('/'));
const totalUncompressedBytes = candidateEntries.reduce((sum, entry) => sum + entry.uncompressedSize, 0);
if (totalUncompressedBytes > maxTotalBytes) {
  throw new Error(`Archive expands to too many bytes: ${totalUncompressedBytes}`);
}

const extracted = [];

mkdirSync(destination, { recursive: true });

for (const entry of candidateEntries) {
  const relativePath = entry.name.slice(bundlePrefix.length);
  if (entry.uncompressedSize > maxFileBytes) {
    throw new Error(`Refusing oversized additional screen file: ${entry.name}`);
  }

  if (!relativePath || relativePath.includes('..') || relativePath.includes('\\') || path.isAbsolute(relativePath)) {
    throw new Error(`Refusing unsafe additional screen path: ${entry.name}`);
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

if (extracted.length === 0) {
  console.error('Expected additional_screens/ folder was not found in the archive.');
  process.exit(1);
}

const manifest = {
  generatedAt: new Date().toISOString(),
  sourceZip: path.basename(sourceZip),
  destination: path.relative(repoRoot, destination),
  count: extracted.length,
  totalBytes: extracted.reduce((sum, entry) => sum + entry.bytes, 0),
  files: extracted,
};

const nextPaths = new Set(extracted.map((entry) => entry.path));
const previousManifestPath = path.join(destination, 'asset-manifest.generated.json');
if (existsSync(previousManifestPath)) {
  const previous = JSON.parse(readFileSync(previousManifestPath, 'utf8'));
  for (const file of previous.files ?? []) {
    if (!nextPaths.has(file.path)) {
      rmSync(path.join(destination, file.path), { force: true });
    }
  }
}

writeFileSync(
  previousManifestPath,
  `${JSON.stringify(manifest, null, 2)}\n`,
);

console.log(`Imported ${extracted.length} additional screen files into ${path.relative(repoRoot, destination)}`);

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
