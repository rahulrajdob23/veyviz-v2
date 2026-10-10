import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readHistoricalPin,resolveHistoricalPath} from './resolve-historical-pin.mjs';

export const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
export const pin = file => {const resolved=resolveHistoricalPath(file);return {path:path.resolve(resolved),sha256:hash(fs.readFileSync(resolved))};};
export function readPin(ref) {
  assert(ref && (path.isAbsolute(ref.path)||path.win32.isAbsolute(ref.path)) && /^[a-f0-9]{64}$/.test(ref.sha256),'Pinned absolute input required');
  return readHistoricalPin(ref);
}
export function privateDirectory(directory) {
  assert(process.platform==='linux','Cloud Linux required');
  const absolute=path.resolve(directory);assert(absolute==='/run/veyviz-private'||absolute.startsWith('/run/veyviz-private/'),'Protected Cloud directory required');
  let current=absolute;
  while(current!=='/') {
    const row=fs.lstatSync(current);assert(row.isDirectory()&&!row.isSymbolicLink(),'Directory link refused');
    assert(row.uid===process.getuid()||row.uid===0,'Directory owner refused');
    assert((row.mode&0o022)===0,'Writable directory ancestor refused');current=path.dirname(current);
  }
  assert((fs.statSync(absolute).mode&0o077)===0,'Private directory mode required');return absolute;
}
export function writeJSON(file,value) {
  privateDirectory(path.dirname(file));fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});return pin(file);
}

