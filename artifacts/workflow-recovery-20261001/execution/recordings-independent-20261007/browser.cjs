const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const assert = require('node:assert/strict');
const {chromium} = require(path.resolve('apps/web/node_modules/@playwright/test'));
const out = __dirname;
const secrets = fs.readFileSync('C:/secure/staging-creds.txt', 'utf8');
const entries = [];
for (const line of secrets.split(/\r?\n/)) {
  const m = line.match(/^\s*(Tenant|username|password)\s*[:=]\s*(.+)\s*$/i);
  if (!m) continue;
  if (m[1].toLowerCase() === 'tenant') entries.push({tenant:m[2].trim()});
  else if (entries.length) entries.at(-1)[m[1].toLowerCase()] = m[2].trim();
}
const cred = entries.find(x=>/gated/i.test(x.tenant));
assert(cred?.username && cred?.password, 'Expected existing gated-community credentials');
let browser, context, page;
let seq = 0;
const network = [];
function clean(value) {
  return JSON.parse(JSON.stringify(value, (k,v)=> {
    if (/token|cookie|password|secret|bucket|objectkey|snapshoturl|recordingurl/i.test(k)) return '[redacted]';
    if (typeof v !== 'string') return v;
    let s = v.replaceAll(cred.username, '[test-user]').replaceAll(cred.password, '[redacted]');
    s = s.replace(/https?:\/\/[^\s"<>]+/g, u=>{try {const x=new URL(u); return x.origin=== 'https://staging.veyviz.com' ? x.origin+x.pathname : '[external-url]';} catch {return '[url]';}});
    return s;
  }));
}
function emit(label, value) {
  const row=clean({seq:++seq,at:new Date().toISOString(),label,value});
  fs.appendFileSync(path.join(out,'observations.jsonl'),JSON.stringify(row)+'\n');
  console.log(JSON.stringify(row));
}
async function snapshot() {
  return {path:new URL(page.url()).pathname,text:(await page.locator('body').innerText()).slice(0,11000),inputs:await page.locator('input').evaluateAll(xs=>xs.map(x=>({type:x.type,name:x.name,placeholder:x.placeholder}))),videos:await page.locator('video').evaluateAll(xs=>xs.map(v=>({src:v.currentSrc,currentTime:v.currentTime,duration:v.duration,readyState:v.readyState,paused:v.paused,width:v.videoWidth,height:v.videoHeight,frames:v.getVideoPlaybackQuality?.().totalVideoFrames,error:v.error?.code}))),network:network.splice(0)};
}
async function close() {
  await context?.close(); await browser?.close();
  emit('closure',{contextClosed:true,browserClosed:true,ramMiB:Math.floor(os.freemem()/1048576)});
}
(async()=>{
  const ramMiB=Math.floor(os.freemem()/1048576); assert(ramMiB>=3000,'RAM gate 3000 MiB');
  browser=await chromium.launch({headless:true,executablePath:'C:/Users/rahul/AppData/Local/ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-win64/chrome-headless-shell.exe',args:['--disable-gpu','--renderer-process-limit=2']});
  context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1280,height:800}});
  page=await context.newPage(); page.setDefaultTimeout(15000);
  await context.route('**/*', async route=> {
    const r=route.request(),u=new URL(r.url());
    const allowedAuth=/^\/api\/auth\//.test(u.pathname)||/^\/realms\/[^/]+\/login-actions\//.test(u.pathname);
    if (!['GET','HEAD','OPTIONS'].includes(r.method()) && !allowedAuth) {
      emit('blocked-non-read',{method:r.method(),path:u.pathname}); return route.abort();
    }
    return route.continue();
  });
  page.on('response',r=>{const u=new URL(r.url());if (/web-api|api\/auth|realms/.test(u.pathname)) network.push({method:r.request().method(),path:u.pathname,status:r.status(),range:r.request().headers().range,contentType:r.headers()['content-type']});});
  await page.goto('https://staging.veyviz.com/en/login',{waitUntil:'domcontentloaded',timeout:45000});
  emit('initial',{ramMiB,...await snapshot()});
  for await (const line of readline.createInterface({input:process.stdin})) {
    let cmd; try {
      cmd=JSON.parse(line);
      if(cmd.action==='close') {await close(); return;}
      if(cmd.action==='email') {await page.getByLabel(/work email/i).fill(cred.username); await page.getByRole('button',{name:/continue/i}).click();}
      else if(cmd.action==='password') {await page.locator('input[name="username"]').fill(cred.username); await page.locator('input[name="password"]').fill(cred.password);await page.locator('input[type="submit"],button[type="submit"]').first().click();}
      else if(cmd.action==='goto') {assert(cmd.path.startsWith('/en'));await page.goto('https://staging.veyviz.com'+cmd.path,{waitUntil:'domcontentloaded',timeout:45000});}
      else if(cmd.action==='click') {await page.getByRole(cmd.role||'button',{name:new RegExp(cmd.name,'i')}).nth(cmd.index||0).click();}
      else if(cmd.action==='eval') {emit(cmd.label||'evaluate',await page.evaluate(cmd.function));continue;}
      else if(cmd.action==='viewport') {await page.setViewportSize({width:cmd.width,height:cmd.height});}
      else if(cmd.action==='read') {const r=await context.request.get('https://staging.veyviz.com'+cmd.path);const type=r.headers()['content-type'];let body=type?.includes('json')?await r.json():{bytes:(await r.body()).length};emit(cmd.label||'read',{path:cmd.path,status:r.status(),body});continue;}
      emit(cmd.label||cmd.action,await snapshot());
    } catch(e) {emit('error',{action:cmd?.action,message:e.message});}
  }
  await close();
})().catch(async e=>{emit('fatal',{message:e.message});await close();process.exitCode=1;});
