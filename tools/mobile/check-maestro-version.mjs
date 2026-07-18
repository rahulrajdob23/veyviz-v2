import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const REQUIRED_MAESTRO_VERSION = '2.6.1';

export function parseMaestroVersion(output) {
  const match = String(output ?? '').match(/(?:^|\s)(\d+\.\d+\.\d+)(?:\s|$)/);
  return match?.[1];
}

export function checkMaestroVersion({
  command = process.platform === 'win32' ? 'maestro.bat' : 'maestro',
} = {}) {
  const result = spawnSync(command, ['--version'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      MAESTRO_CLI_NO_ANALYTICS: 'true',
      MAESTRO_CLI_NO_UPDATE_CHECK: 'true',
    },
    shell: process.platform === 'win32',
    windowsHide: true,
  });
  if (result.error) throw new Error(`Maestro CLI is unavailable: ${result.error.message}`);
  if (result.status !== 0)
    throw new Error(`Maestro version check failed with status ${result.status}`);
  const version = parseMaestroVersion(`${result.stdout}\n${result.stderr}`);
  if (version !== REQUIRED_MAESTRO_VERSION) {
    throw new Error(
      `Maestro ${REQUIRED_MAESTRO_VERSION} is required; found ${version ?? 'unknown'}`,
    );
  }
  return version;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  console.log(`Maestro ${checkMaestroVersion()} is ready`);
}
