#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(webRoot, '../..');
const packageManagerCommand =
  process.env.E2E_PACKAGE_MANAGER_COMMAND?.trim() || 'npm exec pnpm --';
const port = process.env.E2E_WEB_SERVER_PORT?.trim() || '3100';

function runCommand(name, command, cwd, { env = process.env, longRunning = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, {
      cwd,
      env,
      shell: true,
      stdio: 'inherit',
    });

    if (longRunning) {
      resolve(child);
      return;
    }

    child.on('exit', (code) => {
      if (code === 0) {
        resolve(undefined);
        return;
      }
      reject(new Error(`${name} failed with exit code ${code ?? 'unknown'}`));
    });
  });
}

const cleanCommand = process.env.E2E_WEB_PREPARE_COMMAND?.trim() || '';
const sharedBuildCommand =
  process.env.E2E_SHARED_BUILD_COMMAND?.trim() ||
  `${packageManagerCommand} --filter @veyviz/shared build`;
const webBuildCommand =
  process.env.E2E_WEB_BUILD_COMMAND?.trim() || 'node node_modules/next/dist/bin/next build';
const webStartCommand =
  process.env.E2E_WEB_START_COMMAND?.trim() ||
  `node node_modules/next/dist/bin/next start -p ${port}`;

function createBuildEnv() {
  const env = { ...process.env };
  delete env.VV_TENANT_MENU_CONFIG_JSON;
  return env;
}

async function main() {
  const buildEnv = createBuildEnv();

  if (cleanCommand) {
    await runCommand('web prepare', cleanCommand, repoRoot, { env: buildEnv });
  }
  await runCommand('shared build', sharedBuildCommand, repoRoot, { env: buildEnv });
  await runCommand('web build', webBuildCommand, webRoot, { env: buildEnv });
  const server = await runCommand('web start', webStartCommand, webRoot, {
    longRunning: true,
  });

  const stopServer = () => {
    if (!server.killed) {
      server.kill('SIGTERM');
    }
  };

  process.on('SIGINT', stopServer);
  process.on('SIGTERM', stopServer);

  await new Promise((resolve, reject) => {
    server.on('exit', (code) => {
      if (code === 0 || code === null) {
        resolve(undefined);
        return;
      }
      reject(new Error(`web start exited with code ${code}`));
    });
  });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
