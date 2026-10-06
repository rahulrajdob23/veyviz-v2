const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {createRequire} = require('node:module');
const base = __dirname;
const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const originalPacket = path.join(base, 'signing-integration-prepared-20261006.json');
assert.equal(hash(originalPacket), 'ddd82e13fafb2b2fd5528ecbc742b47869ab563c5004ebffabb9ce28c0bb9583');
const p = JSON.parse(fs.readFileSync(originalPacket, 'utf8'));
for (const pin of [p.targetOriginal,p.canonicalCandidate,p.candidateCore,p.candidateWrapper]) assert.equal(hash(pin.path),pin.sha256);
const candidateRoot = path.join(base,'signing-integration-candidate03-20261006');
assert(!fs.existsSync(candidateRoot));
fs.mkdirSync(path.join(candidateRoot,'tools','deploy'),{recursive:true});
for (const key of ['canonicalCandidate','candidateCore','candidateWrapper']) {
  const pin = p[key];
  const target = path.join(candidateRoot,'tools','deploy',path.basename(pin.path));
  let source = fs.readFileSync(pin.path,'utf8');
  if (key === 'candidateWrapper') {
    const before = "Join-Path $PSScriptRoot ('signing-validator-readback-'";
    const after = "Join-Path (Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) 'artifacts\\deploy\\signing-validation') ('signing-validator-readback-'";
    assert.equal(source.split(before).length,2);
    source = source.replace(before,()=>after);
  }
  fs.writeFileSync(target,source,{flag:'wx'});
  p[key] = {path:target,sha256:hash(target)};
}
p.candidateRoot = candidateRoot;
const reviewRequire = createRequire(path.join(path.dirname(p.targetOriginal.path),'signing-validator-native-20261006.cjs'));
const parserPath = reviewRequire.resolve('js-yaml');
assert.equal(reviewRequire('js-yaml/package.json').version,'4.1.1');
assert.equal(typeof reviewRequire('js-yaml').load,'function');
p.declaredParser.reviewWorktreeDependencyInstallationRequired=false;
p.declaredParser.reviewWorktreeModuleContextImportPassed=true;
p.declaredParser.reviewWorktreeResolvedPath=parserPath;
p.wrapperArtifactDirectoryDelta={defaultUnderIgnoredRepositoryArtifacts:true,relativeDirectory:'artifacts/deploy/signing-validation',originalSourceGuardUnchanged:true};
p.previousPacket={path:originalPacket,sha256:hash(originalPacket)};
const prepared = path.join(base,'signing-integration-prepared02-20261006.json');
fs.writeFileSync(prepared,JSON.stringify(p,null,2)+'\n',{flag:'wx'});
let check = fs.readFileSync(path.join(base,'signing-integration-check-20261006.ps1'),'utf8');
check = check.replaceAll('signing-integration-prepared-20261006.json','signing-integration-prepared02-20261006.json').replaceAll('signing-integration-check-result-20261006.json','signing-integration-check-result02-20261006.json');
fs.writeFileSync(path.join(base,'signing-integration-check02-20261006.ps1'),check,{flag:'wx'});
let rootCommand = fs.readFileSync(path.join(base,'signing-integration-root-command-20261006.ps1'),'utf8');
rootCommand=rootCommand.replaceAll('signing-integration-prepared-20261006.json','signing-integration-prepared02-20261006.json').replaceAll(hash(originalPacket),hash(prepared));
fs.writeFileSync(path.join(base,'signing-integration-root-command02-20261006.ps1'),rootCommand,{flag:'wx'});
process.stdout.write(JSON.stringify({prepared:{path:prepared,sha256:hash(prepared)},candidateWrapper:p.candidateWrapper,dependencyImportPassed:true,productEdits:0,remoteCalls:0})+'\n');
