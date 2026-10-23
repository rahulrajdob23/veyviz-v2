const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict'),path=require('node:path');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'AI06-AI07-catalog-before/manifest.json'))),proofs=[];
for(const r of manifest.rows.filter(r=>r.file.startsWith('libs/')||r.file.startsWith('tools/'))){
 const after=fs.readFileSync(r.file),text=after.toString();let reversed;
 if(r.file.startsWith('tools/'))reversed=text.split(/(?<=\n)/).filter(l=>!l.includes('"forensics.ai-assignment.validate"')).join('');
 else reversed=text.replace("  'forensics.ai-assignment.validate',\n",'').replace("  {\n    command: 'forensics.ai-assignment.validate',\n    handlers: ['services/forensics/src/services/forensics-assignment-validation.controller.ts'],\n    gatewaySenders: [],\n  },\n",'');
 assert.equal(hash(Buffer.from(reversed)),r.sha256,'Exact additive preservation '+r.file);assert.equal(hash(fs.readFileSync(r.dest)),r.sha256);
 proofs.push({file:r.file,beforeSha:r.sha256,afterSha:hash(after),exactAdditiveReverse:true});
}
fs.writeFileSync(path.join(__dirname,'AI06-AI07-catalog-preservation.json'),JSON.stringify(proofs,null,2));console.log('Exact original dirty catalog/exemption bytes preserved with reviewed command addition');
