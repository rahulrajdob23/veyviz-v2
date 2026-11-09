import test from 'node:test';
import assert from 'node:assert/strict';
import {API_GATEWAY_INTERNAL_COMMANDS,parseApiGatewayCommandPayload} from '../dist/api-gateway-commands.js';

test('incident task context carries strict owner input and rejects supplied opening or task proof',()=>{
  const command=API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.incidentTaskContext;
  assert.equal(command,'operations.ledger.incidents.task-context.v1');
  const input={tenantId:'tenant-a',internalToken:'contract-fixture-only',allowedCameraIds:['camera-a'],
    body:{incidentId:'incident-a',commandId:'task-command',actorId:'staff-a',actorRole:'staff'}};
  assert.deepEqual(parseApiGatewayCommandPayload(command,input),input);
  for(const value of [{...input,opening:{incidentId:'invented'}},{...input,taskId:'invented'},
    {...input,allowedCameraIds:[]},{...input,body:{...input.body,openingAlertId:'invented'}},
    {...input,internalToken:undefined}])assert.throws(()=>parseApiGatewayCommandPayload(command,value));
});
