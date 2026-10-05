'use strict';
const assert=require('node:assert/strict'),dns=require('node:dns'),r=require('../ai-sync/runtime.cjs');
async function start(connection,cleanup){
 const token=process.env.INTERNAL_SERVICE_TOKEN;assert(typeof token==='string'&&token.length>=16,'existing_native_internal_token_required');
 const Store=r.product('runtime-config-controller','authority-store.js').MongoRuntimeConfigAuthorityStore,Controller=r.product('runtime-config-controller','controller.js').RuntimeConfigController,health=r.product('runtime-config-controller','health.js').createHealthServer,unused=new Proxy({},{get:(_value,key)=>()=>{throw Error('A02_readonly_runtime_mutation_forbidden:'+String(key));}}),store=new Store(connection.db),controller=new Controller(unused,unused,{},undefined,store);
 Object.assign(process.env,{RUNTIME_CONFIG_INTERNAL_TOKEN:token,RUNTIME_CONFIG_OWNER_BASE_URL:'http://runtime-config-controller:4012'});delete process.env.RUNTIME_CONFIG_INTERNAL_TOKEN_FILE;
 const server=health({startedAt:new Date().toISOString(),lastStatus:null,controller,internalToken:token});await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(4012,'127.0.0.1',resolve);});cleanup.push(()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve())));
 const original=dns.lookup,originalPromise=dns.promises.lookup;dns.lookup=function(host,options,callback){if(host!=='runtime-config-controller')return original.apply(this,arguments);if(typeof options==='function'){callback=options;options={};}queueMicrotask(()=>options?.all?callback(null,[{address:'127.0.0.1',family:4}]):callback(null,'127.0.0.1',4));};dns.promises.lookup=async(host,options)=>host==='runtime-config-controller'?options?.all?[{address:'127.0.0.1',family:4}]:{address:'127.0.0.1',family:4}:originalPromise.call(dns.promises,host,options);cleanup.push(()=>{dns.lookup=original;dns.promises.lookup=originalPromise;});
 return{owner:'native MongoRuntimeConfigAuthorityStore/RuntimeConfigController/createHealthServer',initialized:false,stateWrites:0,requeueCalls:0,newKeys:0,readOnly:true};
}
module.exports={start};
