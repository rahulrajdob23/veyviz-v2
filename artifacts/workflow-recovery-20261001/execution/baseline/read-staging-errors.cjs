const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const services = process.argv.slice(2);
const findings = services.map(service => {
  const result = spawnSync('kubectl', ['--context=gke_veyviz-staging_asia-south1-b_veyviz-staging-gke-asia-south1', '-n', 'veyviz-staging', 'logs', `deployment/${service}`, '--since=45m', '--tail=700'], { encoding: 'utf8', timeout: 45000, maxBuffer: 2 * 1024 * 1024 });
  const redact = line => line.replace(/\x1b\[[0-9;]*m/g, '').replace(/(?:https?|mongodb(?:\+srv)?|redis):\/\/\S+/gi, '[endpoint]').replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[email]').replace(/(?:Bearer\s+|(?:password|token|secret|authorization|cookie)["']?\s*[:=]\s*["']?)[^\s,}]+/gi, '[credential]').replace(/eyJ[A-Za-z0-9_.-]+/g, '[token]');
  const errors = (result.stdout || '').split(/\r?\n/).filter(line => /\bERROR\b|Error:|ECONN|ETIMEDOUT|ENOTFOUND|CERT_|MongoServerError|CastError|ValidationError/i.test(line)).map(redact).slice(-30);
  return { service, status: result.status, error: result.error?.code, errors, stderr: result.status ? redact(result.stderr || '').slice(0, 400) : undefined };
});
fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/staging-owner-errors.json', JSON.stringify(findings, null, 2));
console.log(JSON.stringify(findings, null, 2));
