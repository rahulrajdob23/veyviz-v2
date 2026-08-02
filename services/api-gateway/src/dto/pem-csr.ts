/**
 * PEM certificate-request shape check shared by the device and service-client CSR
 * schemas. Both trust boundaries must reject the same malformed input, so the rule
 * lives in one place — a divergence here would mean one enrolment path accepting a
 * CSR the other refuses.
 */
export function isPemCsr(value: string): boolean {
  const normalized = value
    .replace(/^\uFEFF/, '')
    .replace(/\\r\\n|\\n|\\r/g, '\n')
    .replace(/\r/g, '')
    .trim();
  if (!normalized) {
    return false;
  }
  const lines = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 3) {
    return false;
  }
  const begin = lines[0];
  const end = lines[lines.length - 1];
  const validBegin =
    begin === '-----BEGIN CERTIFICATE REQUEST-----' ||
    begin === '-----BEGIN NEW CERTIFICATE REQUEST-----';
  const validEnd =
    end === '-----END CERTIFICATE REQUEST-----' ||
    end === '-----END NEW CERTIFICATE REQUEST-----';
  if (!validBegin || !validEnd) {
    return false;
  }
  if (
    begin.includes('NEW CERTIFICATE REQUEST') !==
    end.includes('NEW CERTIFICATE REQUEST')
  ) {
    return false;
  }
  if (lines.some((line) => line.length > 4096)) {
    return false;
  }
  const body = lines.slice(1, -1).join('');
  if (!body || !/^[A-Za-z0-9+/=]+$/.test(body)) {
    return false;
  }
  return body.length % 4 === 0;
}
