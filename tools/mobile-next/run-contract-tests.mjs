import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../../apps/mobile-next/src/', import.meta.url)));
const tests = collect(root)
  .filter((file) => file.endsWith('.test.mjs'))
  .sort();
if (tests.length === 0) {
  console.error('No mobile-next contract/policy tests were discovered.');
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', '--test-isolation=none', ...tests], {
  cwd: root,
  stdio: 'inherit',
});
if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);

function collect(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = resolve(directory, entry.name);
    return entry.isDirectory() ? collect(target) : entry.isFile() ? [target] : [];
  });
}
