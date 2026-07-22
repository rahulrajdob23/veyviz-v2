import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { currentHead } from './check-build-provenance.mjs';

const FULL_SHA = /^[0-9a-f]{40}$/u;
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const appRoot = resolve(repoRoot, 'apps/mobile-next');

export function resolveBuildEnvironment({ easConfig, profileName, head }) {
  const profile = easConfig?.build?.[profileName];
  if (!profile) throw new Error(`Unknown EAS build profile: ${profileName}`);
  const apiBaseUrl = String(profile.env?.EXPO_PUBLIC_API_BASE_URL ?? '').trim();
  let parsed;
  try {
    parsed = new URL(apiBaseUrl);
  } catch {
    throw new Error(`${profileName} must declare an absolute HTTPS API origin.`);
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error(`${profileName} must declare an absolute HTTPS API origin.`);
  }
  const commitSha = String(head ?? '')
    .trim()
    .toLowerCase();
  if (!FULL_SHA.test(commitSha)) throw new Error('Android builds require a full Git commit SHA.');
  return {
    ...profile.env,
    EXPO_PUBLIC_API_BASE_URL: parsed.origin,
    VEYVIZ_MOBILE_BUILD_COMMIT_SHA: commitSha,
    VEYVIZ_MOBILE_BUILD_PROFILE: profileName,
  };
}

function argument(name, fallback) {
  const prefix = `--${name}=`;
  return process.argv.find((entry) => entry.startsWith(prefix))?.slice(prefix.length) ?? fallback;
}

export function resolveExecutionOptions({ command, cwd, platform = process.platform }) {
  return {
    cwd,
    shell: platform === 'win32' && /\.(?:cmd|bat)$/iu.test(command),
  };
}

function execute(command, args, env, cwd = repoRoot) {
  const result = spawnSync(command, args, {
    ...resolveExecutionOptions({ command, cwd }),
    env: { ...process.env, ...env },
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function main() {
  const profileName = argument('profile', 'preview');
  const variant = argument('variant', 'release').toLowerCase();
  if (!['debug', 'release'].includes(variant)) {
    throw new Error('Android candidate variant must be debug or release.');
  }
  const easConfig = JSON.parse(readFileSync(resolve(appRoot, 'eas.json'), 'utf8'));
  const head = currentHead(repoRoot);
  const env = resolveBuildEnvironment({ easConfig, profileName, head });
  console.log(
    JSON.stringify({
      gate: 'mobile-next-android-build-input',
      apiOrigin: env.EXPO_PUBLIC_API_BASE_URL,
      commitSha: head,
      profile: profileName,
      variant,
    }),
  );

  const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
  execute(
    pnpm,
    [
      '--dir',
      'apps/mobile-next',
      'exec',
      'expo',
      'prebuild',
      '--platform',
      'android',
      '--clean',
      '--no-install',
    ],
    env,
  );

  const gradleTask = `:app:assemble${variant[0].toUpperCase()}${variant.slice(1)}`;
  const androidRoot = resolve(appRoot, 'android');
  if (process.platform === 'win32') {
    execute(resolve(androidRoot, 'gradlew.bat'), ['--no-daemon', gradleTask], env, androidRoot);
  } else {
    execute('bash', [resolve(androidRoot, 'gradlew'), '--no-daemon', gradleTask], env, androidRoot);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
