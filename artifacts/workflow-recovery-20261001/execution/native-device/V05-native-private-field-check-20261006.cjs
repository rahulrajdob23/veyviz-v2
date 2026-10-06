'use strict';
// A private field-delivery check only: never submits credentials or emits their values/length.
const fs=require('node:fs'),cp=require('node:child_process'),path=require('node:path'),assert=require('node:assert/strict');
const adb='C:/Users/rahul/AppData/Local/Android/Sdk/platform-tools/adb.exe',serial='RZ8RB02EZ6B';
const records=fs.readFileSync('C:/secure/staging-creds.txt','utf8').split(/\r?\n\s*\r?\n/).filter(block=>block.split(/\r?\n/).filter(line=>!/^\s*(username|password|email|secret|token):/i.test(line)).some(line=>/gated.?community/i.test(line)));
assert.equal(records.length,1,'one_GatedCommunity_record');
const passwords=[...records[0].matchAll(/^password:\s*(.+?)\s*$/gmi)];assert.equal(passwords.length,1,'one_password');const expected=passwords[0][1];
cp.execFileSync(process.execPath,[path.join(__dirname,'V05-native-private-input-20261006.cjs'),'password','333','635'],{stdio:'ignore',timeout:15000});
let answer;
try {
  cp.execFileSync(adb,['-s',serial,'shell','uiautomator','dump','/sdcard/veyviz-acceptance-ui.xml'],{stdio:'ignore',timeout:20000});
  const xml=cp.execFileSync(adb,['-s',serial,'shell','cat','/sdcard/veyviz-acceptance-ui.xml'],{encoding:'utf8',timeout:10000});
  const node=(xml.match(/<node[^>]*>/g)||[]).find(v=>/class=(["'])android.widget.EditText\1/.test(v));
  const text=node?.match(/\btext=(["'])(.*?)\1/)?.[2]??'';
  answer={recordSelection:'GatedCommunity',nativePasswordField:Boolean(node),securePasswordAttribute:/\bpassword=(["'])true\1/.test(node??''),maskedTextOnly:/^[•●*·\u2022\u25cf]+$/.test(text),enteredCharacterCountMatchesApprovedPassword:text.length===expected.length,credentialValuesEmitted:false,credentialLengthsEmitted:false,additionalSignInAttempts:0};
} finally {
  // End + individual deletes clears the private check from the input without submitting.
  const cleanup='input keyevent 123\n'+Array(expected.length+8).fill('input keyevent 67').join('\n')+'\nexit\n';
  cp.execFileSync(adb,['-s',serial,'shell'],{input:cleanup,stdio:['pipe','ignore','ignore'],timeout:15000});
}
console.log(JSON.stringify(answer));
