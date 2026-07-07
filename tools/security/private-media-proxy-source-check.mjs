import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..', '..');

const SOURCE_RULES = [
  {
    file: 'apps/web/app/[locale]/recordings/page.tsx',
    forbidden: [/\/web-api\/recordings\/[^`'"]+\/signed-url/, /\bsignedUrl\b/],
  },
  {
    file: 'apps/web/app/web-api/[...path]/route.ts',
    required: [/legacyRecordingSignedReadUrlResponse/, /RECORDING_SIGNED_READ_URL_DISABLED/],
  },
  {
    file: 'apps/web/app/[locale]/alerts/page.tsx',
    forbidden: [/href=\{alert\.snapshotUrl\}/, /src=\{alert\.snapshotUrl\}/],
  },
  {
    file: 'apps/web/store/alertsStream.ts',
    forbidden: [/snapshotUrl:\s*msg\.snapshotUrl/],
  },
  {
    file: 'services/api-gateway/src/api/recordings/recordings.controller.ts',
    required: [/GoneException/, /RECORDING_SIGNED_READ_URL_DISABLED/],
    forbidden: [/recordingsService\.getSignedUrl/],
  },
];

export function checkPrivateMediaProxySource() {
  const violations = [];
  for (const rule of SOURCE_RULES) {
    const source = readFileSync(resolve(repoRoot, rule.file), 'utf8');
    for (const pattern of rule.required ?? []) {
      if (!pattern.test(source)) {
        violations.push({ file: rule.file, pattern: String(pattern), type: 'missing-required' });
      }
    }
    for (const pattern of rule.forbidden ?? []) {
      if (pattern.test(source)) {
        violations.push({ file: rule.file, pattern: String(pattern), type: 'forbidden-present' });
      }
    }
  }
  return { violations };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = checkPrivateMediaProxySource();
  if (result.violations.length > 0) {
    console.error(JSON.stringify(result, null, 2));
    process.exit(1);
  }
  console.log(JSON.stringify(result));
}
