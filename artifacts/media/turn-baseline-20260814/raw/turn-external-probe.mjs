#!/usr/bin/env node
// External TURN baseline probe — runs from OUTSIDE the cluster, so it traverses the real
// Google forwarding rule rather than being short-circuited by the cluster dataplane.
//
// Drives, over each of the three transports the deployed ICE config hands to clients:
//   1. STUN Binding  (unauthenticated)  -> proves the door reaches coturn
//   2. TURN Allocate (long-term creds)  -> proves a relay is actually handed out
//
// The credential is read from STDIN so it is never displayed. Feed it with:
//   kubectl exec ... -- sh -c '<derive user+pass>' | node turn-external-probe.mjs <ip>
// stdin format: one line "username\tpassword".
//
// node stdlib only. No dependencies.
import net from 'node:net';
import tls from 'node:tls';
import dgram from 'node:dgram';
import crypto from 'node:crypto';

const HOST = process.argv[2] || '34.47.148.169';
const SNI = process.argv[3] || 'turn-staging.veyviz.com';
const COOKIE = 0x2112a442;
const M = { BINDING_REQ: 0x0001, BINDING_OK: 0x0101, ALLOCATE_REQ: 0x0003, ALLOCATE_OK: 0x0103, ALLOCATE_ERR: 0x0113 };
const A = { MAPPED: 0x0001, USERNAME: 0x0006, MSG_INTEGRITY: 0x0008, ERROR_CODE: 0x0009, REALM: 0x0014, NONCE: 0x0015, XOR_RELAYED: 0x0016, REQ_TRANSPORT: 0x0019, XOR_MAPPED: 0x0020, LIFETIME: 0x000d };

const pad4 = (n) => (n + 3) & ~3;

function encode(type, txn, attrs, key) {
  let body = Buffer.alloc(0);
  for (const [t, v] of attrs) {
    const h = Buffer.alloc(4);
    h.writeUInt16BE(t, 0);
    h.writeUInt16BE(v.length, 2);
    body = Buffer.concat([body, h, v, Buffer.alloc(pad4(v.length) - v.length)]);
  }
  const hdr = Buffer.alloc(20);
  hdr.writeUInt16BE(type, 0);
  hdr.writeUInt32BE(COOKIE, 4);
  txn.copy(hdr, 8);
  if (!key) {
    hdr.writeUInt16BE(body.length, 2);
    return Buffer.concat([hdr, body]);
  }
  // MESSAGE-INTEGRITY is computed over the message with the length field already
  // counting the 24-byte MI attribute that does not exist yet. RFC 5389 s15.4.
  hdr.writeUInt16BE(body.length + 24, 2);
  const mac = crypto.createHmac('sha1', key).update(Buffer.concat([hdr, body])).digest();
  const mh = Buffer.alloc(4);
  mh.writeUInt16BE(A.MSG_INTEGRITY, 0);
  mh.writeUInt16BE(20, 2);
  return Buffer.concat([hdr, body, mh, mac]);
}

function decode(buf) {
  const type = buf.readUInt16BE(0);
  const len = buf.readUInt16BE(2);
  const attrs = {};
  let o = 20;
  while (o + 4 <= 20 + len) {
    const t = buf.readUInt16BE(o);
    const l = buf.readUInt16BE(o + 2);
    attrs[t] = buf.subarray(o + 4, o + 4 + l);
    o += 4 + pad4(l);
  }
  return { type, attrs };
}

function xorAddr(v, txn) {
  if (!v) return null;
  const fam = v.readUInt8(1);
  const port = v.readUInt16BE(2) ^ (COOKIE >>> 16);
  if (fam !== 0x01) return `<ipv6> :${port}`;
  const ip = [];
  const ck = Buffer.alloc(4);
  ck.writeUInt32BE(COOKIE, 0);
  for (let i = 0; i < 4; i++) ip.push(v.readUInt8(4 + i) ^ ck.readUInt8(i));
  return `${ip.join('.')}:${port}`;
}

const key = (u, r, p) => crypto.createHash('md5').update(`${u}:${r}:${p}`).digest();
const txn = () => crypto.randomBytes(12);
const transportUdp = () => Buffer.from([17, 0, 0, 0]);

// ---- transports -------------------------------------------------------------
function tcpish(secure, port) {
  return () =>
    new Promise((res, rej) => {
      const t0 = Date.now();
      const opts = { host: HOST, port, servername: SNI, rejectUnauthorized: false };
      const sock = secure ? tls.connect(opts) : net.connect(opts);
      const ev = secure ? 'secureConnect' : 'connect';
      let buf = Buffer.alloc(0);
      let waiter = null;
      sock.on('error', rej);
      sock.setTimeout(12000, () => { sock.destroy(); rej(new Error('timeout')); });
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        while (buf.length >= 20) {
          const need = 20 + pad4(buf.readUInt16BE(2));
          if (buf.length < need) break;
          const msg = buf.subarray(0, need);
          buf = buf.subarray(need);
          if (waiter) { const w = waiter; waiter = null; w(msg); }
        }
      });
      sock.on(ev, () => {
        const peerCert = secure ? sock.getPeerCertificate() : null;
        res({
          connectMs: Date.now() - t0,
          tls: secure ? { protocol: sock.getProtocol(), cipher: sock.getCipher()?.name, subject: peerCert?.subject, issuer: peerCert?.issuer, altNames: peerCert?.subjectaltname, validTo: peerCert?.valid_to, authorized: sock.authorized, authorizationError: String(sock.authorizationError || '') } : null,
          send: (m) => new Promise((r2, j2) => { waiter = r2; sock.write(m); setTimeout(() => j2(new Error('no reply in 8s')), 8000); }),
          close: () => sock.destroy(),
        });
      });
    });
}

