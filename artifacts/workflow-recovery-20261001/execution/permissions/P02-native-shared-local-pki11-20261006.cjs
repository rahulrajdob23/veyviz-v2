'use strict';
// One existing approved local CA per process, held only in RAM.
const assert=require('node:assert/strict');let factory,tls;
function bind(original){assert.equal(typeof original,'function');factory??=original;}
function serverPki(){if(!factory)require('./P02-native-local-transport-20261006.cjs');assert(factory,'exact local PKI factory must be bound before generation');return tls??=(factory());}
module.exports={bind,serverPki};
