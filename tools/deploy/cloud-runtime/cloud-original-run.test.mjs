import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';

test('actual Cloud original-run seed preserves bytes and refuses replacement or wrong identity',()=>{
 assert.equal(process.platform,'linux','Cloud-only qualification');
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'cloud-original-run-'));
 const original=path.join(directory,'original.json');
 const bytes=Buffer.from('{ "runId": "qualified-run", "extra": "retained" }\n');
 fs.writeFileSync(original,bytes);
 const sha=crypto.createHash('sha256').update(bytes).digest('hex');
 const script=`$ErrorActionPreference='Stop';$tokens=$null;$errors=$null;
 $ast=[Management.Automation.Language.Parser]::ParseFile('tools/deploy/cloud-runtime.ps1',[ref]$tokens,[ref]$errors);
 foreach($name in @('Hash','Read-Pin','Copy-CloudOriginalRun')){$definitions=@($ast.FindAll({param($n)$n-is[Management.Automation.Language.FunctionDefinitionAst]-and$n.Name-ceq$name},$true));if($definitions.Count-ne1){throw 'Missing actual seed helper'};Invoke-Expression $definitions[0].Extent.Text}
 function Refuses([ScriptBlock]$Action){$refused=$false;try{&$Action}catch{$refused=$true};if(!$refused){throw 'Unexpected seed admission'}}
 $pin=@{path='${original}';sha256='${sha}'};$target='${directory}/run';
 Refuses {Copy-CloudOriginalRun $pin 'wrong-run' $target};
 if(Test-Path $target){throw 'Wrong identity created canonical run'};
 Copy-CloudOriginalRun $pin 'qualified-run' $target;
 Refuses {Copy-CloudOriginalRun $pin 'qualified-run' $target};
 $pin.sha256='0'*64;Refuses {Copy-CloudOriginalRun $pin 'qualified-run' '${directory}/bad'};
 if([int][IO.File]::GetUnixFileMode($target)-ne448-or[int][IO.File]::GetUnixFileMode($target+'/release-run.json')-ne384){throw 'Private seed modes changed'}`;
 try{
  const result=spawnSync('pwsh',['-NoProfile','-Command',script],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(fs.readFileSync(path.join(directory,'run/release-run.json')),bytes);
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
