'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict');
const adb='C:/Users/rahul/AppData/Local/Android/Sdk/platform-tools/adb.exe',serial='RZ8RB02EZ6B',receiptFile=path.join(__dirname,'native-signin-once-20261005.json');
const run=args=>cp.execFileSync(adb,['-s',serial,...args],{encoding:'utf8',timeout:20000,maxBuffer:1048576});
function ui(){run(['shell','uiautomator','dump','/sdcard/veyviz-acceptance-ui.xml']);return run(['shell','cat','/sdcard/veyviz-acceptance-ui.xml']);}
function center(node){const b=node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);assert(b);return [Math.floor((+b[1]+ +b[3])/2),Math.floor((+b[2]+ +b[4])/2)];}
async function main(){
 assert(!fs.existsSync(receiptFile),'One native attempt only; existing receipt cannot be replayed');
 const block=fs.readFileSync('C:/secure/staging-creds.txt','utf8').split(/(?=^Tenant\s*:)/m).find(b=>/^Tenant:\s*Gated Community\s*$/im.test(b));assert(block);
 const username=block.match(/^username:\s*(.+?)\s*$/im)?.[1],password=block.match(/^password:\s*(.+?)\s*$/im)?.[1];assert(username&&password);
 assert(!/[\r\n\0]/.test(password)&&!password.includes('%s'),'ADB text encoding must preserve credential bytes');
 const before=ui();assert(before.includes('package="ai.veyviz.mobile.v1"')&&before.includes('Gated Community')&&before.includes(username),'Actual authorized native tenant/account screen required');
 const nodes=before.match(/<node[^>]+>/g)||[],field=nodes.find(n=>n.includes('class="android.widget.EditText"')),button=nodes.find(n=>n.includes('text="Sign in"'));assert(field&&button);
 const [x,y]=center(field),[bx,by]=center(button),quote=s=>"'"+s.replaceAll("'","'\\''")+"'";
 const proof={at:new Date().toISOString(),consumer:'installed native Android Veyviz app',tenant:'Gated Community',attemptStarted:true,maximumAttempts:1,credentialsPersisted:false,source:'authorized private staging credential file',accepted:false};
 fs.writeFileSync(receiptFile,JSON.stringify(proof,null,2)+'\n',{flag:'wx'});
 const child=cp.spawn(adb,['-s',serial,'shell'],{windowsHide:true,stdio:['pipe','ignore','ignore']});
 const timer=setTimeout(()=>child.kill(),15000);
 child.stdin.end('input tap '+x+' '+y+'\ninput keyevent KEYCODE_MOVE_END\ninput keyevent '+Array(64).fill('KEYCODE_DEL').join(' ')+'\ninput text '+quote(password)+'\ninput keyevent KEYCODE_BACK\ninput tap '+bx+' '+by+'\nexit\n');
 try { const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve)});assert.equal(code,0,'Private native input process failed'); }
 finally {clearTimeout(timer);}
 await new Promise(resolve=>setTimeout(resolve,4000));
 const after=ui(),{redactText}=await import('../../../../tools/mobile/android-device-acceptance-evidence.mjs');
 proof.visibleText=[...redactText(after,[serial,username,password]).replace(/<node[^>]*class="android.widget.EditText"[^>]*>/g,n=>n.replace(/text="[^"]*"/,'text="[REDACTED]"')).matchAll(/text="([^"]+)"/g)].map(m=>m[1].slice(0,200));
 proof.completed=true;proof.passwordMismatchMessage=proof.visibleText.includes('That password did not match.');
 fs.writeFileSync(receiptFile,JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify(proof));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
