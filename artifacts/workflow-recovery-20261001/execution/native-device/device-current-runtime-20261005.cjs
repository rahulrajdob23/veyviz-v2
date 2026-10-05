'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict');
const adb='C:/Users/rahul/AppData/Local/Android/Sdk/platform-tools/adb.exe',serial='RZ8RB02EZ6B',pkg='ai.veyviz.mobile.v1';
const run=args=>cp.execFileSync(adb,['-s',serial,...args],{encoding:'utf8',timeout:15000,maxBuffer:1024*1024});
async function main(){
 const {redactText}=await import('../../../../tools/mobile/android-device-acceptance-evidence.mjs');
 const secrets=[serial,...[...fs.readFileSync('C:/secure/staging-creds.txt','utf8').matchAll(/^(?:username|password):\s*(.+?)\s*$/gmi)].map(m=>m[1])];
 const facts=run(['shell','dumpsys','package',pkg]).split(/\r?\n/).filter(l=>/versionCode=|versionName=|lastUpdateTime=|firstInstallTime=|DEBUGGABLE/.test(l));
 const observe=process.argv.includes('--observe-only');
 if(!observe)run(['shell','am','force-stop',pkg]);
 const launch=observe?'Existing app observed without restart':run(['shell','am','start','-W','-n',pkg+'/.MainActivity']);
 await new Promise(resolve=>setTimeout(resolve,2500));
 run(['shell','uiautomator','dump','/sdcard/veyviz-acceptance-ui.xml']);
 const xml=run(['shell','cat','/sdcard/veyviz-acceptance-ui.xml']);
 const pid=run(['shell','pidof',pkg]).trim();assert(/^\d+$/.test(pid));
 const logs=run(['logcat','-d','--pid='+pid,'-t','160','-v','brief']);
 const errors=redactText(logs,secrets).split(/\r?\n/).filter(l=>/ReactNative|AndroidRuntime|Unable|Error|exception|8081|Metro|network|bundle/i.test(l)).slice(-30).map(l=>l.slice(0,500));
 const textNodes=[...redactText(xml,secrets).replace(/<node[^>]*class="android.widget.EditText"[^>]*>/g,n=>n.replace(/text="[^"]*"/,'text="[REDACTED]"')).matchAll(/text="([^"]+)"/g)].map(m=>m[1].slice(0,180));
 const proof={at:new Date().toISOString(),device:'Samsung SM-E225F',consumer:'native Android installed Veyviz debug app',facts,launch:launch.trim(),nativeTextNodes: textNodes,errors,accepted:false,authCalls:0,businessWrites:0,scope:observe?'Observed installed test app without restart or data changes.':'Restarted only installed test app; no app data reset, no server or deployment changes.'};
 fs.writeFileSync(path.join(__dirname,'device-current-runtime-20261005'+(observe?'-observed':'')+'.json'),JSON.stringify(proof,null,2)+'\n');
 console.log(JSON.stringify(proof));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
