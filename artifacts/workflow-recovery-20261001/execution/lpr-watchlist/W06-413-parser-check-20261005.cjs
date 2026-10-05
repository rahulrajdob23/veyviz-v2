'use strict';
// Finite real parser check; no product owners, authentication, or database access.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {ExpressAdapter}=require('@nestjs/platform-express/adapters/express-adapter'),express=require('express');
const root=path.resolve(__dirname,'../../../..'),sha=x=>crypto.createHash('sha256').update(x).digest('hex');
async function request(body,configured,mediaSHA){
 const gateway=new ExpressAdapter(express());
 if(configured){const source=fs.readFileSync(path.join(__dirname,'W06-chain-http.cjs'),'utf8'),registration=source.match(/const bodyParser=require\('body-parser'\),bodyLimit=process\.env\.API_BODY_LIMIT\?\?'20mb';gateway\.use\(bodyParser\.json\(\{limit:bodyLimit\}\)\);gateway\.use\(bodyParser\.urlencoded\(\{limit:bodyLimit,extended:true\}\)\);/);assert(registration,'exact_repaired_parser_registration');new Function('require','process','gateway',registration[0])(require,{env:{API_BODY_LIMIT:'20mb'}},gateway);}
 // Actual Nest adapter startup registration skips already-installed named parsers.
 gateway.registerParserMiddleware('',false);
 const app=gateway.getInstance(),parserNames=app._router.stack.map(x=>x.name);assert.equal(parserNames.filter(x=>x==='jsonParser').length,1);assert.equal(parserNames.filter(x=>x==='urlencodedParser').length,1);
 app.post('/api/watchlist',(req,res)=>{const bytes=Buffer.from(req.body.faces[0].dataUrl.split(',')[1],'base64');assert.equal(sha(bytes),mediaSHA);res.json({parsed:true,parsedBodySHA:sha(JSON.stringify(req.body)),pngBytes:bytes.length});});
 app.use((error,req,res,next)=>res.status(error.status||500).json({status:error.status,type:error.type,limit:error.limit}));
 const server=await new Promise(resolve=>{const server=app.listen(0,'127.0.0.1',()=>resolve(server));});
 try{const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/watchlist',{method:'POST',headers:{'content-type':'application/json'},body,signal:AbortSignal.timeout(10000)});return{status:response.status,body:await response.json(),parserNames:parserNames.filter(x=>/Parser$/.test(x))};}finally{await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
}
async function main(){
 const startedAt=new Date().toISOString(),packet=JSON.parse(fs.readFileSync(path.join(__dirname,'W06-admission-authorization-packet-26ad8a14-46c4-43b1-aafe-b17999870e63.json'))),failed=JSON.parse(fs.readFileSync(path.join(__dirname,'W06-continuation-2026-10-05T01-22-31.181Z.json'))),clip=path.join(root,packet.clone.media.file);
 assert.equal(sha(fs.readFileSync(clip)),packet.clone.media.sha256);
 const png=execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-ss','5','-i',clip,'-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1'],{maxBuffer:8*1024*1024,timeout:15000,windowsHide:true});assert.equal(png.length,901953);assert.equal(sha(png),failed.profileCreate.imageSha256);
 const input={id:failed.profileCreate.personId,name:'W06 controlled linked-media profile',riskLevel:'high',enabled:true,similarityThreshold:0.8,alertPolicy:{enabled:true,recipientMode:'mute',alertTypeKey:'watchlist_match',severity:'high',scope:{siteIds:['owned-site']},notifications:{email:[],whatsapp:[]}},faces:[{id:'W06-owned-5s-png',label:'W06-owned-5s.png',dataUrl:'data:image/png;base64,'+png.toString('base64')}],subscribers:[]},body=JSON.stringify(input),oversized=JSON.stringify({...input,padding:'x'.repeat(20*1024*1024)});
 const cases=[];
 const defaultParser=await request(body,false,sha(png));assert.equal(defaultParser.status,413);assert.equal(defaultParser.body.type,'entity.too.large');assert.equal(defaultParser.body.limit,102400);cases.push({name:'default100kb_reproduces413',...defaultParser});
 const canonical=await request(body,true,sha(png));assert.equal(canonical.status,200);assert.equal(canonical.body.parsed,true);assert.equal(canonical.body.parsedBodySHA,sha(body));assert.equal(canonical.body.pngBytes,901953);cases.push({name:'canonical20mb_parses_actual_png_request',...canonical});
 const rejected=await request(oversized,true,sha(png));assert.equal(rejected.status,413);assert.equal(rejected.body.type,'entity.too.large');assert.equal(rejected.body.limit,20*1024*1024);cases.push({name:'configured20mb_oversized_rejected413',...rejected});
 const receipt={startedAt,finishedAt:new Date().toISOString(),nativeExit:0,cases,bodyBytes:Buffer.byteLength(body),bodySHA:sha(body),pngBytes:png.length,pngSHA:sha(png),oversizedBytes:Buffer.byteLength(oversized),resourcesClosed:true,ownersStarted:0,authCalls:0,databaseCalls:0,qualification:'Real installed ExpressAdapter parser startup plus exact repaired registration, actual local HTTP parse and oversized rejection; acceptance remains unproved',helperSHA:sha(fs.readFileSync(path.join(__dirname,'W06-chain-http.cjs'))),checkSHA:sha(fs.readFileSync(__filename))};
 const file=path.join(__dirname,'W06-413-parser-check-'+new Date().toISOString().replaceAll(':','-')+'.json');fs.writeFileSync(file,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({file,nativeExit:0,cases:cases.map(x=>({name:x.name,status:x.status})),bodyBytes:receipt.bodyBytes,pngBytes:png.length,resourcesClosed:true}));
}
main().catch(error=>{console.error(JSON.stringify({nativeExit:1,name:error.name,message:error.message}));process.exitCode=1;});
