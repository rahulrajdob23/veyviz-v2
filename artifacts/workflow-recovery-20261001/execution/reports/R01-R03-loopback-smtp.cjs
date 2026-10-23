'use strict';
const net=require('node:net'),mongoose=require('mongoose'),assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto');
const sha=x=>createHash('sha256').update(x).digest('hex');
async function startSmtp(connection,tenantId,allowedEmail) {
 
 const effectSchema=new mongoose.Schema({key:String,tenantId:String,sourceId:String,pdfSha256:String,providerMessageId:String,destination:String,mimeSha256:String},{versionKey:false});
 const m={get runs(){return connection.models.GenerationRuns;},effects:connection.model('JoinedSmtpEffects',effectSchema,'fixture_smtp_effects')},sockets=new Set(),rejectOnce=new Set();
  await m.effects.createIndexes();
  const metrics = { connections: 0, messages: 0, accepted: 0, rejected: 0, cap: 1, submissions: [], failures: [] };
  const server = net.createServer(socket => {
    if (++metrics.connections > 4 || sockets.size >= 4) return socket.end('421 fixture connection cap\r\n');
    sockets.add(socket); socket.once('close', () => sockets.delete(socket)); socket.on('error', () => {});
    socket.setTimeout(15000, () => socket.destroy()); socket.write('220 localhost recipient fixture\r\n');
    let buffer = '', data = false, busy = false, recipients = [];
    async function accept(message) {
      assert.equal(recipients.length, 1); const destination = recipients[0]; assert.equal(destination,allowedEmail);
      assert.match(destination, /@fixture\.invalid$/);
      assert.ok(++metrics.messages <= metrics.cap, 'SMTP message cap exceeded');
      const part = message.split(/\r\n--[^\r\n]+\r\n/).find(value => /Content-Type:\s*application\/pdf/i.test(value));
      assert.ok(part, 'Real SMTP MIME must contain the actual report PDF attachment');
      const encoded = part.slice(part.indexOf('\r\n\r\n') + 4).split(/\r\n--/)[0].replace(/\s/g, '');
      const bytes = Buffer.from(encoded, 'base64'), pdfSha256 = sha(bytes);
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
      const rows = await m.runs.find({ tenantId,'artifact.sha256': pdfSha256 }).lean().exec();
      assert.equal(rows.length, 1, 'SMTP receives the committed actual owner PDF, not a fabricated attachment');
      metrics.submissions.push({ destination, tenantId: rows[0].tenantId, sourceId: rows[0].reportRunId, pdfSha256 });
      if (rejectOnce.delete(destination)) { metrics.rejected++; socket.write('451 fixture temporary outage before acceptance\r\n'); return; }
      const providerMessageId = /^Message-ID:\s*([^\r\n]+)/im.exec(message)?.[1]; assert.ok(providerMessageId);
      await m.effects.create({ key: randomUUID(), tenantId: rows[0].tenantId, sourceId: rows[0].reportRunId,
        pdfSha256, providerMessageId, destination, mimeSha256: sha(message) });
      metrics.accepted++; socket.write('250 accepted-loopback-fixture\r\n');
    }
    function pump() {
      if (busy) return;
      if (Buffer.byteLength(buffer) > 512 * 1024) { metrics.failures.push('SMTP input byte cap exceeded'); return socket.destroy(); }
      if (data) {
        const end = buffer.indexOf('\r\n.\r\n'); if (end < 0) return;
        const message = buffer.slice(0, end).replace(/\r\n\.\./g, '\r\n.'); buffer = buffer.slice(end + 5); data = false; busy = true;
        accept(message).catch(error => { metrics.failures.push(String(error.message).slice(0, 300)); socket.end('550 fixture validation failed\r\n'); })
          .finally(() => { recipients = []; busy = false; pump(); }); return;
      }
      while (buffer.includes('\r\n')) {
        const end = buffer.indexOf('\r\n'), line = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        if (/^EHLO/i.test(line)) socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH PLAIN/i.test(line)) socket.write('235 authenticated-local-fixture\r\n'); // Never log AUTH data.
        else if (/^MAIL FROM:/i.test(line)) { recipients = []; socket.write('250 ok\r\n'); }
        else if (/^RCPT TO:/i.test(line)) {
          const destination = /^RCPT TO:<([^>]+)>/i.exec(line)?.[1]?.toLowerCase();
          if (!destination || !/@fixture\.invalid$/.test(destination) || recipients.length) socket.write('550 fixture destination refused\r\n');
          else { recipients.push(destination); socket.write('250 ok\r\n'); }
        } else if (/^DATA$/i.test(line)) { data = true; socket.write('354 end with dot\r\n'); pump(); return; }
        else if (/^QUIT$/i.test(line)) { socket.end('221 goodbye\r\n'); return; }
        else if (/^RSET$/i.test(line)) { recipients = []; socket.write('250 ok\r\n'); }
        else socket.write('250 ok\r\n');
      }
    }
    socket.on('data', chunk => { buffer += chunk.toString(); pump(); });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { metrics, rejectOnce, port: server.address().port,
    close: async () => { for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); } };
}
module.exports={startSmtp};
