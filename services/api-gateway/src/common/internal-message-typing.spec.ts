import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Guards the internal-RPC payload typing established by the type-strengthening
 * pass.
 *
 * A `const payload: XMessage = withInternalToken({ ... }) as XMessage` looks
 * checked and is not: a type assertion only requires the two types to overlap,
 * so **dropping a required field still compiles** and the gateway silently ships
 * an incomplete payload to the owning service. Removing the assertion (where an
 * annotation is present) or replacing it with `satisfies` (where it is not)
 * restores the check. This spec fails if either form comes back, because
 * nothing else in the build can notice a re-widened type.
 */

const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(full));
    else if (full.endsWith('.ts') && !full.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

function findLines(match: (line: string) => boolean): string[] {
  const hits: string[] = [];
  for (const file of sourceFiles(SRC)) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
      if (match(line)) {
        hits.push(`${relative(SRC, file)}:${index + 1}: ${line.trim()}`);
      }
    });
  }
  return hits;
}

describe('internal RPC payload typing', () => {
  it('never asserts an internal message payload with `as`', () => {
    // `} as XMessage` / `}) as XMessage` on its own line: an assertion, not a check.
    const offenders = findLines((line) =>
      /^\s*[}\])]*\s*as\s+\w*Message\s*[;,)]*\s*$/.test(line),
    );
    expect(offenders).toEqual([]);
  });

  it('widens validated DTOs through asRpcBody, not a double assertion', () => {
    // `as unknown as Record<string, unknown>` is a blank cheque: it also accepts
    // a string, a number, or an entirely different variable. asRpcBody constrains
    // its argument to `object`, so the wrong variable stops compiling.
    const offenders = findLines(
      (line) =>
        line.includes('as unknown as Record<string, unknown>') &&
        // the helper's own single, documented cast, and the comment describing it
        !line.includes('return body as unknown as') &&
        !line.trimStart().startsWith('*'),
    );
    expect(offenders).toEqual([]);
  });

  it('reads the calibration frame image response instead of asserting it', () => {
    const source = readFileSync(
      join(SRC, 'api/topology/camera-calibration-frames.controller.ts'),
      'utf8',
    );
    // Match the declaration rather than the words, so the comment that explains
    // why the shape was removed does not itself trip this check.
    expect(source.includes('type ImageResponse')).toBe(false);
    expect(source.includes('readCalibrationFrameImage')).toBe(true);
  });
});
