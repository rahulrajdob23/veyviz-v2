'use strict';
// Existing scheduler SMTP receiver, with owned connection/recipient and two-message admission only.
const net=require('node:net'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),r={safeError:e=>({name:e.name,code:e.code??null})};
const sourceSHA256='c47b5f1cfd5f2794f40dd77182104900c6ba5ca99a8b1460dbc61f9d84a57056';
async function startSmtp({runs,effects,maximumMessages,recipient}){ assert(Number.isInteger(maximumMessages)&&maximumMessages===2);assert.equal(recipient,"c08-owned@fixture.invalid");
  const m={runs,effects},sockets=new Set(),metrics={messages:0,accepted:0,connections:0,failures:[]};
  const server=net.createServer(socket=>{
    if(++metrics.connections>6)return socket.end('421 fixture connection cap\r\n');sockets.add(socket);socket.once('close',()=>sockets.delete(socket));socket.on('error',()=>{});
    socket.setTimeout(15000,()=>socket.destroy());socket.write('220 localhost scheduler fixture\r\n');let buffer='',data=false,busy=false,recipients=[];
    async function accept(message){
      assert.equal(recipients.length,1);assert.match(recipients[0],/@fixture\.invalid$/);assert.equal(recipients[0],recipient);assert.ok(++metrics.messages<=maximumMessages,'Owned SMTP message ceiling');
      const part=message.split(/\r\n--[^\r\n]+\r\n/).find(x=>/Content-Type:\s*application\/pdf/i.test(x));assert.ok(part);
      const bytes=Buffer.from(part.slice(part.indexOf('\r\n\r\n')+4).split(/\r\n--/)[0].replace(/\s/g,''),'base64');assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
      const pdfSha256=sha(bytes),rows=await m.runs.find({'artifact.sha256':pdfSha256}).lean();assert.equal(rows.length,1);
      await m.effects.insertOne({tenantId:rows[0].tenantId,sourceId:rows[0].reportRunId,pdfSha256,destination:recipients[0],mimeSha256:sha(message)});
      metrics.accepted++;socket.write('250 accepted-loopback\r\n');
    }
    function pump(){
      if(busy)return;if(Buffer.byteLength(buffer)>512*1024)return socket.destroy();
      if(data){const end=buffer.indexOf('\r\n.\r\n');if(end<0)return;const message=buffer.slice(0,end).replace(/\r\n\.\./g,'\r\n.');buffer=buffer.slice(end+5);data=false;busy=true;
        accept(message).catch(e=>{metrics.failures.push(r.safeError(e));socket.end('550 fixture validation failed\r\n');}).finally(()=>{recipients=[];busy=false;pump();});return;}
      while(buffer.includes('\r\n')){const end=buffer.indexOf('\r\n'),line=buffer.slice(0,end);buffer=buffer.slice(end+2);
        if(/^EHLO/i.test(line))socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
        else if(/^AUTH PLAIN/i.test(line))socket.write('235 authenticated-fixture\r\n');
        else if(/^MAIL FROM:/i.test(line)){recipients=[];socket.write('250 ok\r\n');}
        else if(/^RCPT TO:/i.test(line)){const to=/^RCPT TO:<([^>]+)>/i.exec(line)?.[1]?.toLowerCase();if(!to||!/@fixture\.invalid$/.test(to)||recipients.length)socket.write('550 destination refused\r\n');else{recipients.push(to);socket.write('250 ok\r\n');}}
        else if(/^DATA$/i.test(line)){data=true;socket.write('354 end with dot\r\n');pump();return;}
        else if(/^QUIT$/i.test(line)){socket.end('221 goodbye\r\n');return;}else socket.write('250 ok\r\n');
      }
    }socket.on('data',chunk=>{buffer+=chunk.toString();pump();});
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});assert.equal(server.address().address,'127.0.0.1');
  return {metrics,port:server.address().port,close:async()=>{for(const s of sockets)s.destroy();await new Promise(resolve=>server.close(resolve));}};
}
module.exports={startSmtp,sourceSHA256};
