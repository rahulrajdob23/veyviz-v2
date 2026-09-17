#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const TARGET_DOCKERFILES = ['apps/web/Dockerfile', 'services/signaling/Dockerfile'];
const jsonMode = process.argv.includes('--json');

function checkEnvFiles() {
  const dockerignore = readFileSync('.dockerignore', 'utf8');
  const requiredPatterns = ['.env*', '!.env.example', '!.env.vm.example'];
  const missing = requiredPatterns.filter((pattern) => !dockerignore.includes(pattern));
  if (missing.length) {
    throw new Error(
      `Missing hardened .dockerignore patterns:\n${missing.map((item) => ` - ${item}`).join('\n')}`,
    );
  }
}

function checkDockerfiles() {
  const violations = [];
  for (const file of TARGET_DOCKERFILES) {
    const content = readFileSync(file, 'utf8');
    if (/^\s*COPY\s+\.\s+\.\s*$/im.test(content)) {
      violations.push(file);
    }
  }

  const webDockerfile = readFileSync('apps/web/Dockerfile', 'utf8');
  for (const required of [
    'COPY libs/contracts/package.json libs/contracts/package.json',
    'COPY libs/contracts ./libs/contracts',
    'pnpm --filter @veyviz/contracts build',
  ]) {
    if (!webDockerfile.includes(required)) {
      violations.push(`apps/web/Dockerfile (missing ${required})`);
    }
  }

  if (violations.length) {
    throw new Error(
      `Hardened Dockerfile check failed:\n${violations.map((item) => ` - ${item}`).join('\n')}`,
    );
  }
}

function main() {
  checkEnvFiles();
  checkDockerfiles();
  if (jsonMode) {
    console.log(
      JSON.stringify(
        {
          suite: 'docker-build-context',
          generatedAtUtc: new Date().toISOString(),
          results: [
            {
              name: 'docker-build-context',
              ok: true,
              detail: 'Docker build context hygiene checks passed.',
            },
          ],
        },
        null,
        2,
      ),
    );
    return;
  }
  console.log('docker-build-context-check PASSED');
}

try {
  main();
} catch (error) {
  if (jsonMode) {
    console.log(
      JSON.stringify(
        {
          suite: 'docker-build-context',
          generatedAtUtc: new Date().toISOString(),
          results: [
            {
              name: 'docker-build-context',
              ok: false,
              detail: error instanceof Error ? error.message : String(error),
            },
          ],
        },
        null,
        2,
      ),
    );
  }
  console.error(
    `docker-build-context-check FAILED: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
}
