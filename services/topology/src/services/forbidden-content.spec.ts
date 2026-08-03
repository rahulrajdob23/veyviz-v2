import { BadRequestException } from '@nestjs/common';
import { rejectForbiddenContent } from './forbidden-content';

/**
 * This guard is what stops a camera credential or a signed URL being persisted
 * because an operator pasted one into a rule or a readiness report. It had two
 * byte-identical copies and no test of its own — disabling the key check left
 * every topology suite green — so this is the proof that it still refuses.
 */
describe('rejectForbiddenContent', () => {
  const criteria = {
    urlLikePattern: /^(https?|wss?|s3|gs|rtsp|rtsps|data):/i,
    fieldLabel: 'criteria',
  };

  it('refuses a key that names a secret, however deeply nested', () => {
    expect(() => rejectForbiddenContent({ zone: { entry: { apiKey: 'abc' } } }, criteria)).toThrow(
      BadRequestException,
    );
    expect(() => rejectForbiddenContent({ zone: [{ password: 'x' }] }, criteria)).toThrow(
      /forbidden criteria field: zone\.0\.password/,
    );
  });

  it('refuses a value that is a URL, and names the field it found it in', () => {
    expect(() => rejectForbiddenContent({ note: 'rtsp://cam/1' }, criteria)).toThrow(
      /forbidden URL-like value at note/,
    );
  });

  it('uses the caller label, so the two guards stay distinguishable in the message', () => {
    expect(() =>
      rejectForbiddenContent({ secret: 'x' }, { ...criteria, fieldLabel: 'readiness' }),
    ).toThrow(/forbidden readiness field: secret/);
  });

  it('takes the URL pattern from the caller rather than fixing one', () => {
    const anchored = { urlLikePattern: /^(https?|rtsp):/i, fieldLabel: 'criteria' };
    const anywhere = { urlLikePattern: /(^|\s)(https?|rtsp):/i, fieldLabel: 'readiness' };
    expect(() => rejectForbiddenContent({ note: 'see rtsp://cam/1' }, anchored)).not.toThrow();
    expect(() => rejectForbiddenContent({ note: 'see rtsp://cam/1' }, anywhere)).toThrow(
      BadRequestException,
    );
  });

  it('passes an ordinary payload through untouched', () => {
    expect(() =>
      rejectForbiddenContent(
        { zoneName: 'Entry', points: [{ x: 1, y: 2 }], dwellMs: 5000 },
        criteria,
      ),
    ).not.toThrow();
  });
});
