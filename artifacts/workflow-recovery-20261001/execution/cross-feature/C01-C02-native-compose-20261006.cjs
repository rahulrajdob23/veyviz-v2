'use strict';
// Produce only new execution leaves; originals remain immutable.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
function clone(name,target,change){let text=fs.readFileSync(path.join(__dirname,'../applying-human',name),'utf8');text=text.replaceAll("require('./Applying-human-","require('../applying-human/Applying-human-");text=change(text);fs.writeFileSync(path.join(__dirname,target),text,{flag:'wx'});}
clone('Applying-human-D21-corrected-entry.cjs','C01-C02-native-entry-20261006.cjs',s=>s.replaceAll("require('../applying-human/Applying-human-custody.cjs')","require('./C01-C02-native-custody-20261006.cjs')").replace("path.join(__dirname, 'Applying-human-D21-native-gateway-entry-20261006.json')","path.join(__dirname, '../applying-human/Applying-human-D21-native-gateway-entry-20261006.json')").replace("c.save('D21-scope-delta-entry', receipt)","path.join(__dirname,'C01-C02-entry-'+Date.now()+'.json'); fs.writeFileSync(file,JSON.stringify(receipt,null,2)+'\\n',{flag:'wx'})"));
clone('Applying-human-D21-owned-scope.cjs','C01-C02-native-scope-20261006.cjs',s=>s.replace("'camera.streams.read'])]","'camera.streams.read', ...(human.signedRole==='admin'?['alerts.types.configure']:[])])]"));
clone('Applying-human-D21-corrected-graph.cjs','C01-C02-native-graph-20261006.cjs',s=>{
 s=s.replaceAll("require('../applying-human/Applying-human-D21-corrected-entry.cjs')","require('./C01-C02-native-entry-20261006.cjs')").replaceAll('require("../applying-human/Applying-human-custody.cjs")','require("./C01-C02-native-custody-20261006.cjs")');
 s=s.replace("readOnly: true, expectedDatabase: fixture.database","readOnly: false, taxonomyOperations: true, expectedDatabase: fixture.database");
 s=s.replace("require('../applying-human/Applying-human-D21-telemetry.cjs')","require('./C01-C02-native-analytics-20261006.cjs')");
 s=s.replace("await require('../applying-human/Applying-human-D21-fixture.cjs').seedDraft({ topology, fixture, receipt });","receipt.c01EmptyCamera = await topology.calibrations.getForCamera(fixture.scope.tenantId,fixture.camera.id); assert.equal(receipt.c01EmptyCamera.data.published,null); assert.equal(receipt.c01EmptyCamera.data.draft.perimeterPolygons.length,0);");
 s=s.replace("require('../applying-human/Applying-human-D21-owned-scope.cjs')","require('./C01-C02-native-scope-20261006.cjs')");
 s=s.replace("receipt.nativeClosureWarm = await http.warm({ family: 'D21', ...fixture.scope, sub: human.sub, signedRole: human.signedRole, cameraId: fixture.camera.cameraId });","receipt.c01ScopeBeforeAuth = await iam.iam.resolvePermissions({principalType:'user',principalIds:[human.sub]},human.realm); guard.assert();");
 s=s.replace("path.join(__dirname, 'Applying-human-D21-'","path.join(__dirname, 'C01-C02-'");
 s=s.replace("require('../applying-human/Applying-human-D21-worker-control.cjs')","require('./C01-C02-native-worker-20261006.cjs')");
 assert(s.includes('C01-C02-native-worker'));return s;
});
console.log(JSON.stringify({newLeaves:3,productEdits:0,runtimeStarted:false}));
