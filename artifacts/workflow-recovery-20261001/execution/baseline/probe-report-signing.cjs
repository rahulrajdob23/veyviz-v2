const cp=require('node:child_process');
const fs=require('node:fs');
const {OAuth2Client,Impersonated}=require('google-auth-library');
(async()=>{
 const raw=cp.execFileSync('cmd.exe',['/d','/s','/c','gcloud auth print-access-token --project=veyviz-staging'],{encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']});
 const sourceClient=new OAuth2Client();sourceClient.setCredentials({access_token:raw.trim()});
 const targetPrincipal='veyviz-reports-service-d0a5b3@veyviz-staging.iam.gserviceaccount.com';
 const client=new Impersonated({sourceClient,targetPrincipal,targetScopes:['https://www.googleapis.com/auth/devstorage.read_write'],lifetime:600});
 const result={targetPrincipal,token:false,signing:false};
 try{const token=await client.getAccessToken();result.token=Boolean(token.token);}catch(e){result.tokenErrorCode=e.response?.status||e.code||e.name;}
 try{const signature=await client.sign('workflow-recovery-readonly-signing-probe');result.signing=Boolean(signature.signedBlob);}catch(e){result.signingErrorCode=e.response?.status||e.code||e.name;}
 fs.writeFileSync('artifacts/workflow-recovery-20261001/execution/baseline/report-signing-permissions.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
})().catch(e=>{console.log(JSON.stringify({error:e.name}));process.exitCode=1;});
