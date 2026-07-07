#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('node:fs');
const { createRequire } = require('node:module');

const requireRoot = process.env.PHASE12O_AUDIT_REQUIRE_ROOT || process.cwd();
const appRequire = createRequire(`${requireRoot.replace(/[\\/]$/, '')}/package.json`);
const { firstValueFrom } = appRequire('rxjs');
const { ClientProxyFactory, Transport } = appRequire('@nestjs/microservices');

async function main() {
  const proofId = process.env.PHASE12O_ADMIN_AUDIT_PROOF_ID || `phase12o-${Date.now()}`;
  const token = readInternalToken();
  if (!token) throw new Error('internal token unavailable');

  const topologyHost = process.env.TOPOLOGY_HOST || 'topology-service';
  const topologyPort = Number(process.env.TOPOLOGY_PORT || 7001);
  const client = ClientProxyFactory.create({
    transport: Transport.TCP,
    options: { host: topologyHost, port: topologyPort },
  });

  const tenantId = process.env.PHASE12O_ADMIN_AUDIT_TENANT || 'qa-tenant-a';
  const actorId = process.env.PHASE12O_ADMIN_AUDIT_ACTOR || 'tenant-a-admin@veyviz.com';
  const action = 'admin.proof.phase12o';
  const requestId = proofId;

  try {
    const record = await firstValueFrom(
      client.send(
        { cmd: 'iam.audit.record' },
        {
          tenantId,
          requestId,
          sourceIp: 'phase12o-admin-audit-proof',
          userAgent: 'phase12o-admin-audit-proof',
          writeSource: 'phase12o-admin-audit-proof',
          body: {
            actorId,
            action,
            decision: 'allow',
            reason: 'phase-12o-safe-admin-audit-proof',
            context: {
              phase: '12O',
              proofId,
              safeSyntheticAdminAction: true,
              customerDataUsed: false,
            },
          },
          internalToken: token,
        },
      ),
    );

    const listed = await firstValueFrom(
      client.send(
        { cmd: 'iam.audit.list' },
        {
          tenantId,
          query: { limit: 25 },
          internalToken: token,
        },
      ),
    );

    const rows = Array.isArray(listed?.data) ? listed.data : [];
    const found = rows.find(
      (row) => row?.requestId === requestId && row?.actorId === actorId && row?.action === action,
    );
    process.stdout.write(
      `${JSON.stringify(
        {
          proofId,
          recordOk: Boolean(record?.ok),
          listOk: Array.isArray(listed?.data),
          listedCount: rows.length,
          found: Boolean(found),
          foundAction: found?.action || null,
          foundActorId: found?.actorId || null,
          foundDecision: found?.decision || null,
          foundWriteSource: found?.writeSource || null,
          foundHasEntryHash: Boolean(found?.entryHash),
          foundHasCreatedAt: Boolean(found?.createdAt),
          secretValuesPrinted: false,
          tokensPrinted: false,
          cookiesPrinted: false,
          storageStatesCommitted: false,
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await client.close();
  }
}

function readInternalToken() {
  const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
  if (tokenFile?.trim()) {
    return fs.readFileSync(tokenFile.trim(), 'utf8').trim();
  }
  return process.env.INTERNAL_SERVICE_TOKEN?.trim() || '';
}

main().catch((error) => {
  process.stderr.write(
    `${JSON.stringify({
      errorClass: 'phase12o-admin-audit-proof-failed',
      message: error instanceof Error ? error.message : String(error),
    })}\n`,
  );
  process.exit(1);
});
