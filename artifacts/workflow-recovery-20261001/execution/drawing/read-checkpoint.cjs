const fs = require('node:fs');
for (const argument of process.argv.slice(2)) {
  const [file, range] = argument.split('@');
  const value = fs.readFileSync(file, 'utf8');
  const [start, end] = (range ?? '').split(':').map(Number);
  console.log(file + '\n' + (range ? value.split(/\r?\n/).slice(start - 1, end).join('\n') : value.slice(-16000)));
}
