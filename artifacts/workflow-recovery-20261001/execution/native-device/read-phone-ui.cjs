const fs=require('node:fs'),cp=require('node:child_process'),path=require('node:path');
const adb='C:/Users/rahul/AppData/Local/Android/Sdk/platform-tools/adb.exe';
cp.execFileSync(adb,['shell','uiautomator','dump','/sdcard/veyviz-acceptance-ui.xml'],{stdio:'ignore',timeout:20000});
let xml=cp.execFileSync(adb,['shell','cat','/sdcard/veyviz-acceptance-ui.xml'],{encoding:'utf8',timeout:10000});
for(const secret of [...fs.readFileSync('C:/secure/staging-creds.txt','utf8').matchAll(/^(?:username|password):\s*(.+?)\s*$/gmi)].map(m=>m[1]))xml=xml.split(secret).join('[REDACTED]');
xml=xml.replace(/<node[^>]*class="android.widget.EditText"[^>]*>/g,n=>n.replace(/text="[^"]*"/,'text="[REDACTED]"'));
const name=process.argv[2]||'current';if(!/^[a-z0-9-]+$/.test(name))throw new Error('Invalid receipt name');
fs.writeFileSync(path.join(__dirname,name+'-ui-redacted.xml'),xml);
for(const n of (xml.match(/<node [^>]+/g)||[]).filter(n=>/text="[^"]+"|class="android.widget.EditText"/.test(n)).slice(0,22))console.log(JSON.stringify({text:n.match(/text="([^"]*)"/)?.[1]?.slice(0,180),class:n.match(/class="([^"]+)"/)?.[1],bounds:n.match(/bounds="([^"]+)"/)?.[1]}));
