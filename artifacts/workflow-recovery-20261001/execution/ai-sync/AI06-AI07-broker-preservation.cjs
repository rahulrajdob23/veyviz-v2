'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const expected = {
  'workflow-watchlist-redis-20261002': 'cb14618c0d64fa162319655a19570ed9fb67283eae66ae604c57d7eabc050bc6',
  'workflow-forensics-pg-20261002': '605fcfb735644907c209f1419787259b7a8eae60108783b7d746ac87775cc7f8',
  'veyviz-desktop-ai-rtsp': 'ca4023366819c6fa368d2fa9b84dfbcb3923b5035f5ecd0e7d26909f35fa2e33',
};
const volumesBefore = ['00c41a968979878fdfdc410b46e2093ba81a455a3e7d922ecbd5fe9460c3a61a', '1a26ceb6cc139148ab4c7b8b5b4ac13cce07d4f486bcadd47953a59cca8cf4ff', '3b36c58f2ec6e87993eac0fbb76df3eaacc152c3b824671683f50ea5fcfbc836', '865a87a8f6abc4c2e8e03ecb05602075bb01e5b42535a3cd316147d731402812', '35255e72d374f5ce518b8d5862e894bb72dcab71a7cac1d38f7333ad71820e27', 'a1d3973074ea37a7f17a1a8403f407c5564b34e4ae2e26e6c9965b1d0052ff14', 'af9655defdc1b79b57b9c0ab7768d5d9ae3e1ed6c6e92872ca69b178492dfc26', 'df5953c856a2aa28efe63bb1e4299d41f828c586dd057d7a148c6db1895d965c'].sort();
const docker = args => execFileSync('docker.exe', args, { encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim();
const containers = Object.keys(expected).map(name => {
  // Never capture Config.Env, commands or secret-bearing runtime configuration.
  const row = JSON.parse(docker(['inspect', '--format', '{{json .Id}}', name]));
  assert.equal(row, expected[name]);
  const mounts = JSON.parse(docker(['inspect', '--format', '{{json .Mounts}}', name]));
  return { name, id: row, mounts };
});
const volumes = docker(['volume', 'ls', '--format', '{{.Name}}']).split(/\r?\n/).filter(Boolean).sort();
assert.deepEqual(volumes, volumesBefore);
const image = JSON.parse(docker(['image', 'inspect', '--format', '{{json .RepoDigests}}', 'vernemq/vernemq:1.13.0']));
assert(image.includes('vernemq/vernemq@sha256:0810947d3c7cafd85b9a662e9dbdbaa6077d14cc9dc3da8d40c2d71466392307'));
const output = path.join(__dirname, `AI06-AI07-broker-preservation-${randomUUID()}.json`);
fs.writeFileSync(output, JSON.stringify({ capturedAt: new Date().toISOString(), containers, volumes, image, existingContainersAndVolumesUnchanged: true, brokerCreated: false }, null, 2) + '\n');
console.log(JSON.stringify({ output, existingContainers: containers.length, volumes: volumes.length, preserved: true }));
