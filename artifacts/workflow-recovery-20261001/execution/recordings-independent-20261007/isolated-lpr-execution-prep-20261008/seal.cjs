const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const names = fs.readdirSync(__dirname).filter(name => name !== 'manifest.json' && /\.(?:cjs|ps1|json|md)$/.test(name)).sort();
const files = names.map(name => { const bytes = fs.readFileSync(path.join(__dirname, name)); return { name, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') }; });
fs.writeFileSync(path.join(__dirname, 'manifest.json'), JSON.stringify({ sealedAt: new Date().toISOString(), status: 'native TLS read carrier qualified; offline adapter and DPAPI checks passed; owned harness absent with browser ownership gap; sign-in and setup held', files }, null, 2) + '\n');
console.log(JSON.stringify({ files: files.length, manifest: 'isolated-lpr-execution-prep-20261008/manifest.json' }));
