'use strict';
// Admit the genuine-session declaration before delegating the unchanged measured graph preload20.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),root=path.resolve(__dirname,'../../../..'),sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function arg(name){const i=process.argv.indexOf(name);assert(i>=0&&process.argv[i+1]);return process.argv[i+1];}
function gate(lease){const relative=path.relative(root,__filename).replaceAll('\\','/');assert.equal(sha(fs.readFileSync(__filename)),lease.pins[relative]);return require('./P02-native-session-admission22-20261006.cjs').admit(lease);}
function sourceEntry(lease){gate(lease);return require('./P02-native-remaining-preload20-20261006.cjs').sourceEntry(lease);}
function install(lease){gate(lease);return require('./P02-native-remaining-preload20-20261006.cjs').install(lease);}
module.exports={gate,sourceEntry,install};if(process.argv[1]&&path.resolve(process.argv[1])===path.join(__dirname,'P02-native-main04-20261006.cjs')){const bytes=fs.readFileSync(path.resolve(root,arg('--freeze')));assert.equal(sha(bytes),arg('--freeze-sha'));gate(JSON.parse(bytes));require('./P02-native-remaining-preload20-20261006.cjs');}
