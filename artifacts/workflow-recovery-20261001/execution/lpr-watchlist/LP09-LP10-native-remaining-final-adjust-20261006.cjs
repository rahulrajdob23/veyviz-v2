'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const file=path.join(__dirname,'LP09-LP10-native-remaining-main-20261006.cjs');let text=fs.readFileSync(file,'utf8');function change(a,b){assert.equal(text.split(a).length,2,a.slice(0,80));text=text.replace(a,b);}
change('cleanup=[];let failed;','cleanup=[],sessions=[];let failed;');
change("const sessions=[];cleanup.push(async()=>{if(!receipt.privateSessionCheckpoint)await require('./LP09-LP10-native-remaining-checkpoint-20261006.cjs').sealCold({input,sessions,receipt});});for",'for');
change("cleanup.push(async()=>{await require('./LP09-LP10-native-remaining-checkpoint-20261006.cjs').sealCold({input,sessions,receipt});});await coldLp10",'await coldLp10');
change("finally{receipt.resourcesClosed=await closeAll(cleanup,receipt);", "finally{try{await require('./LP09-LP10-native-remaining-checkpoint-20261006.cjs').sealCold({input,sessions,receipt});}catch(error){receipt.checkpointCleanupError=graph.safe(error);receipt.completed=false;failed??=error;}receipt.resourcesClosed=await closeAll(cleanup,receipt);");
fs.writeFileSync(file,text);console.log(JSON.stringify({newOwnedEvidenceLeafOnly:true,checkpointWrites:0,owners:0,auth:0}));
