'use strict';
const assert=require('node:assert/strict'),runtime=require('../ai-sync/runtime.cjs');
// The held native Gateway was constructed before the native Reports owner picked its port.
// Reconstruct only its real TCP client through the original native constructor.
async function connect({gateway,reports,receipt}){
 assert.equal(Number(process.env.REPORTS_SERVICE_PORT),reports.port);
 assert.equal(process.env.REPORTS_SERVICE_HOST,'127.0.0.1');
 assert.equal(process.env.REPORTS_SERVICE_TLS_ENABLED,'false');
 const Service=runtime.product('api-gateway','services/reports.service.js').ReportsService;
 const held=gateway.get(Service);assert(held.appI18n&&held.permissionsResolver&&held.alertsClient);
 const fresh=new Service(held.appI18n,held.permissionsResolver),client=fresh.alertsClient;
 assert.equal(client.host,'127.0.0.1');assert.equal(client.port,reports.port);
 await held.alertsClient.close();held.alertsClient=client;await client.connect();
 assert.equal(gateway.get(Service),held);
 receipt.a09NativeReportRoute={nativeProvider:Service.name,ownerPort:reports.port,sameHeldGateway:true,nativeConstructorClient:true,actualTcpConnected:true,fakeResponses:0};
}
module.exports={connect};
