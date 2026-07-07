#!/usr/bin/env node
import childProcess from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');

function findTerraform() {
  const candidates = [
    process.env.TERRAFORM_BIN,
    'terraform',
    path.join(
      process.env.LOCALAPPDATA ?? '',
      'Microsoft',
      'WinGet',
      'Packages',
      'Hashicorp.Terraform_Microsoft.Winget.Source_8wekyb3d8bbwe',
      'terraform.exe',
    ),
  ].filter(Boolean);

  for (const candidate of candidates) {
    const result = childProcess.spawnSync(candidate, ['version'], {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
    });
    if (result.status === 0) {
      return candidate;
    }
  }

  throw new Error('terraform binary not found; set TERRAFORM_BIN or install Terraform');
}

function run(terraform, args, env = process.env) {
  const result = childProcess.spawnSync(terraform, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    env,
    shell: false,
    stdio: 'inherit',
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function main() {
  const terraform = findTerraform();
  const tfDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'veyviz-terraform-validate-'));
  const env = { ...process.env, TF_DATA_DIR: tfDataDir };
  run(terraform, ['fmt', '-check', '-recursive', 'deploy/terraform']);
  run(terraform, [
    '-chdir=deploy/terraform/envs/prod',
    'init',
    '-backend=false',
    '-reconfigure',
    '-input=false',
  ], env);
  run(terraform, ['-chdir=deploy/terraform/envs/prod', 'validate'], env);
  console.log('OK terraform prod validation');
}

main();
