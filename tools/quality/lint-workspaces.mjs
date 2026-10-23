import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);

export function groupLintFiles(files, root = repositoryRoot) {
  root = path.resolve(root);
  const groups = new Map();
  for (const file of files) {
    const absolute = path.resolve(root, file);
    const relative = path.relative(root, absolute);
    if (
      !relative ||
      relative === '..' ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      throw new Error(`Lint file is outside the repository: ${file}`);
    }
    let project = root;
    if (/\.tsx?$/i.test(file) && !relative.startsWith(`tools${path.sep}`)) {
      let directory = path.dirname(absolute);
      while (true) {
        const config = path.join(directory, 'tsconfig.json');
        if (existsSync(config)) {
          project = config;
          break;
        }
        if (!path.relative(root, directory)) break;
        directory = path.dirname(directory);
      }
    }
    if (!groups.has(project)) groups.set(project, []);
    groups.get(project).push(file);
  }
  return [...groups.values()];
}

export function lintWorkspaces(
  files,
  { root = repositoryRoot, spawn = spawnSync, eslintBin } = {},
) {
  const groups = groupLintFiles(files, root);
  if (!groups.length) return 0;
  if (!eslintBin) {
    const packageFile = require.resolve('eslint/package.json');
    const bin = require(packageFile).bin;
    eslintBin = path.resolve(path.dirname(packageFile), typeof bin === 'string' ? bin : bin.eslint);
  }
  // ponytail: one process per project; each exits before the next Program is allocated.
  for (const group of groups) {
    const result = spawn(
      process.execPath,
      [...process.execArgv, eslintBin, '--max-warnings=0', '--', ...group],
      { cwd: root, stdio: 'inherit', shell: false },
    );
    if (result.error) throw result.error;
    if (result.status !== 0) return result.status ?? 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = lintWorkspaces(process.argv.slice(2));
}
