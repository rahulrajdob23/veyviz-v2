/**
 * Structural tenant-scope check for `services/tenancy/src/modules/ai-integration/**`.
 *
 * WHY THIS IS NOT A STRING RULE. The first version of this check compared the number of `.exec()`
 * calls in one named file against the number of raw-text occurrences of
 * `requireCustomerTenant(tenantId)` in the same file. An adversarial review broke it in under a
 * minute: add an unscoped query AND the words `requireCustomerTenant(tenantId)` in a COMMENT, and
 * the counts move together and the gate stays green. It was also blind to a query built without
 * `.exec()`, to an aggregate pipeline, and to any new file in the directory.
 *
 * That is precisely the offense `delivery/03-working-rules-from-the-fights.md` names as class 3 —
 * "never add a threshold/count rule where a structural rule is possible" — committed inside the
 * gate whose job is to prevent it. So this parses instead of counting:
 *
 * 1. Comments and string bodies are blanked, so a decoy in either is not code.
 * 2. Every model receiver (an identifier ending in `Model`) is found, and its call chain walked.
 * 3. Each query call's FIRST ARGUMENT is extracted by brace balancing and its TOP-LEVEL keys read.
 * 4. A query is accepted only if a top-level `tenantId` key is bound to `requireCustomerTenant(`.
 * 5. Anything unparseable is an ISSUE, not a pass. Fail-closed is the whole point.
 * 6. A short list of methods is refused outright — `aggregate`, the hard deletes, `findById*`,
 *    `bulkWrite`, raw `collection` access — because they either take no readable filter or do
 *    something this module must never do. A checker that half-understands a pipeline is worse than
 *    one that says "not allowed here".
 *
 * Regex literals are not tracked by the blanker. A `/`-delimited literal containing a quote or a
 * `//` would confuse it — and the consequence is a brace balance that does not close, which this
 * reports as unparseable. Wrong in the direction that stops the build, which is the correct
 * direction to be wrong in.
 */

/** Filter-taking calls whose first argument must carry the tenant clause. */
const FILTERED_METHODS = new Set([
  'find',
  'findOne',
  'findOneAndUpdate',
  'findOneAndReplace',
  'updateOne',
  'updateMany',
  'replaceOne',
  'countDocuments',
  'estimatedDocumentCount',
  'exists',
  'distinct',
]);

/**
 * Calls refused outright in this module.
 *
 * `aggregate` and `watch` take pipelines rather than a filter — readable in principle, but a
 * checker that guesses at a `$match` stage is a checker that can be walked around. Nothing here
 * needs one. The hard deletes are refused because this aggregate is the billing record and is
 * removed by setting `deletedAt`, never by dropping the row. `findById*` is refused by name because
 * mongoose offers exactly the id-only lookup this module must not have.
 */
const REFUSED_METHODS = new Set([
  'aggregate',
  'watch',
  'bulkWrite',
  'collection',
  'deleteOne',
  'deleteMany',
  'remove',
  'findOneAndDelete',
  'findOneAndRemove',
  'findById',
  'findByIdAndUpdate',
  'findByIdAndDelete',
  'findByIdAndRemove',
]);

/** Calls that touch no documents and need no filter. */
const IGNORED_METHODS = new Set([
  'create',
  'insertMany',
  'lean',
  'exec',
  'sort',
  'select',
  'limit',
  'skip',
  'session',
  'populate',
  'index',
  'createIndexes',
  'listIndexes',
  'indexes',
  'path',
  'forFeature',
  'name',
]);

const TENANT_CLAUSE = /^requireCustomerTenant\s*\(/;

/** Comments and string bodies become spaces; newlines are preserved so line numbers still work. */
export function blankNonCode(source) {
  let out = '';
  let index = 0;
  while (index < source.length) {
    const pair = source.slice(index, index + 2);
    if (pair === '//') {
      while (index < source.length && source[index] !== '\n') {
        out += ' ';
        index += 1;
      }
      continue;
    }
    if (pair === '/*') {
      const end = source.indexOf('*/', index + 2);
      const stop = end === -1 ? source.length : end + 2;
      for (let cursor = index; cursor < stop; cursor += 1) {
        out += source[cursor] === '\n' ? '\n' : ' ';
      }
      index = stop;
      continue;
    }
    const character = source[index];
    if (character === '"' || character === "'" || character === '`') {
      out += character;
      index += 1;
      while (index < source.length) {
        if (source[index] === '\\') {
          out += '  ';
          index += 2;
          continue;
        }
        if (source[index] === character) {
          out += character;
          index += 1;
          break;
        }
        out += source[index] === '\n' ? '\n' : ' ';
        index += 1;
      }
      continue;
    }
    out += character;
    index += 1;
  }
  return out;
}

/** The text between a `(` and its matching `)`, or `null` when the source does not balance. */
function readBalanced(text, openIndex) {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    const character = text[index];
    if (character === '(' || character === '[' || character === '{') depth += 1;
    else if (character === ')' || character === ']' || character === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(openIndex + 1, index);
    }
  }
  return null;
}