function udp(port) {
  return () =>
    new Promise((res) => {
      const t0 = Date.now();
      const sock = dgram.createSocket('udp4');
      let waiter = null;
      sock.on('message', (m) => { if (waiter) { const w = waiter; waiter = null; w(m); } });
      res({
        connectMs: Date.now() - t0,
        tls: null,
        send: (m) => new Promise((r2, j2) => { waiter = r2; sock.send(m, port, HOST); setTimeout(() => j2(new Error('no reply in 8s')), 8000); }),
        close: () => sock.close(),
      });
    });
}

// ---- the actual proof -------------------------------------------------------
async function probe(label, open, cred) {
  const out = { label, binding: null, allocate: null, tls: null, error: null };
  let c;
  try {
    c = await open();
    out.connectMs = c.connectMs;
    out.tls = c.tls;

    let t = txn();
    let r = decode(await c.send(encode(M.BINDING_REQ, t, [])));
    out.binding = r.type === M.BINDING_OK
      ? { ok: true, reflexive: xorAddr(r.attrs[A.XOR_MAPPED], t) }
      : { ok: false, type: '0x' + r.type.toString(16) };

    if (!cred) { out.allocate = { ok: false, skipped: 'no credential supplied' }; return out; }

    // Allocate #1 — unauthenticated, expected 401 carrying REALM + NONCE.
    t = txn();
    const t1 = Date.now();
    r = decode(await c.send(encode(M.ALLOCATE_REQ, t, [[A.REQ_TRANSPORT, transportUdp()]])));
    const code = r.attrs[A.ERROR_CODE] ? r.attrs[A.ERROR_CODE].readUInt8(2) * 100 + r.attrs[A.ERROR_CODE].readUInt8(3) : null;
    const realm = r.attrs[A.REALM]?.toString();
    const nonce = r.attrs[A.NONCE];
    out.challenge = { type: '0x' + r.type.toString(16), code, realm, noncePresent: Boolean(nonce) };
    if (!realm || !nonce) { out.allocate = { ok: false, why: 'no challenge returned' }; return out; }

    // Allocate #2 — authenticated with the credential the signaling service mints.
    t = txn();
    const attrs = [
      [A.REQ_TRANSPORT, transportUdp()],
      [A.USERNAME, Buffer.from(cred.user)],
      [A.REALM, Buffer.from(realm)],
      [A.NONCE, nonce],
    ];
    r = decode(await c.send(encode(M.ALLOCATE_REQ, t, attrs, key(cred.user, realm, cred.pass))));
    if (r.type === M.ALLOCATE_OK) {
      out.allocate = {
        ok: true,
        relayed: xorAddr(r.attrs[A.XOR_RELAYED], t),
        mapped: xorAddr(r.attrs[A.XOR_MAPPED], t),
        lifetimeSec: r.attrs[A.LIFETIME]?.readUInt32BE(0),
        roundTripMs: Date.now() - t1,
      };
    } else {
      const ec = r.attrs[A.ERROR_CODE];
      out.allocate = { ok: false, type: '0x' + r.type.toString(16), code: ec ? ec.readUInt8(2) * 100 + ec.readUInt8(3) : null, reason: ec ? ec.subarray(4).toString() : null };
    }
  } catch (e) {
    out.error = String(e.message || e);
  } finally {
    try { c?.close(); } catch { /* already gone */ }
  }
  return out;
}

const stdin = await new Promise((r) => { let s = ''; if (process.stdin.isTTY) return r(''); process.stdin.setEncoding('utf8'); process.stdin.on('data', (d) => (s += d)); process.stdin.on('end', () => r(s)); });
const line = stdin.split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
const [user, pass] = line.split('\t');
const cred = user && pass ? { user, pass } : null;

const results = {
  measuredAt: new Date().toISOString(),
  from: 'operator workstation (outside the cluster) — traverses the real Google forwarding rule',
  target: HOST,
  sni: SNI,
  credentialSupplied: Boolean(cred),
  credentialUser: cred ? cred.user : null, // "<epoch>:signaling" — an identifier, not a secret
  probes: [],
};
results.probes.push(await probe('UDP 3478  (turn-udp door, ICE turn:...?transport=udp + stun:)', udp(3478), cred));
results.probes.push(await probe('TCP 3478  (turn-tcp door, ICE turn:...?transport=tcp)', tcpish(false, 3478), cred));
results.probes.push(await probe('TLS 5349  (turn-tcp door, ICE turns:...?transport=tcp)', tcpish(true, 5349), cred));
results.probes.push(await probe('TCP 8555  (machine-ingress door — control, expect no STUN)', tcpish(false, 8555), null));
console.log(JSON.stringify(results, null, 2));
