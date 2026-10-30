export const REPORT_BROWSER_MODEL = 'onnx-community/LFM3-1.7B-ONNX';
export const REPORT_BROWSER_MODEL_REVISION = 'ab9fec4c681a25bec3b48b0b97a62fc2660a2985';

export function isReportFactCatalogue(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return entries.length >= 1 && entries.length <= 1_024 &&
    entries.every(([id, sentence]) => /^[A-Za-z][A-Za-z0-9_-]{0,127}$/.test(id) &&
      typeof sentence === 'string' && sentence.trim().length > 0 && sentence.length <= 8_000) &&
    JSON.stringify(value).length <= 512_000;
}

/** Only server-owned sentences can become report content; model prose is never accepted. */
export function parseReportFactSelection(text: string, catalogue: Record<string, string>): string[] | null {
  if (text.length > 1_024 || !isReportFactCatalogue(catalogue)) return null;
  try {
    const fenced = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/.exec(text.trim());
    const selection: unknown = JSON.parse(fenced ? fenced[1] : text);
    if (!selection || typeof selection !== 'object' || Array.isArray(selection) ||
      Object.keys(selection).join(',') !== 'factIds') return null;
    const ids = (selection as { factIds?: unknown }).factIds;
    return Array.isArray(ids) && ids.length >= 1 && ids.length <= 16 &&
      new Set(ids).size === ids.length && ids.every(id => typeof id === 'string' &&
        Object.prototype.hasOwnProperty.call(catalogue, id)) ? ids : null;
  } catch { return null; }
}
