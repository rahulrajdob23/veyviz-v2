import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const runtimeRoots = [
  'libs/mobile-runtime/src',
  'apps/mobile-next/app',
  'apps/mobile-next/src',
];
const runtimeFiles = [
  'apps/mobile-next/app.config.ts',
  'apps/mobile-next/app.json',
  'apps/mobile-next/expo-env.d.ts',
];
const forbidden = [
  'mock-token',
  'device-123',
  'ABC-1234',
  'Front Door Cam',
  'activeCameras: 5',
  'alerts: 12',
  "tenantId = 'default'",
  "tenantId: 'default'",
  "platform: 'ios' as const",
  'Simulating the dashboard fetch',
  'We would use the real session in production',
  'setData({ metrics',
  'setRecordings([{',
  'setVisits([{',
];
const sourceExtension = /\.(?:[cm]?[jt]sx?|json)$/i;
const testPath = /(?:^|[\\/])__tests__(?:[\\/]|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/i;

const sources = [
  ...runtimeRoots.flatMap((root) => walkRuntime(path.join(repoRoot, root))),
  ...runtimeFiles.map((file) => path.join(repoRoot, file)).filter((file) => fs.existsSync(file)),
].filter((file, index, all) => all.indexOf(file) === index);

const failures = sources.length === 0 ? ['No mobile-next runtime source files were found.'] : [];
for (const file of sources) {
  const content = fs.readFileSync(file, 'utf8');
  for (const pattern of forbidden) {
    const lines = matchingLines(content, pattern);
    if (lines.length > 0) {
      failures.push(`Forbidden release fixture '${pattern}':\n${lines.map((line) => `${path.relative(repoRoot, file)}:${line}`).join('\n')}`);
    }
  }
}

if (failures.length > 0) {
  console.error(failures.join('\n\n'));
  process.exitCode = 1;
} else {
  console.log(`No prohibited mobile-next runtime mocks or fabricated fallbacks found in ${sources.length} source files.`);
}

function walkRuntime(root) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const next = path.join(root, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : walkRuntime(next);
    return sourceExtension.test(entry.name) && !testPath.test(next) ? [next] : [];
  });
}

function matchingLines(content, pattern) {
  const matches = [];
  content.split(/\r?\n/).forEach((line, index) => {
    if (line.includes(pattern)) matches.push(`${index + 1}:${line.trim()}`);
  });
  return matches;
}
