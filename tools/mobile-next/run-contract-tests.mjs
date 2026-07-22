import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('../../apps/mobile-next/src/', import.meta.url)));
const tests = collect(root)
  .filter((file) => file.endsWith('.test.mjs'))
  .sort();
if (tests.length === 0) {
  console.error('No mobile-next contract/policy tests were discovered.');
  process.exitCode = 1;
} else {
  for (const file of tests) {
    await import(pathToFileURL(file).href);
  }
}

function collect(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = resolve(directory, entry.name);
    return entry.isDirectory() ? collect(target) : entry.isFile() ? [target] : [];
  });
}