// AT_CLKTCK is supplied by the running kernel, avoiding a guessed timer resolution.
export function clockTicks() {
  const aux=fs.readFileSync('/proc/self/auxv');
  assert(['x64','arm64'].includes(process.arch),'Reviewed Linux word size required');
  for(let n=0;n+16<=aux.length;n+=16)if(aux.readBigUInt64LE(n)===17n)return Number(aux.readBigUInt64LE(n+8));
  assert.fail('Kernel clock resolution absent');
}
export function identity(pid) {
  assert(Number.isSafeInteger(pid)&&pid>0,'PID required');
  let stat;
  try {stat=fs.readFileSync(`/proc/${pid}/stat`,'utf8');} catch(error) {if(error.code==='ENOENT')return null;throw error;}
  const close=stat.lastIndexOf(')'),fields=stat.slice(close+2).trim().split(/\s+/),startTicks=fields[19];
  assert(close>0&&/^\d+$/.test(startTicks),'Kernel process birth absent');
  const bootId=fs.readFileSync('/proc/sys/kernel/random/boot_id','utf8').trim();
  const boot=Number(/^btime (\d+)$/m.exec(fs.readFileSync('/proc/stat','utf8'))?.[1]);
  assert(Number.isFinite(boot),'Kernel boot epoch absent');
  let resolvedImagePath=null;try {resolvedImagePath=fs.readlinkSync(`/proc/${pid}/exe`);}catch(error){if(!['ENOENT','EACCES'].includes(error.code))throw error;}
  return {pid,parentPid:Number(fields[1]),kernelStartTicks:startTicks,bootId,kernelBirthUtc:new Date((boot+Number(startTicks)/clockTicks())*1000).toISOString(),resolvedImagePath,state:fields[0],birthSource:'linux-proc-stat-startticks-and-boot-id'};
}
export const sameBirth = row => {const now=identity(row.pid);return !!now&&now.bootId===row.bootId&&now.kernelStartTicks===row.kernelStartTicks;};
export function descendants(parents) {
  const found=new Map(parents.map(row=>[`${row.pid}/${row.bootId}/${row.kernelStartTicks}`,row]));
  let changed=true;
  while(changed) {
    changed=false;
    for(const entry of fs.readdirSync('/proc'))if(/^\d+$/.test(entry)) {
      const row=identity(Number(entry));if(!row)continue;
      const parent=[...found.values()].find(value=>value.pid===row.parentPid&&sameBirth(value)&&BigInt(row.kernelStartTicks)>=BigInt(value.kernelStartTicks));
      const key=`${row.pid}/${row.bootId}/${row.kernelStartTicks}`;
      if(parent&&!found.has(key)){found.set(key,row);changed=true;}
    }
  }
  return [...found.values()];
}
export function listeners(port=18080) {
  return ['/proc/net/tcp','/proc/net/tcp6'].flatMap(file=>fs.readFileSync(file,'utf8').trim().split('\n').slice(1).filter(line=>{
    const fields=line.trim().split(/\s+/);return fields[3]==='0A'&&parseInt(fields[1].split(':').at(-1),16)===port;
  }));
}
export function listenerEvidence(row,port=18080) {
  assert(sameBirth(row),'Listener owner birth changed');
  const inodes=new Set(fs.readdirSync(`/proc/${row.pid}/fd`).map(fd=>{try{return /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${row.pid}/fd/${fd}`))?.[1];}catch{return null;}}).filter(Boolean));
  const rows=listeners(port).map(line=>{const f=line.trim().split(/\s+/);return {address:f[1],inode:f[9]};});
  assert(rows.length===1&&rows[0].address===`0100007F:${port.toString(16).toUpperCase().padStart(4,'0')}`&&inodes.has(rows[0].inode)&&sameBirth(row),'Exact owned IPv4 loopback listener required');return rows;
}
export function exclusiveLease(directory) {
  fs.mkdirSync(directory,{mode:0o700});let released=false;
  return ()=>{assert(!released,'Lease release repeated');fs.rmdirSync(directory);released=true;};
}
export function probeLease(directory) {
  try {const release=exclusiveLease(directory);release();return true;}catch(error){if(error.code==='EEXIST')return false;throw error;}
}
export async function runOwned(executable,args,directory,stem,{timeout=50000,env=process.env}={}) {
  privateDirectory(directory);const stdout=path.join(directory,stem+'.stdout'),stderr=path.join(directory,stem+'.stderr');
  const out=fs.openSync(stdout,'wx',0o600),err=fs.openSync(stderr,'wx',0o600);
  const child=spawn(executable,args,{env,detached:true,stdio:['ignore',out,err]});fs.closeSync(out);fs.closeSync(err);
  let root=null,rows=[],failure=null,timedOut=false;
  const closed=new Promise(resolve=>{child.once('error',()=>{failure='Owned executable failed to start';});child.once('close',resolve);});
  if(Number.isSafeInteger(child.pid))root=identity(child.pid);
  if(root)rows=[root];else failure='Owned child birth unavailable';
  const killOwned=()=>{
    if(root&&sameBirth(root)){try{process.kill(-root.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')throw error;}}
    else for(const row of rows)if(sameBirth(row)){try{process.kill(row.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')throw error;}}
  };
  const timer=setTimeout(()=>{timedOut=true;try {killOwned();}catch(error){failure=error.message;}},timeout);
  const census=setInterval(()=>{try{if(rows.length)rows=descendants(rows);if(fs.statSync(stdout).size>32*1024*1024||fs.statSync(stderr).size>1024*1024){failure='Native output bound';killOwned();}}catch(error){failure=error.message;try{killOwned();}catch{}}},100);
  const exitCode=await closed.finally(()=>{clearTimeout(timer);clearInterval(census);});
  const residual=rows.filter(sameBirth);
  for(const row of residual)if(sameBirth(row)){try{process.kill(row.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')throw error;}}
  const absenceDeadline=Date.now()+5000;
  while(rows.some(sameBirth)&&Date.now()<absenceDeadline)await new Promise(resolve=>setTimeout(resolve,50));
  const record={stem,executable,args,pid:root?.pid,birthUtc:root?.kernelBirthUtc,exitCode,timedOut,stdout:pin(stdout),stderr:pin(stderr),identities:rows,independentlyAbsent:rows.every(row=>!sameBirth(row)),historicalDescendantCensusComplete:false};
  if(failure||timedOut||exitCode!==0||!record.independentlyAbsent){const error=new Error('Owned command failed; originals retained');error.record=record;throw error;}return record;
}
