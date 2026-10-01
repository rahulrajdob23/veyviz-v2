#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  catalogPath,
  collectInternalCommandCatalog,
  renderInternalCommandCatalog,
  repoRoot,
} from './generate-internal-command-catalog.mjs';

/**
 * Long enough that "n/a", "todo" and "see above" cannot pass for a reason.
 *
 * IT IS A LENGTH CHECK AND NOTHING ELSE — twenty literal `x` characters pass it. What this gate
 * ratchets is that the LIST cannot grow without somebody typing something; it does not and cannot
 * establish that what they typed is true. All 267 baseline entries carry one identical sentence, so
 * the file itself cannot tell a baseline blind spot from a newly added one; only the git diff can.
 * The refusal text says "recorded unaudited" for exactly this reason, and that wording is accurate.
 */
export const MINIMUM_REASON = 20;

export const exemptionsPath = path.join(
  repoRoot,
  'tools',
  'contracts',
  'internal-command-source-exemptions.json',
);

/**
 * WHY THIS FILE REFUSES RATHER THAN PRINTS.
 *
 * The catalog scans `@MessagePattern({cmd: ...})` handlers and Gateway client sends, resolving
 * exported command constants plus the source-local forwarding helpers and dynamic command choices
 * that have been audited in the inventory scanner. Other transport abstractions can still be
 * invisible, so no-sender exemptions remain explicit and ratcheted. 267 commands recorded
 * `gatewaySenders: []` when this gate was created, and three recorded no handler while being
 * served — `dashboard.snapshot`, `dashboard.history` and `dashboard.events` are registered as
 * `@MessagePattern({cmd: DASHBOARD_READ_MODEL_COMMANDS[0]})`, an indexed constant the scanner does
 * not resolve.
 *
 * So "the gateway is the only caller of this command" was a check that had nothing to check with:
 * a command whose sender the scanner could not see looked exactly like a command nothing calls.
 *
 * The exemption lists make the blind spots explicit and, more usefully, RATCHETED — a NEW command
 * that records no sender, or a listed one that has since grown a real sender, both go red. A lane
 * that adds a helper-based sender therefore finds out here rather than by discovering months later
 * that the catalog says nothing calls its command.
 */
function auditGroup(label, offending, exempt, remedy) {
  const failures = [];
  const commands = Object.keys(exempt);
  const exemptSet = new Set(commands);
  const offendingSet = new Set(offending);

  const unlisted = offending.filter((command) => !exemptSet.has(command)).sort();
  if (unlisted.length > 0) {
    failures.push(
      `${unlisted.length} command(s) record no ${label}: ${unlisted.join(', ')}. ${remedy}`,
    );
  }

  const stale = commands.filter((command) => !offendingSet.has(command)).sort();
  if (stale.length > 0) {
    failures.push(
      `${stale.length} ${label} exemption(s) are stale and must be deleted: ${stale.join(', ')}.`,
    );
  }

  // A BARE ID IS NOT AN EXEMPTION. Without the sentence saying why, the list decays into a
  // permanent allowlist nobody can audit — which is the same failure as the count this check
  // replaced: something recorded, nothing asserted. `MINIMUM_REASON` is long enough that "n/a",
  // "todo" and "see above" cannot pass.
  const unexplained = commands
    .filter((command) => (exempt[command] ?? '').trim().length < MINIMUM_REASON)
    .sort();
  if (unexplained.length > 0) {
    failures.push(
      `${unexplained.length} ${label} exemption(s) carry no reason of at least ${MINIMUM_REASON} characters: ${unexplained.join(', ')}.`,
    );
  }

  const sorted = [...commands].sort();
  if (commands.some((command, index) => command !== sorted[index])) {
    failures.push(`the ${label} exemption list is not sorted, so its diffs cannot be read.`);
  }

  return failures;
}

export function auditCommandSources(catalog, exemptions) {
  return [
    ...auditGroup(
      'gateway sender',
      catalog.sources
        .filter((item) => item.handlers.length > 0 && item.gatewaySenders.length === 0)
        .map((item) => item.command),
      exemptions.commandsWithNoGatewaySender ?? {},
      'Either the gateway really does not call it — add it to commandsWithNoGatewaySender in tools/contracts/internal-command-source-exemptions.json — or its sender is written in a shape the scanner cannot see, which is the defect this check exists to surface.',
    ),
    ...auditGroup(
      'handler',
      catalog.sources.filter((item) => item.handlers.length === 0).map((item) => item.command),
      exemptions.commandsWithNoHandler ?? {},
      'A command nothing handles is a call into the void; if it IS handled, the registration is in a shape the scanner cannot resolve and belongs in commandsWithNoHandler with the reason.',
    ),
  ];
}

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

  const exemptions = JSON.parse(await readFile(exemptionsPath, 'utf8'));
  const failures = auditCommandSources(catalog, exemptions);
  if (failures.length > 0) {
    for (const failure of failures) {
      console.error(failure);
    }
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
  console.log(
    `- exempted: ${Object.keys(exemptions.commandsWithNoGatewaySender ?? {}).length} without a gateway sender, ${Object.keys(exemptions.commandsWithNoHandler ?? {}).length} without a handler`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
