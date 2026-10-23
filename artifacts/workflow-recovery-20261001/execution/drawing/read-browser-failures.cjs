const fs = require('node:fs');
const report = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
function visit(suite) {
  for (const spec of suite.specs ?? []) for (const test of spec.tests ?? []) for (const result of test.results ?? []) {
    if (result.status !== 'passed') console.log(spec.title + '\n' + (result.error?.message ?? result.errors?.map((error) => error.message).join('\n')));
  }
  for (const child of suite.suites ?? []) visit(child);
}
for (const suite of report.suites) visit(suite);
console.log(report.stats);
