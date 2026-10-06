'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const original=fs.readFileSync(path.join(__dirname,'C01-C02-gateway-constructor-diagnostic-20261006.cjs'),'utf8');
const env="for(const prefix of ['ALERTS','ANALYTICS','TOPOLOGY','IAM','LEGAL','RECORDINGS','REPORTS','WATCHLIST','FORensics','DEVICE_IDENTITY','POLICY_AUDIT']){const upper=prefix.toUpperCase();process.env[upper+'_SERVICE_HOST']='127.0.0.1';process.env[upper+'_SERVICE_PORT']='1';process.env[upper+'_SERVICE_TLS_ENABLED']='false';}process.env.APPLYING_HUMAN_DRAWING_MODE='true';\n process.argv.push('--entry-admission');";
const changed=original.replace('C01-C02-gateway-constructor-diagnostic-actual04-20261006.json','C01-C02-gateway-constructor-corrected-20261006.json').replace("process.argv.push('--entry-admission');",env);
assert.notEqual(original,changed);fs.writeFileSync(path.join(__dirname,'C01-C02-gateway-constructor-corrected-20261006.cjs'),changed,{flag:'wx'});console.log(JSON.stringify({prepared:true,owners:0,auth:0}));
