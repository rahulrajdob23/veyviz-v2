import {cursorFilter,nextWorkspaceCursor,workspaceContext} from './incident-workspace-query';

const query={cameraIds:['camera-a','camera-b'],windowMs:600000,from:1000,to:601000,limit:2};
it('continues authoritative priority ordering before recency and stable identity',()=>{
  const context=workspaceContext(query,'tenant',10000,7),cursor=nextWorkspaceCursor(context,{severityRank:3,lastSeenAt:5000,_id:'012345678901234567890123'},10000);
  const next=workspaceContext({...query,cursor},'tenant',10001,7);
  expect(cursorFilter({tenantId:'tenant'},next.cursor)).toEqual({tenantId:'tenant',$and:[{$or:[
    {severityRank:{$lt:3}},{severityRank:3,lastSeenAt:{$lt:5000}},{severityRank:3,lastSeenAt:5000,_id:expect.anything()},
  ]}]});
});
it('resets pagination after a committed response generation or camera authority changes',()=>{
  const context=workspaceContext(query,'tenant',10000,7),cursor=nextWorkspaceCursor(context,{severityRank:4,lastSeenAt:5000,_id:'012345678901234567890123'},10000);
  expect(()=>workspaceContext({...query,cursor},'tenant',10001,8)).toThrow('Alert scope or filters changed');
  expect(()=>workspaceContext({...query,cameraIds:['camera-a'],cursor},'tenant',10001,7)).toThrow('Alert scope or filters changed');
});
it('requires an explicit reset for the old recency-only cursor',()=>{
  const context=workspaceContext(query,'tenant',10000),cursor=Buffer.from(JSON.stringify({v:1,hash:context.hash,expiresAt:20000,window:context.window,
    lastSeenAt:5000,id:'012345678901234567890123'})).toString('base64url');
  expect(()=>workspaceContext({...query,cursor},'tenant',10001)).toThrow('Alert ordering changed');
});
