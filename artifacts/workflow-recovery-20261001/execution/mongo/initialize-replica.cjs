const { MongoClient } = require('mongodb');

async function main() {
  const uri = process.env.LOCAL_MONGO_URI;
  if (!uri) throw new Error('LOCAL_MONGO_URI is required');
  const address = new URL(uri);
  const directUri = `${address.protocol}//${address.host}/?directConnection=true`;
  const client = new MongoClient(directUri, { serverSelectionTimeoutMS: 3_000 });
  await client.connect();
  try {
    await client.db('admin').command({ ping: 1 });
    await client.db('admin').command({
      replSetInitiate: {
        _id: 'workflowRecoveryLocal',
        members: [{ _id: 0, host: new URL(uri).host }],
      },
    }).catch((error) => {
      if (error.codeName !== 'AlreadyInitialized') throw error;
    });
  } finally {
    await client.close();
  }

  const replica = new MongoClient(uri, { serverSelectionTimeoutMS: 1_000 });
  const deadline = Date.now() + 30_000;
  let lastError = 'primary not yet elected';
  while (Date.now() < deadline) {
    try {
      await replica.connect();
      const ping = await replica.db('admin').command({ ping: 1 });
      const status = await replica.db('admin').command({ replSetGetStatus: 1 });
      const member = status.members.find((item) => item.self);
      if (member?.stateStr === 'PRIMARY') {
        process.stdout.write(`${JSON.stringify({ pingOk: ping.ok === 1, replicaSet: status.set, selfState: member.stateStr, port: new URL(uri).port })}\n`);
        return;
      }
      lastError = `state=${member?.stateStr ?? 'unknown'}`;
    } catch (error) {
      lastError = error.name;
    } finally {
      await replica.close().catch(() => undefined);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`MongoDB did not become PRIMARY: ${lastError}`);
}

main().catch(() => {
  process.stderr.write('MongoDB ping/primary proof failed.\n');
  process.exitCode = 1;
});
