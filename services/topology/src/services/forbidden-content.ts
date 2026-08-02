import { BadRequestException } from '@nestjs/common';

/**
 * Keys that may never appear anywhere in an operator-supplied payload this
 * service persists. Shared verbatim by the AI-rule criteria guard and the
 * calibration-readiness guard, which had a byte-identical copy each.
 */
export const FORBIDDEN_CONTENT_KEY_PATTERN =
  /(url|uri|credential|secret|password|token|api[_-]?key|private[_-]?key|webhook|callback)/i;

/**
 * Walks a whole payload and refuses it if any key names a secret or any string
 * value looks like a URL. Refusing the document, not scrubbing it, is deliberate:
 * a payload that arrives with a camera credential in it is a caller bug, and
 * silently storing a redacted version hides that from whoever sent it.
 *
 * The two guards that use this do NOT share a URL pattern, and that is passed in
 * rather than fixed here because they genuinely differ today — see the callers.
 * One anchors at the start of the string and the other also matches after
 * whitespace, so an embedded `see rtsp://…` is caught by one and not the other.
 * That difference is a defect rather than a design, but changing which payloads
 * a live guard rejects is not a deduplication's business; unifying them needs its
 * own decision and its own test.
 */
export function rejectForbiddenContent(
  value: unknown,
  options: { urlLikePattern: RegExp; fieldLabel: string },
  path: string[] = [],
): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => rejectForbiddenContent(item, options, [...path, String(index)]));
    return;
  }
  if (!value || typeof value !== 'object') {
    if (typeof value === 'string' && options.urlLikePattern.test(value.trim())) {
      throw new BadRequestException(`forbidden URL-like value at ${path.join('.')}`);
    }
    return;
  }

  for (const [key, item] of Object.entries(value)) {
    if (FORBIDDEN_CONTENT_KEY_PATTERN.test(key)) {
      throw new BadRequestException(
        `forbidden ${options.fieldLabel} field: ${[...path, key].join('.')}`,
      );
    }
    rejectForbiddenContent(item, options, [...path, key]);
  }
}
