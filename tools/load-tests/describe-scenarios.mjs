import { readFileSync } from 'node:fs';
import path from 'node:path';
import { planCapacity } from './capacity-plan.mjs';

const args = process.argv.slice(2);
if (args[0] === '--capacity-plan') {
  if (args.length !== 2) throw new Error('Usage: describe-scenarios.mjs --capacity-plan <file.json>');
  const profile = JSON.parse(readFileSync(args[1], 'utf8'));
  console.log(JSON.stringify(planCapacity(profile), null, 2));
} else {
  const catalogFlagIndex = args.indexOf('--catalog');
  const catalogArg =
    catalogFlagIndex >= 0 && catalogFlagIndex + 1 < args.length
      ? args[catalogFlagIndex + 1]
      : undefined;
  const catalogPath = catalogArg
    ? path.resolve(process.cwd(), catalogArg)
    : path.resolve(process.cwd(), 'tools', 'load-tests', 'scenario-catalog.json');
  const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  const names = Object.keys(catalog);
  const width = Math.max(...names.map((name) => name.length), 12);

  for (const [name, profile] of Object.entries(catalog)) {
    const executor = profile.options?.executor ?? 'n/a';
    const authNote = profile.requiresAuth ? ' auth' : '';
    console.log(`${name.padEnd(width)}  ${executor.padEnd(24)}  ${profile.description}${authNote}`);
  }
}
