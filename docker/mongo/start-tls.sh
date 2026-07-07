#!/bin/sh
set -eu

REPLICA_SET_NAME="${MONGO_REPLICA_SET_NAME:-rs0}"

mkdir -p /tmp/mongo-tls
cp /run/internal-http-pki/internal-http-ca.crt /tmp/mongo-tls/ca.crt
cp /run/internal-http-pki/mongo.pem /tmp/mongo-tls/mongo.pem
chmod 600 /tmp/mongo-tls/mongo.pem
chmod 644 /tmp/mongo-tls/ca.crt

mongod \
  --wiredTigerCacheSizeGB 0.75 \
  --bind_ip_all \
  --replSet "$REPLICA_SET_NAME" \
  --tlsMode requireTLS \
  --tlsAllowConnectionsWithoutCertificates \
  --tlsCAFile /tmp/mongo-tls/ca.crt \
  --tlsCertificateKeyFile /tmp/mongo-tls/mongo.pem &

MONGOD_PID=$!

cleanup() {
  kill "$MONGOD_PID" 2>/dev/null || true
  wait "$MONGOD_PID" 2>/dev/null || true
}

trap cleanup INT TERM

until mongosh \
  --tls \
  --tlsCAFile /tmp/mongo-tls/ca.crt \
  --quiet \
  --eval "db.adminCommand({ ping: 1 })" >/dev/null 2>&1; do
  sleep 1
done

mongosh \
  --tls \
  --tlsCAFile /tmp/mongo-tls/ca.crt \
  --quiet \
  --eval "
    const config = {
      _id: '$REPLICA_SET_NAME',
      members: [{ _id: 0, host: 'mongo:27017' }],
    };
    try {
      const status = rs.status();
      if (status.ok !== 1) {
        throw new Error('replica set not ready');
      }
    } catch (error) {
      try {
        rs.initiate(config);
      } catch (inner) {
        const message = String(inner?.message || inner);
        if (!message.includes('already initialized')) {
          throw inner;
        }
      }
    }
  " >/dev/null

until mongosh \
  --tls \
  --tlsCAFile /tmp/mongo-tls/ca.crt \
  --quiet \
  --eval "try { quit(rs.status().ok === 1 ? 0 : 1); } catch (error) { quit(1); }" >/dev/null 2>&1; do
  sleep 1
done

wait "$MONGOD_PID"
