import fs from 'node:fs';
import path from 'node:path';

const repoRoot = process.cwd();
const failures = [];
const jsonMode = process.argv.includes('--json');

const forbiddenFiles = [
  'services/api-gateway/src/services/sa_keys.json',
  'services/api-gateway/src/services/sa_key.json',
  'services/api-gateway/src/services/service-account.json',
];

for (const rel of forbiddenFiles) {
  if (fs.existsSync(path.join(repoRoot, rel))) {
    failures.push(`forbidden secret file present: ${rel}`);
  }
}

const scanRoots = ['services', 'apps', 'libs'];
const highRiskPatterns = [
  /-----BEGIN PRIVATE KEY-----/,
  /"private_key"\s*:\s*"/,
  /\bAIza[0-9A-Za-z\-_]{35}\b/,
];

const rootSensitiveFiles = [
  '.env.vm',
  '.env.vm.example',
  '.env.example',
  'keycloak/realm-demo.json',
];

const envSensitiveKeys = [
  'INTERNAL_SERVICE_TOKEN',
  'NEXTAUTH_SECRET',
  'KEYCLOAK_CLIENT_SECRET_WEB',
  'KEYCLOAK_ADMIN_PASSWORD',
  'KEYCLOAK_ADMIN_BASIC_AUTH_HASH',
  'REDIS_PASSWORD',
  'TURN_PASS',
];

function shouldSkip(file) {
  const normalized = file.replace(/\\/g, '/');
  if (normalized.includes('/node_modules/')) return true;
  if (normalized.includes('/dist/')) return true;
  if (normalized.includes('/.next/')) return true;
  if (normalized.endsWith('.map')) return true;
  if (normalized.includes('/__tests__/fixtures/')) return true;
  return false;
}

function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    if (!entry.isFile() || shouldSkip(full)) {
      continue;
    }
    const text = fs.readFileSync(full, 'utf8');
    for (const pattern of highRiskPatterns) {
      if (pattern.test(text)) {
        failures.push(`high-risk secret pattern in ${path.relative(repoRoot, full)}`);
        break;
      }
    }
  }
}

for (const root of scanRoots) {
  walk(path.join(repoRoot, root));
}

function parseEnv(text) {
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    map.set(key, value);
  }
  return map;
}

function isPlaceholderLike(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (!normalized) return true;
  return (
    normalized.includes('__replace') ||
    normalized.includes('replace_with') ||
    normalized.includes('change-me') ||
    normalized.includes('example') ||
    normalized === '""' ||
    normalized === "''"
  );
}

for (const rel of rootSensitiveFiles) {
  const full = path.join(repoRoot, rel);
  if (!fs.existsSync(full)) continue;
  const text = fs.readFileSync(full, 'utf8');

  if (rel.endsWith('.env') || rel.includes('.env.')) {
    const env = parseEnv(text);
    for (const key of envSensitiveKeys) {
      if (!env.has(key)) continue;
      const value = env.get(key);
      if (!isPlaceholderLike(value)) {
        failures.push(`non-placeholder secret-like value in ${rel} key=${key}`);
      }
    }
  }

  if (
    rel === 'keycloak/realm-demo.json' &&
    (text.includes('admin123!') || text.includes('viewer123!'))
  ) {
    failures.push(`default demo passwords detected in ${rel}`);
  }
}

if (failures.length) {
  if (jsonMode) {
    console.log(
      JSON.stringify(
        {
          suite: 'secret-hygiene',
          generatedAtUtc: new Date().toISOString(),
          results: failures.map((failure) => ({
            name: 'secret-hygiene',
            ok: false,
            detail: failure,
          })),
        },
        null,
        2,
      ),
    );
  }
  console.error('secret-hygiene-check FAILED');
  for (const failure of failures) {
    console.error(` - ${failure}`);
  }
  process.exit(1);
}

if (jsonMode) {
  console.log(
    JSON.stringify(
      {
        suite: 'secret-hygiene',
        generatedAtUtc: new Date().toISOString(),
        results: [
          {
            name: 'secret-hygiene',
            ok: true,
            detail: 'No committed high-risk secrets or non-placeholder secret values found.',
          },
        ],
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

console.log('secret-hygiene-check PASSED');