/** Splits on top-level commas, so a nested object or call is one piece. */
function splitTopLevel(text) {
  const pieces = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index <= text.length; index += 1) {
    if (index === text.length || (text[index] === ',' && depth === 0)) {
      pieces.push(text.slice(start, index));
      start = index + 1;
      continue;
    }
    const character = text[index];
    if (character === '(' || character === '[' || character === '{') depth += 1;
    else if (character === ')' || character === ']' || character === '}') depth -= 1;
  }
  return pieces;
}

/** `null` when the text is not a plain object literal — which the caller treats as unparseable. */
function topLevelEntries(objectText) {
  const trimmed = objectText.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  const entries = [];
  for (const piece of splitTopLevel(trimmed.slice(1, -1))) {
    const entry = piece.trim();
    if (!entry) continue;
    if (entry.startsWith('...')) {
      // A spread hides its keys from this checker, so the filter cannot be judged.
      return null;
    }
    let depth = 0;
    let colon = -1;
    for (let index = 0; index < entry.length; index += 1) {
      const character = entry[index];
      if (character === '(' || character === '[' || character === '{') depth += 1;
      else if (character === ')' || character === ']' || character === '}') depth -= 1;
      else if (character === ':' && depth === 0) {
        colon = index;
        break;
      }
    }
    if (colon === -1) entries.push({ key: entry, value: entry });
    else entries.push({ key: entry.slice(0, colon).trim(), value: entry.slice(colon + 1).trim() });
  }
  return entries;
}

/** Walks `.name(...)` links from just after a receiver. */
function readChain(text, start) {
  const calls = [];
  let index = start;
  for (;;) {
    while (index < text.length && /\s/.test(text[index])) index += 1;
    if (text[index] !== '.') return { calls, parsed: true };
    index += 1;
    while (index < text.length && /\s/.test(text[index])) index += 1;
    const match = /^[A-Za-z_$][\w$]*/.exec(text.slice(index));
    if (!match) return { calls, parsed: false };
    const name = match[0];
    index += name.length;
    while (index < text.length && /\s/.test(text[index])) index += 1;
    if (text[index] !== '(') {
      calls.push({ name, argument: null });
      continue;
    }
    const argument = readBalanced(text, index);
    if (argument === null) return { calls: [...calls, { name, argument: null }], parsed: false };
    calls.push({ name, argument });
    index += argument.length + 2;
  }
}

const RECEIVER = /\b(?:this\.)?[A-Za-z_$][\w$]*[Mm]odel\b/g;

/**
 * @param {Map<string, string>|Record<string, string>} sources path -> file text (specs excluded by
 *   the caller). Taking the sources rather than reading the disk is what makes this testable
 *   against a decoy without writing one into the repo.
 * @returns {string[]} one message per issue; empty means every model call is tenant-scoped.
 */
export function findAiIntegrationTenantScopeIssues(sources) {
  const entries = sources instanceof Map ? [...sources.entries()] : Object.entries(sources);
  if (entries.length === 0) {
    return [
      'services/tenancy/src/modules/ai-integration: no source files found - the tenant-scope ' +
        'check has nothing to check, which is a moved or renamed module, not a pass',
    ];
  }

  const issues = [];
  for (const [path, source] of entries) {
    const code = blankNonCode(source);
    RECEIVER.lastIndex = 0;
    let receiver;
    while ((receiver = RECEIVER.exec(code)) !== null) {
      const { calls, parsed } = readChain(code, receiver.index + receiver[0].length);
      if (!parsed) {
        issues.push(
          `${path}: could not parse the call chain on ${receiver[0]} - a model call this check ` +
            'cannot read is refused, never assumed safe',
        );
        continue;
      }
      for (const call of calls) {
        if (REFUSED_METHODS.has(call.name)) {
          issues.push(`${path}: ${receiver[0]}.${call.name}() is not allowed in this module`);
          continue;
        }
        if (!FILTERED_METHODS.has(call.name)) {
          if (IGNORED_METHODS.has(call.name) || call.argument === null) continue;
          issues.push(
            `${path}: ${receiver[0]}.${call.name}() is not a model call this check knows - add it ` +
              'to FILTERED_METHODS, REFUSED_METHODS or IGNORED_METHODS before using it',
          );
          continue;
        }
        const first = call.argument === null ? null : splitTopLevel(call.argument)[0];
        if (first === null || first === undefined || !first.trim()) {
          issues.push(
            `${path}: ${receiver[0]}.${call.name}() is called without a filter, so it is not ` +
              'tenant-scoped',
          );
          continue;
        }
        const fields = topLevelEntries(first);
        if (fields === null) {
          issues.push(
            `${path}: ${receiver[0]}.${call.name}() has a filter this check cannot read (not a ` +
              'plain object literal, or it spreads) - build the filter inline so the tenant clause ' +
              'is visible',
          );
          continue;
        }
        const tenant = fields.find((field) => field.key === 'tenantId');
        if (!tenant) {
          issues.push(
            `${path}: ${receiver[0]}.${call.name}() has no top-level tenantId in its filter`,
          );
          continue;
        }
        if (!TENANT_CLAUSE.test(tenant.value)) {
          issues.push(
            `${path}: ${receiver[0]}.${call.name}() binds tenantId to '${tenant.value}' rather ` +
              'than requireCustomerTenant(...)',
          );
        }
      }
    }
  }
  return issues;
}
