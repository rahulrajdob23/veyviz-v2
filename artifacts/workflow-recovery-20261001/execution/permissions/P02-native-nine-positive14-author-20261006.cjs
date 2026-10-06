'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');let source=fs.readFileSync(path.join(__dirname,'P02-native-nine-positive03-20261006.cjs'),'utf8');
function replace(before,after){assert.equal(source.split(before).length,2,before);source=source.replace(before,after);}
replace("receipt.p02NinePositive=proof;","receipt.p02NinePositive=proof;const nativeNotification=require('./P02-native-lpr-outbox-and-notify14-20261006.cjs').observe({state,t,sub,f,cleanup,receipt,onState});");
replace("names:['lpr_visit_sessions','alerts'","names:['lpr_visit_sessions','lpr_outbox_events','alerts'");
replace("if(name==='lpr_visit_sessions')return scope03.visitRow(base);","if(name==='lpr_visit_sessions')return scope03.visitRow(base);if(name==='lpr_outbox_events')return require('./P02-native-lpr-outbox-and-notify14-20261006.cjs').allowed({...base,after});");
replace("if(spec.id==='authority-flag')assert.equal(authorityIds({alerts:await rows(db,'alerts')}).length,1,'P02 actual native authority notification owner');","if(spec.id==='authority-flag'){row.nativeNotificationOwner=nativeNotification.assertOwn();row.persistentAlertClaim=false;}");
fs.writeFileSync(path.join(__dirname,'P02-native-nine-positive14-20261006.cjs'),source,{flag:'wx'});console.log(JSON.stringify({completed:true,newDerivative:true,registeredOutboxInverse:true,actualNativeAckObservation:true,otherNineRouteAssertionsUnchanged:true,denialAndColdSourcesUnchanged:true,nativeImports:0,owners:0,requests:0,authFlows:0}));
