#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  catalogPath,
  collectInternalCommandCatalog,
  renderInternalCommandCatalog,
  repoRoot,
} from './generate-internal-command-catalog.mjs';

async function main() {
  const catalog = await collectInternalCommandCatalog();
  const expected = await renderInternalCommandCatalog(catalog);
  const actual = await readFile(catalogPath, 'utf8').catch(() => '');

  if (actual !== expected) {
    console.error(
      `Internal command catalog is stale. Run \`pnpm run contracts:catalog\` and commit ${path.relative(repoRoot, catalogPath).split(path.sep).join('/')}.`,
    );
    console.error(`Expected commands: ${catalog.commands.length}`);
    process.exitCode = 1;
    return;
  }

  console.log('Internal command catalog is current.');
  console.log(`- commands: ${catalog.commands.length}`);
  console.log(
    `- commands with handlers: ${catalog.sources.filter((item) => item.handlers.length > 0).length}`,
  );
  console.log(
    `- commands with gateway senders: ${catalog.sources.filter((item) => item.gatewaySenders.length > 0).length}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
