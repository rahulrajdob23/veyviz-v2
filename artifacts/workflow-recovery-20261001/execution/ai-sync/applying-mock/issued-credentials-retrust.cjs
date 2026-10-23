'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
function protect(bytes, decrypt=false){
 assert.equal(process.platform,'win32','DPAPI_current_user_required');
 const action=decrypt?'Unprotect':'Protect';
 const command="Add-Type -AssemblyName System.Security; $taskBytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); $taskResult=[System.Security.Cryptography.ProtectedData]::"+action+"($taskBytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($taskResult))";
 return Buffer.from(execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',command],{input:bytes.toString('base64'),encoding:'utf8',windowsHide:true,maxBuffer:128*1024,timeout:10000}).trim(),'base64');
}
function credentials(directory, supplied){
 fs.mkdirSync(directory,{recursive:true});const file=path.join(directory,'issued-identity.dpapi');
 if(!fs.existsSync(file)){assert(supplied?.workerCertificate&&supplied?.workerKey&&supplied?.serverCa,'issued_credentials_required');fs.writeFileSync(file,protect(Buffer.from(JSON.stringify(supplied))),{flag:'wx',mode:0o600});}
 const stored=JSON.parse(protect(fs.readFileSync(file),true).toString());
 if(supplied)for(const key of ['workerCertificate','workerKey','serverCa'])assert.equal(stored[key],supplied[key],'issued_credential_custody');
 return stored;
}
function replaceServerTrust(directory,serverCa){const stored=credentials(directory);stored.serverCa=serverCa;fs.writeFileSync(path.join(directory,'issued-identity.dpapi'),protect(Buffer.from(JSON.stringify(stored))),{mode:0o600});return credentials(directory);} module.exports={credentials,replaceServerTrust};
