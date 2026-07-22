import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const files = process.argv.slice(2).flatMap(expand).map((file) => path.resolve(file));
if (files.length === 0) {
  console.error('No Node test files were selected.');
  process.exitCode = 1;
} else {
  for (const file of Array.from(new Set(files)).sort()) {
    await import(pathToFileURL(file).href);
  }
}

function expand(input) {
  if (!input.includes('*')) return fs.existsSync(input) ? [input] : [];
  const directory = path.dirname(input);
  const pattern = path.basename(input);
  if (!fs.existsSync(directory)) return [];
  const expression = new RegExp(`^${pattern.split('*').map(escapeRegExp).join('.*')}$`);
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && expression.test(entry.name))
    .map((entry) => path.join(directory, entry.name));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
