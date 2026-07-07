#!/usr/bin/env node
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';

const repoRoot = process.cwd();
const nextDir = path.join(repoRoot, 'apps', 'web', '.next');
const tsBuildInfoFile = path.join(repoRoot, 'apps', 'web', 'tsconfig.tsbuildinfo');

if (existsSync(nextDir)) {
  rmSync(nextDir, { recursive: true, force: true });
}

if (existsSync(tsBuildInfoFile)) {
  rmSync(tsBuildInfoFile, { force: true });
}
