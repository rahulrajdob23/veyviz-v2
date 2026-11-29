import { createHash } from 'node:crypto';
import { createServer, TLSSocket, type TlsOptions } from 'node:tls';
import { Aedes } from 'aedes';
import {
  AiClientMqttGrantSchema,
  AiClientMqttPeerSchema,
  AiClientWakeSchema,
  AI_WAKE_MAX_BYTES,
  aiClientDeliveryTopic,
  type AiClientMqttPeer,
} from '@veyviz/contracts';

type Session = { peer: AiClientMqttPeer; socket: TLSSocket; topics: Set<string>; expiresAt: number };

export async function createAiClientMqtt(
  credentials: Pick<TlsOptions, 'key' | 'cert' | 'ca'>,
  resolveGrant: (peer: AiClientMqttPeer) => Promise<unknown>,
  recheckMs: number,
) {
  if (!credentials.key || !credentials.cert || !credentials.ca) throw new Error('AI MQTT mTLS credentials are required');
  if (!Number.isSafeInteger(recheckMs) || recheckMs <= 0) throw new Error('AI MQTT authorization interval is required');
  const sessions = new Map<string, Session>();
  const broker = await Aedes.createBroker({
    preConnect: (_client, packet, done) => done(null, packet.protocolVersion === 4 && packet.clean === true && !packet.will),
    authenticate: (client, username, password, done) => {
      if (username !== undefined || password !== undefined || !(client.conn instanceof TLSSocket)) {
        done(null, false);
        return;
      }
      const socket = client.conn;
      void authenticate(socket, client.id).then((success) => done(null, success), () => done(null, false));
    },
    authorizeSubscribe: (client, subscription, done) => {
      const session = sessions.get(client.id);
      done(null, session?.socket === client.conn && session.expiresAt > Date.now() && session.topics.has(subscription.topic)
        ? { ...subscription, qos: subscription.qos === 0 ? 0 : 1 }
        : null);
    },
    authorizePublish: (client, _packet, done) => done(client ? new Error('AI MQTT clients may only subscribe') : null),
    authorizeForward: (client, packet) => {
      const session = sessions.get(client.id);
      return session?.socket === client.conn && session.expiresAt > Date.now() && session.topics.has(packet.topic)
        ? packet : null;
    },
  });
  const server = createServer({ ...credentials, requestCert: true, rejectUnauthorized: true, minVersion: 'TLSv1.2' }, broker.handle);

  async function readCurrent(peer: AiClientMqttPeer) {
    const grant = AiClientMqttGrantSchema.parse(await resolveGrant(peer));
    if (grant.peer.tenantId !== peer.tenantId || grant.peer.serviceClientId !== peer.serviceClientId ||
        grant.peer.certificateFingerprint !== peer.certificateFingerprint || Date.parse(grant.expiresAt) <= Date.now())
      throw new Error('AI MQTT grant is no longer current');
    return grant;
  }

  async function authenticate(socket: TLSSocket, clientId: string) {
    if (!socket.authorized || socket.destroyed) return false;
    const certificate = socket.getPeerX509Certificate();
    const match = /^URI:urn:veyviz:service-client:([^:]+):([^:]+)$/.exec(certificate?.subjectAltName ?? '');
    if (!certificate || !match) return false;
    const peer = AiClientMqttPeerSchema.parse({ tenantId: match[1], serviceClientId: match[2],
      certificateFingerprint: createHash('sha256').update(certificate.raw).digest('hex') });
    const grant = await readCurrent(peer);
    if (grant.mqttClientId !== clientId || sessions.has(clientId) || socket.destroyed) return false;
    const session = { peer, socket, topics: new Set(grant.routes.map(aiClientDeliveryTopic)), expiresAt: Date.parse(grant.expiresAt) };
    sessions.set(clientId, session);
    socket.once('close', () => { if (sessions.get(clientId) === session) sessions.delete(clientId); });
    return true;
  }

  async function recheck(clientId: string, session: Session) {
    try {
      const current = await readCurrent(session.peer);
      const topics = new Set(current.routes.map(aiClientDeliveryTopic));
      if (current.mqttClientId !== clientId || topics.size !== session.topics.size ||
          [...session.topics].some((topic) => !topics.has(topic))) throw new Error('AI MQTT route changed');
      return true;
    } catch {
      session.topics.clear();
      session.socket.destroy();
      return false;
    }
  }

  let checking = false;
  const timer = setInterval(() => {
    if (checking) return;
    checking = true;
    void Promise.all([...sessions].map(([id, session]) => recheck(id, session))).finally(() => { checking = false; });
  }, recheckMs).unref();

  return {
    server,
    async publish(raw: unknown) {
      const notice = AiClientWakeSchema.parse(raw);
      const payload = Buffer.from(JSON.stringify(notice));
      if (payload.length > AI_WAKE_MAX_BYTES || Date.parse(notice.createdAt) > Date.now() || Date.parse(notice.expiresAt) <= Date.now())
        throw new Error('Invalid AI MQTT notice size or time');
      const topic = aiClientDeliveryTopic(notice);
      await Promise.all([...sessions].filter(([, session]) => session.topics.has(topic))
        .map(([id, session]) => recheck(id, session)));
      if (Date.parse(notice.expiresAt) <= Date.now()) throw new Error('AI MQTT notice expired');
      await new Promise<void>((resolve, reject) =>
        broker.publish({ cmd: 'publish', topic, payload, qos: 1, retain: false, dup: false }, (error) =>
          error ? reject(error) : resolve()));
      return { accepted: true as const, noticeId: notice.noticeId };
    },
    async close() {
      clearInterval(timer);
      for (const session of sessions.values()) session.socket.destroy();
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
      await new Promise<void>((resolve) => broker.close(resolve));
    },
  };
}
