'use strict';
// Installed NestMicroservice.listen registers modules and native lifecycle once.
// Calling init first invokes super.init hooks before registerModules invokes them again.
const r=require('../ai-sync/runtime.cjs');
async function tcpOwner(controllers,providers,port,filter){const {Module}=require('@nestjs/common'),{NestFactory}=require('@nestjs/core'),{Transport}=require('@nestjs/microservices');class DA06NativeTcpModule{}Module({controllers,providers})(DA06NativeTcpModule);const app=await r.deadline(NestFactory.createMicroservice(DA06NativeTcpModule,{transport:Transport.TCP,options:{host:'127.0.0.1',port},logger:false,abortOnError:false}),'DA06_native_TCP_create');if(filter)app.useGlobalFilters(filter);await r.deadline(Promise.race([app.listen(),new Promise((_,reject)=>app.server.server.once('error',reject))]),'DA06_native_TCP_listen_once');return app;}
module.exports={tcpOwner};
