'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
function patch(name,from,to){assert(name.startsWith('LP09-LP10-native-remaining-'));const file=path.join(__dirname,name+'-20261006.cjs'),text=fs.readFileSync(file,'utf8');assert.equal(text.split(from).length,2,'owned_leaf_exact_anchor:'+name);fs.writeFileSync(file,text.replace(from,to));}
patch('LP09-LP10-native-remaining-source-admission',"['lpr','LprVisitSessionSchema'","['analytics','LprVisitSessionSchema'");patch('LP09-LP10-native-remaining-source-admission',"file==='lpr'?","file==='analytics'?");
patch('LP09-LP10-native-remaining-media',"name:'Refresh',exact:true","name:'Refresh visit',exact:true");
patch('LP09-LP10-native-remaining-media',"await iamRpc('iam.revocations.create'","await require('./LP09-LP10-native-remaining-store-guard-20261006.cjs').registerRevocation({connection,cleanup,receipt,tenantId:admin.human.realm,sid:auth.sid});await iamRpc('iam.revocations.create'");
patch('LP09-LP10-native-remaining-graph',"await require('../analytics/Analytics-A09-remaining18-native-incident-read-inverse-20261006.cjs').register({connection,cleanup,receipt});",'');
patch('LP09-LP10-native-remaining-graph',"const{chromium}=require(path.join(common.root,'apps/web/node_modules/@playwright/test'))", "await require('./LP09-LP10-native-remaining-store-guard-20261006.cjs').register({connection,additional,cleanup,receipt});await require('../analytics/Analytics-A09-remaining18-native-incident-read-inverse-20261006.cjs').register({connection,cleanup,receipt});const{chromium}=require(path.join(common.root,'apps/web/node_modules/@playwright/test'))");
patch('LP09-LP10-native-remaining-store-guard',"['terms','privacy','dpa']","['terms_and_conditions','privacy_policy','ai_acceptable_use_policy']");
// All dependency imports are complete before the last install; old helpers cannot reset the active admission afterward.
patch('LP09-LP10-native-remaining-main',"async function runMain(lease){\n", "async function runMain(lease){\n require('../analytics/Analytics-A09-canonical-remaining18-reviewed-admission-20261006.cjs').install();\n");
console.log(JSON.stringify({newOwnedEvidenceLeavesOnly:true,productEdits:0,owners:0,auth:0,writes:0}));
