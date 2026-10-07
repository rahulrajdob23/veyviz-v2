import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const demand = (ok, reason) => { if (!ok) throw new Error(reason); };
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const samePath = (a,b) => typeof a === 'string' && typeof b === 'string' && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const readPin = pin => { demand(pin && /^[a-f0-9]{64}$/.test(pin.sha256), 'observer_pin_missing'); const bytes=fs.readFileSync(pin.path); demand(sha(bytes)===pin.sha256,'observer_pin_changed'); return bytes; };
export function nativeProcess(pid) {
  demand(Number.isInteger(pid) && pid>0,'observer_pid_invalid');
  const script=String.raw`$ErrorActionPreference='Stop'
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public static class ObserverArgv{[DllImport("shell32.dll",SetLastError=true)]static extern IntPtr CommandLineToArgvW([MarshalAs(UnmanagedType.LPWStr)]string s,out int n);[DllImport("kernel32.dll")]static extern IntPtr LocalFree(IntPtr p);public static string[] Split(string s){int n;var p=CommandLineToArgvW(s,out n);if(p==IntPtr.Zero)throw new Exception("argv_parse_failed");try{var a=new string[n];for(int i=0;i<n;i++)a[i]=Marshal.PtrToStringUni(Marshal.ReadIntPtr(p,i*IntPtr.Size));return a;}finally{LocalFree(p);}}}'
$p=Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}'
if($null -eq $p){'null';exit}
@{pid=[int]$p.ProcessId;birth=$p.CreationDate.ToUniversalTime().ToString('o');executablePath=$p.ExecutablePath;argv=@([ObserverArgv]::Split($p.CommandLine))}|ConvertTo-Json -Compress -Depth 5`;
  const result=spawnSync('C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:16384});
  demand(result.status===0,'observer_native_process_read_failed');
  return JSON.parse(result.stdout.trim());
}
export function verifyObserver(custody, minimumWaitSeconds, processRow, now=Date.now()) {
  demand(custody.rootReviewed===true && custody.project==='veyviz-staging' && custody.namespace==='veyviz-staging','observer_custody_target_changed');
  demand([1200,1800].includes(minimumWaitSeconds),'observer_timeout_floor_invalid');
  const observer=custody.externalCreationReceiptCollector;
  demand(observer && Number.isInteger(observer.schedulingMarginSeconds) && observer.schedulingMarginSeconds>=300,'observer_scheduling_margin_missing');
  const d=JSON.parse(readPin(observer.startDescriptor)), plan=JSON.parse(readPin(observer.plan));
  demand(d.schema===1 && d.rootReviewed===true && d.kind==='native-iam-creation-observer-start','observer_start_not_admitted');
  demand(plan.rootReviewed===true && plan.remoteWrites===0 && plan.namespace===custody.namespace && plan.jobName==='tenant-client-reconcile' && plan.tenantId==='gated-community','observer_plan_target_changed');
  demand(samePath(d.plan.path,observer.plan.path) && d.plan.sha256===observer.plan.sha256 && samePath(d.helper.path,plan.collector) && d.helper.sha256===plan.collectorSHA256 && samePath(d.journal,plan.output),'observer_start_binding_changed');
  readPin(d.helper); readPin(d.executable);
  demand(!fs.existsSync(plan.stopPath),'observer_stop_requested');
  const bytes=fs.readFileSync(d.journal);
  demand(Number.isInteger(d.readyPrefix.bytes) && d.readyPrefix.bytes>0 && d.readyPrefix.bytes<=4096 && bytes.length>=d.readyPrefix.bytes && sha(bytes.subarray(0,d.readyPrefix.bytes))===d.readyPrefix.sha256,'observer_ready_prefix_changed');
  const prefix=bytes.subarray(0,d.readyPrefix.bytes);
  demand(prefix.at(-1)===10 && prefix.toString('utf8').trim().split(/\r?\n/).length===1,'observer_ready_prefix_not_whole_row');
  const rows=bytes.toString('utf8').trim().split(/\r?\n/).map(line=>JSON.parse(line));
  const ready=rows[0];
  demand(ready.event==='collector_ready' && ready.planSHA256===observer.plan.sha256 && ready.pid===d.pid && ready.remoteWrites===0 && rows.filter(row=>row.event==='collector_ready').length===1,'observer_readiness_changed');
  demand(rows.every(row=>row.event!=='collector_failed' && row.event!=='native_logs_closed'),'observer_terminal_or_failure');
  demand(rows.length===1,'observer_already_consumed');
  demand(Number.isInteger(plan.waitForHookSeconds) && plan.waitForHookSeconds<=3600 && plan.waitForHookSeconds>=300 && plan.maxSeconds===1800,'observer_windows_changed');
  const started=Date.parse(ready.startedAt);
  demand(Number.isFinite(started) && started<=now && started+plan.waitForHookSeconds*1000-now>=(minimumWaitSeconds+observer.schedulingMarginSeconds)*1000,'observer_wait_budget_insufficient');
  const actual=processRow ?? nativeProcess(d.pid);
  demand(actual && actual.pid===d.pid && actual.birth===d.birth && samePath(actual.executablePath,d.executable.path) && JSON.stringify(actual.argv)===JSON.stringify(d.argv),'observer_dead_or_process_changed');
  let args=d.argv.slice(1);
  if(/^--max-old-space-size=([0-9]+)$/.test(args[0]??'')){demand(Number(args[0].split('=')[1])>0 && Number(args[0].split('=')[1])<=512,'observer_node_memory_option_changed');args=args.slice(1);}
  demand(samePath(d.argv[0],d.executable.path) && args.length===5 && samePath(args[0],d.helper.path) && args[1]==='--plan' && samePath(args[2],d.plan.path) && args[3]==='--sha256' && args[4]===d.plan.sha256,'observer_argv_binding_changed');
  return {observerAlive:true,minimumWaitSeconds,schedulingMarginSeconds:observer.schedulingMarginSeconds,remoteWrites:0};
}
if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try {
    const value=key=>process.argv[process.argv.indexOf(key)+1];
    const custody=JSON.parse(readPin({path:value('--custody'),sha256:value('--sha256')}));
    console.log(JSON.stringify(verifyObserver(custody,Number(value('--minimum-wait-seconds')))));
  }catch(error){console.error(String(error.message));process.exitCode=1;}
}
