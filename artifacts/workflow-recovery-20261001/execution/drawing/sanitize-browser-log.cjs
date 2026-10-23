const fs = require('node:fs');
for (const path of process.argv.slice(2)) {
  const source = fs.readFileSync(path, 'utf8');
  const index = source.indexOf('{\n  "config":');
  if (index < 0) continue;
  const report = JSON.parse(source.slice(index));
  if (report.config?.webServer?.env) report.config.webServer.env = { redacted: true };
  fs.writeFileSync(path, source.slice(0, index) + JSON.stringify(report, null, 2) + '\n');
}
