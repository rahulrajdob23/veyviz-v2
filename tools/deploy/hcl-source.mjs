/**
 * Remove HCL comments (`#`, `//`, and block comments) without touching the
 * contents of double-quoted strings.
 *
 * Extracted from tools/deploy/terraform-artifact-registry-cleanup.test.mjs so
 * terraform-out-of-band-record.test.mjs can share it rather than grow a second
 * copy. Behaviour is unchanged; the only edit is throwing an Error instead of
 * calling node:assert, so this module carries no test-runner dependency.
 *
 * A naive line-comment regex over the raw text is NOT good enough, and it is not
 * a hypothetical: gke-foundation/main.tf carries
 * `oauth_scopes = ["https://www.googleapis.com/auth/cloud-platform"]` twice, and
 * the naive form truncates both lines mid-string.
 *
 * Block comments collapse to ONE SPACE plus their own newlines, so a comment
 * sitting BETWEEN two tokens leaves a token boundary behind rather than deleting
 * one. That is what makes `resource /* x *\/ "google_service_account_key" "k" {}`
 * visible to a `resource\s+"..."` matcher after stripping and invisible before it.
 *
 * The space is load-bearing and was missing. Collapsing to newlines alone is only
 * safe when the author left whitespace around the comment; Terraform reads a block
 * comment as whitespace itself, so `resource/*x*\/"google_service_account_key"` is
 * valid HCL (`terraform fmt` rewrites it to the plain declaration) and stripping it
 * to nothing produced `resource"google_service_account_key"`, which the adjacency
 * matcher walks straight past. A review reproduced exactly that bypass. Newlines are
 * still preserved so anything reading the result by line still lines up; the space
 * only shifts columns, which nothing here reads.
 *
 * Known ceiling, stated rather than left to be re-derived: heredoc bodies are not
 * quoted, so a `#` inside one is treated as a comment. Stripping only ever
 * REMOVES text, so for an audit that reads a declaration this is fail-closed (a
 * policy loses an argument and is refused, or a brace unbalances and the parse
 * throws), and for a rule that REFUSES a shape it can only ever join tokens back
 * together, never hide them.
 */
export function stripHclComments(source) {
  let out = '';
  let index = 0;
  while (index < source.length) {
    const char = source[index];

    if (char === '"') {
      out += char;
      index += 1;
      while (index < source.length) {
        if (source[index] === '\\') {
          out += source.slice(index, index + 2);
          index += 2;
          continue;
        }
        out += source[index];
        index += 1;
        if (source[index - 1] === '"') break;
      }
      continue;
    }

    if (char === '#' || (char === '/' && source[index + 1] === '/')) {
      while (index < source.length && source[index] !== '\n') index += 1;
      continue;
    }

    if (char === '/' && source[index + 1] === '*') {
      const end = source.indexOf('*/', index + 2);
      if (end === -1) throw new Error('unterminated HCL block comment');
      // A space, then the comment's own newlines: the space keeps the tokens either
      // side apart, the newlines keep line numbers aligned.
      out += ` ${source.slice(index, end + 2).replace(/[^\n]/g, '')}`;
      index = end + 2;
      continue;
    }

    out += char;
    index += 1;
  }
  return out;
}
