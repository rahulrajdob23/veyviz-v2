'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
let source=fs.readFileSync(path.join(__dirname,'R07-current-health-native.cjs'),'utf8');
const before='assert.equal(admitted.data.analytics.systemUptimePct,undefined);';
assert.equal(source.split(before).length,2);
source=source.replace(before,'assert.equal(admitted.data.analytics.systemUptimePct ?? null,null);');
source=source.replaceAll('R07-current-health-native-','R07-current-health-frozen-null-after-');
fs.writeFileSync(path.join(__dirname,'R07-current-health-frozen-null-after.cjs'),source,{flag:'wx'});
console.log('Preserved before fixture; null/undefined frozen absence corrected only. Freshness oracle unchanged.');
