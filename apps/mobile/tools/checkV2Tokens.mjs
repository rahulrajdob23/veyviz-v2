import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// A hex colour literal only counts as a colour when it opens a quoted string -
// this is the "colour context" the guard needs so it does not fire on things
// like `// see issue #123` or a bare `#123` identifier that merely looks hex.
const HEX = /['"`]#[0-9a-fA-F]{3,8}\b/g;

// rgba()/hsl() are unambiguous colour functions - the function name itself is
// the colour context, so no quote is required around them. tokens.ts uses
// rgba(0,0,0,0.55) for scrim; that is a real, idiomatic colour literal, and
// the R8 review flagged the plan's original regex for missing it entirely.
const FUNCTION_COLOUR = /\b(?:rgba?|hsla?)\([^)]*\)/g;

const ALLOWED = new Set(['design-system/tokens.ts']);

function toPosixPath(relativePath) {
  return relativePath.split(path.sep).join('/');
}

export function findRawColours(source, relativePath) {
  if (ALLOWED.has(toPosixPath(relativePath))) return [];
  const found = [];
  source.split('\n').forEach((text, index) => {
    for (const match of text.matchAll(HEX)) {
      const value = match[0].slice(1); // drop the leading quote character
      // A hex colour is 3, 4, 6 or 8 digits (plus the '#'); anything else is
      // not a valid colour literal, even though it matched the loose regex.
      if ([4, 5, 7, 9].includes(value.length)) {
        found.push({ line: index + 1, value });
      }
    }
    for (const match of text.matchAll(FUNCTION_COLOUR)) {
      found.push({ line: index + 1, value: match[0] });
    }
  });
  return found;
}

function walk(dir, root, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, root, results);
    else if (/\.tsx?$/.test(entry.name)) results.push([full, path.relative(root, full)]);
  }
  return results;
}

function main() {
  const root = path.resolve(process.cwd(), 'src/redesign-v2');
  if (!fs.existsSync(root)) return;
  let failed = false;
  for (const [full, relative] of walk(root, root)) {
    for (const hit of findRawColours(fs.readFileSync(full, 'utf8'), relative)) {
      console.error(`${relative}:${hit.line} raw colour ${hit.value} - use a design token`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
}

// import.meta.url is always a file:// URL; process.argv[1] is a raw OS path
// (with backslashes and a drive letter on Windows). Comparing them as strings
// - the plan's original `file://${process.argv[1]}` - never matches on
// Windows, so the CLI silently no-oped on the project's own dev platform.
// pathToFileURL normalises the OS path the same way import.meta.url is
// already normalised, so the comparison works on every platform.
if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
