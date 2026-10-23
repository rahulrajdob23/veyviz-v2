const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const root = process.cwd(), dir = path.join(__dirname, 'F05-source-before');
const files = [
 'libs/contracts/src/api-gateway-commands.ts',
 'services/forensics/src/domains/forensics/forensics-owner.facade.ts',
 'services/forensics/src/domains/forensics/forensics.service.ts',
 'services/forensics/src/domains/forensics/forensics.controller.ts',
 'services/api-gateway/src/api/forensics/forensics.service.ts',
 'services/api-gateway/src/api/media/media.service.ts',
 'services/api-gateway/src/api/media/media.controller.ts',
 'services/api-gateway/src/api-domain.module.ts',
 'services/api-gateway/src/common/rpc-http-error.ts',
 'services/api-gateway/src/common/rpc-http-error.spec.ts',
 'services/api-gateway/src/api-domain.module.spec.ts',
];
if (fs.existsSync(dir)) throw new Error('Before custody already exists; do not overwrite');
fs.mkdirSync(dir);
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const entries = files.map(file => {
 const bytes = fs.readFileSync(path.join(root, file)), saved = path.join(dir, file);
 fs.mkdirSync(path.dirname(saved), {recursive:true}); fs.writeFileSync(saved, bytes);
 const dist = file.replace('/src/', '/dist/').replace(/\.ts$/, '.js');
 return {file, sha256:sha(bytes), bytes:bytes.length,
   ...(fs.existsSync(path.join(root, dist)) ? {dist, distSha256:sha(fs.readFileSync(path.join(root, dist)))} : {})};
});
const baseline = 'F05-evidence-revocation-baseline-4bcfb012-19e3-4bc9-bff4-7a804aec43d2.json';
fs.writeFileSync(path.join(__dirname, 'F05-SOURCE-BEFORE.json'), JSON.stringify({capturedAt:new Date().toISOString(),
 baseline, baselineSha256:sha(fs.readFileSync(path.join(__dirname,baseline))), entries,
 qualification:'This current source/dist snapshot is captured after the closed baseline and before any repair. The copied original baseline driver had no loaded-module guard; this snapshot is not falsely represented as a baseline preflight guard.'}, null, 2));
console.log(JSON.stringify({status:'before preserved', files:entries.length}));
