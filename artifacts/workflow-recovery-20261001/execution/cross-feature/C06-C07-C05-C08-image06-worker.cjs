'use strict';
async function start(input){const owner=await require('./C01-C02-native-worker-20261006.cjs').start(input),life=require('./C06-C07-C05-C08-image06-lifecycle.cjs').track(owner,['send'],()=>{});return{...owner,stop:()=>life.stop()};}
module.exports={start};
