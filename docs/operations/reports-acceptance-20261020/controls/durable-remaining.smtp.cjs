'use strict';
// Adapted only from R01-R03-loopback-smtp.cjs: retain actual TCP/DATA, replace Mongo fixture sink with raw MIME file.
const net=require('node:net'),fs=require('node:fs'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const sha=x=>createHash('sha256').update(x).digest('hex');
async function startSmtp({allowedEmail,pdfSha256,rawMimePath,refuseFirstMail=false}) {
  assert.match(allowedEmail,/^reports-delivery-20261020@[a-z0-9.-]*fixture\.invalid$/);
  const sockets=new Set(),metrics={connections:0,messages:0,accepted:0,pdfAttachments:0,failures:[]};
  const server=net.createServer(socket=>{
    if(++metrics.connections>4||sockets.size>=4)return socket.end('421 fixture connection cap\r\n');
    sockets.add(socket);socket.once('close',()=>sockets.delete(socket));socket.on('error',()=>{});
    socket.setTimeout(15000,()=>socket.destroy());socket.write('220 localhost isolated Reports capture\r\n');
    let buffer='',data=false,busy=false,recipients=[];
    function accept(message){
      assert.deepEqual(recipients,[allowedEmail]);assert.equal(++metrics.messages,1,'one submission cap');
      const parts=message.split(/\r\n--[^\r\n]+\r\n/).filter(value=>/Content-Type:\s*application\/pdf/i.test(value));
      assert.equal(parts.length,1,'exactly one real MIME PDF attachment');
      const encoded=parts[0].slice(parts[0].indexOf('\r\n\r\n')+4).split(/\r\n--/)[0].replace(/\s/g,'');
      const bytes=Buffer.from(encoded,'base64');assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
      if(pdfSha256)assert.equal(sha(bytes),pdfSha256,'captured attachment equals declared PDF');
      assert.match(message,/^Message-ID:\s*[^\r\n]+/im);
      fs.writeFileSync(rawMimePath,message,{flag:'wx',mode:0o600});
      metrics.pdfAttachments=parts.length;metrics.pdfSha256=sha(bytes);metrics.mimeSha256=sha(message);
      metrics.accepted++;socket.write('250 accepted-isolated-capture\r\n');
    }
    function pump(){
      if(busy)return;
      if(Buffer.byteLength(buffer)>48*1024*1024){metrics.failures.push('SMTP input cap');return socket.destroy();}
      if(data){const end=buffer.indexOf('\r\n.\r\n');if(end<0)return;
        const message=buffer.slice(0,end).replace(/\r\n\.\./g,'\r\n.');buffer=buffer.slice(end+5);data=false;busy=true;
        try{accept(message);}catch(e){metrics.failures.push(String(e.message).slice(0,300));socket.end('550 capture validation failed\r\n');}
        finally{recipients=[];busy=false;pump();}return;
      }
      while(buffer.includes('\r\n')){const end=buffer.indexOf('\r\n'),line=buffer.slice(0,end);buffer=buffer.slice(end+2);
        if(/^EHLO/i.test(line))socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
        else if(/^AUTH PLAIN/i.test(line))socket.write('235 fixture-only authentication\r\n');
        else if(/^MAIL FROM:/i.test(line)){if(refuseFirstMail){refuseFirstMail=false;socket.end('451 owned preaccept refusal\r\n');return;}recipients=[];socket.write('250 ok\r\n');}
        else if(/^RCPT TO:/i.test(line)){const address=/^RCPT TO:<([^>]+)>/i.exec(line)?.[1]?.toLowerCase();
          if(address!==allowedEmail||recipients.length)socket.write('550 isolated destination only\r\n');
          else{recipients.push(address);socket.write('250 ok\r\n');}}
        else if(/^DATA$/i.test(line)){data=true;socket.write('354 end with dot\r\n');pump();return;}
        else if(/^QUIT$/i.test(line)){socket.end('221 goodbye\r\n');return;}
        else if(/^RSET$/i.test(line)){recipients=[];socket.write('250 ok\r\n');}
        else socket.write('250 ok\r\n');
      }
    }
    socket.on('data',chunk=>{buffer+=chunk.toString();pump();});
  });
  await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
  return{metrics,port:server.address().port,close:async()=>{for(const socket of sockets)socket.destroy();await new Promise(ok=>server.close(ok));}};
}
module.exports={startSmtp};
