import { sanitizeLogText } from './log-sanitization';

describe('sanitizeLogText', () => {
  it('escapes newline and carriage-return characters', () => {
    expect(sanitizeLogText('line1\r\nline2')).toBe('line1\\r\\nline2');
  });

  it('escapes other control characters as unicode literals', () => {
    expect(sanitizeLogText(`bad${String.fromCharCode(0x1f)}value`)).toBe(
      'bad\\u001fvalue',
    );
  });
});
