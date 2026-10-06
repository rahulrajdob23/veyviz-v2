'use strict';
require('../analytics/LP09-LP10-scoped-annotation-build-admission-20261006.cjs').install();
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),graph=require('./LP09-LP10-latest-checkpoint-native-graph-20261006.cjs');
if(require.main===module){const at=process.argv.indexOf('--lease');assert(at>=0);const lease=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../../..',process.argv[at+1])));require('./LP09-LP10-global-catalogue-main-20261006.cjs').runMain(lease).catch(error=>{console.error(JSON.stringify(graph.safe(error)));process.exitCode=1;});}
