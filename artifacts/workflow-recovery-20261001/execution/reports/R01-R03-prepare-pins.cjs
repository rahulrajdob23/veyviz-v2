'use strict';
// Read-only static native dependency preflight. Does not load owners or start services.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto'),{createRequire}=require('node:module');
const root=path.resolve(__dirname,'../../../..'),runner=path.join(__dirname,'R01-R03-joined-connected-owner.cjs'),text=fs.readFileSync(runner,'utf8'),hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const old=JSON.parse(fs.readFileSync(path.join(__dirname,'R01-R03-joined-prepared-pins.json'),'utf8')),entries=[];
for(const re of [/product\('([^']+)'\s*,\s*'([^']+)'\)/g,/actual\('[^']+'\s*,\s*'([^']+)'\s*,\s*'([^']+)'/g])for(const m of text.matchAll(re))entries.push(path.join(root,'services',m[1],'dist',m[1]==='reports'?'services/reports/src':'',m[2]+'.js'));
const seen=new Set(),rows=new Map();function scan(file){file=fs.realpathSync(file);if(seen.has(file))return;seen.add(file);const rel=path.relative(root,file).split(path.sep).join('/');if(!/^(services|libs)\//.test(rel)||!rel.endsWith('.js'))return;
 const source=(rel.includes('/dist/libs/')?rel.slice(rel.indexOf('/dist/libs/')+6):rel.replace(/^services\/([^/]+)\/dist\/(?:services\/reports\/src\/)?/,'services/$1/src/').replace('/dist/','/src/')).replace(/\.js$/,'.ts');
 assert(fs.existsSync(path.join(root,source)),'Unmapped workspace module:'+rel);
 assert(fs.statSync(file).mtimeMs>=fs.statSync(path.join(root,source)).mtimeMs,'Stale native:'+source);
 rows.set(rel,{source,dist:rel,sourceSha256:hash(path.join(root,source)),distSha256:hash(file)});
 const req=createRequire(file);for(const m of fs.readFileSync(file,'utf8').matchAll(/require\(["']([^"']+)["']\)/g))if(m[1].startsWith('.')||m[1].startsWith('@veyviz/'))scan(req.resolve(m[1]));
}entries.forEach(scan);
for(const prior of old.native)assert.deepEqual(rows.get(prior.dist),prior,'Prior prepared pair changed:'+prior.dist);
const prepared={...old,capturedAt:new Date().toISOString(),native:[...rows.values()].sort((a,b)=>a.dist.localeCompare(b.dist))};
fs.writeFileSync(path.join(__dirname,'R01-R03-joined-prepared-pins.json'),JSON.stringify(prepared,null,2)+'\n');
console.log(JSON.stringify({nativePairs:prepared.native.length,priorUnchanged:old.native.length,added:prepared.native.length-old.native.length,webBuild:prepared.webBuildId}));
