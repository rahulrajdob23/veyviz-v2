/**
 * Renders every diagram spec under ./specs into .excalidraw scenes, then
 * validates each one.
 *
 * Usage: node tools/diagrams/render.mjs [--out <dir>] [--only <substring>]
 *
 * A spec module exports:
 *   export const file  = '01-something.excalidraw';
 *   export const title = 'Human readable name';
 *   export function build() { ...; return diagram; }
 */
import { readdirSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateFile } from './validate.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const DEFAULT_OUT = join(repoRoot, 'docs', 'platform', 'multi-tenant-provisioning', 'diagrams');

function parseArgs(argv) {
  const args = { out: DEFAULT_OUT, only: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out') args.out = resolve(argv[(i += 1)]);
    else if (argv[i] === '--only') args.only = argv[(i += 1)];
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(args.out, { recursive: true });

  const specDir = join(here, 'specs');
  const specs = readdirSync(specDir)
    .filter((name) => name.endsWith('.mjs'))
    .filter((name) => (args.only ? name.includes(args.only) : true))
    .sort();

  if (specs.length === 0) {
    console.error('no specs matched');
    process.exit(2);
  }

  let failed = 0;
  for (const name of specs) {
    const mod = await import(pathToFileURL(join(specDir, name)).href);
    if (typeof mod.build !== 'function' || typeof mod.file !== 'string') {
      console.log(`FAIL  ${name}  does not export { file, build }`);
      failed += 1;
      continue;
    }
    let target;
    try {
      const diagram = mod.build();
      target = join(args.out, mod.file);
      diagram.write(target);
    } catch (error) {
      console.log(`FAIL  ${name}  threw while building: ${error.message}`);
      failed += 1;
      continue;
    }
    const issues = validateFile(target);
    if (issues.length === 0) {
      console.log(`ok    ${mod.file}`);
    } else {
      failed += 1;
      console.log(`FAIL  ${mod.file}`);
      for (const issue of issues) console.log(`        ${issue}`);
    }
  }

  console.log(`\n${specs.length - failed}/${specs.length} diagrams rendered and valid`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
