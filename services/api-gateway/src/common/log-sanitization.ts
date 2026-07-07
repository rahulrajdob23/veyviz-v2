const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;

function escapeControlCharacter(character: string): string {
  switch (character) {
    case '\r':
      return '\\r';
    case '\n':
      return '\\n';
    case '\t':
      return '\\t';
    default:
      return `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`;
  }
}

export function sanitizeLogText(value: unknown): string {
  if (typeof value !== 'string') {
    return String(value);
  }
  return value.replace(CONTROL_CHARACTERS, escapeControlCharacter);
}
