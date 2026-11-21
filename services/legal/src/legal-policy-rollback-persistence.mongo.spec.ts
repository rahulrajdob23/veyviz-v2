import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { createConnection, type ClientSession } from 'mongoose';
import { LEGAL_DOCUMENT_TYPES, LegalService, type LegalDocumentType } from './legal.service';
import { hashLegalPolicyBundle, LEGAL_POLICY_ACTIVATION_COLLECTION, LegalPolicyActivation } from './legal-policy-activation';
import { LegalAcceptanceEntity, LegalAcceptanceSchema } from './models/legal-acceptance.model';
import { LegalDocumentEntity, LegalDocumentSchema } from './models/legal-document.model';

const mongo = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
const installedFixture = process.env.LEGAL_INSTALLED_OWNER_FIXTURE_MODULE;
const now = new Date('2026-11-19T00:00:00.000Z');
const previousVersion = '2026-05-03';
const candidateVersion = '2026-11-18';
const historicalActor = { tenantId: 'disposable-tenant', principalType: 'user', principalId: 'prior-user' } as const;
const previousBundle = {
  version: previousVersion,
  documentHashes: {
    terms_and_conditions: '0c41141dc62abc6efa7040a7fcad06a68049255a8fe2d0587e688cb5933c32fb',
    privacy_policy: '1d9764c56ffafc5c4690a37c088d81c98f88a80de3cc54810145f8b58ebd1742',
    ai_acceptable_use_policy: '9cae1d20bb259c86efea0c8498faf49d5199d105dba1c6b87b46c4c5f676bd31',
  },
};
const revisedBundle = {
  version: candidateVersion,
  documentHashes: {
    terms_and_conditions: '8bb13769cf0a77ee2ea8707d5445db8922dea7287a21df47a5a36cf8ee7c860f',
    privacy_policy: 'fad039527249b8588eba7c24e33f7b717c15043fb61a07c80406bd8dd8696d6c',
    ai_acceptable_use_policy: '39f309cf90f826ff7edeac0b91eca9b671c5b9197db3887f679e8780263ed126',
  },
};
const previousBundleHash = 'ef69296acdd01e1662fa62a79c46f5895afa7d451d948a3b523217b7dcdb5a4c';
const revisedBundleHash = '7d0e2d26f2e8a13e7b7caaed0403ca74c72791ff43c05d334439163efa3f65f3';

test('flag-off Legal reads keep the exact installed policy and never activate the revised bundle', {
  skip: !mongo || !installedFixture,
  timeout: 30_000,
}, async () => {
  const { LegalService: PreviouslyInstalled } = require(installedFixture!) as { LegalService: typeof LegalService };
  const connection = await createConnection(mongo!, {
    dbName: `legal_policy_rollback_${randomUUID().replaceAll('-', '')}`,
  }).asPromise();
  try {
    const documents = connection.model(LegalDocumentEntity.name, LegalDocumentSchema);
    const acceptances = connection.model(LegalAcceptanceEntity.name, LegalAcceptanceSchema);
    await Promise.all([documents.init(), acceptances.init()]);
    const installed = new PreviouslyInstalled(documents, acceptances);
    const nextOwner = new LegalService(documents, acceptances);
    const controlled = new LegalService(documents, acceptances, new LegalPolicyActivation(documents));

    const previous = await installed.getCurrentRequiredDocuments('en', now);
    assert.deepEqual(previous.data.map(({ documentType, version, documentHash }) => [documentType, version, documentHash]),
      LEGAL_DOCUMENT_TYPES.map((type) => [type, previousVersion, previousBundle.documentHashes[type]]));
    await acceptances.insertMany(previous.data.map((row) => ({
      ...historicalActor, documentType: row.documentType, documentVersion: row.version,
      documentHash: row.documentHash, acceptedAt: now,
    })));
    const audit = () => acceptances.find().sort({ _id: 1 }).lean().exec();
    const retained = await audit();
    assert.equal(retained.length, 3);
    assert.deepEqual(await nextOwner.getCurrentRequiredDocuments('en', now), previous);
    assert.equal((await nextOwner.getUserAcceptanceStatus(historicalActor, 'en', now)).productAccessAllowed, true);
    await assert.rejects(nextOwner.prepareRevisedPolicyBundle(revisedBundleHash), ServiceUnavailableException);
    assert.equal(await documents.countDocuments({ version: candidateVersion }), 0);

    assert.deepEqual(await controlled.prepareRevisedPolicyBundle(revisedBundleHash), revisedBundle);
    const flags = await documents.updateMany({ version: candidateVersion }, { $set: { active: true } }).exec();
    assert.equal(flags.modifiedCount, 3);
    assert.deepEqual(await nextOwner.getCurrentRequiredDocuments('en', now), previous);
    assert.equal((await nextOwner.getUserAcceptanceStatus(historicalActor, 'en', now)).productAccessAllowed, true);
    assert.equal(await documents.countDocuments({ version: candidateVersion, active: true }), 3);
    await assert.rejects(controlled.prepareRevisedPolicyBundle(revisedBundleHash), ConflictException);
    assert.deepEqual(await audit(), retained);
  } finally {
    try {
      await connection.dropDatabase();
    } finally {
      await connection.close();
    }
  }
});

test('legal acknowledgement binds the displayed bundle at commit and preserves legacy acceptance when disabled', {
  skip: !mongo,
  timeout: 30_000,
}, async () => {
  const connection = await createConnection(mongo!, {
    dbName: `legal_policy_ack_${randomUUID().replaceAll('-', '')}`,
    monitorCommands: true,
  }).asPromise();
  try {
    const documents = connection.model(LegalDocumentEntity.name, LegalDocumentSchema);
    const acceptances = connection.model(LegalAcceptanceEntity.name, LegalAcceptanceSchema);
    await Promise.all([documents.init(), acceptances.init()]);
    const legacy = new LegalService(documents, acceptances);
    const stage = async (version: string) => {
      const rows = LEGAL_DOCUMENT_TYPES.map((documentType) => {
        const content = `Disposable ${documentType} ${version}`;
        return {
          documentType, version, locale: 'en', title: content, content,
          documentHash: legacy.hashLegalContent(content), effectiveDate: now,
          requiredForProductAccess: true, active: false,
        };
      });
      await documents.insertMany(rows);
      return {
        version,
        documentHashes: Object.fromEntries(rows.map((row) => [row.documentType, row.documentHash])) as
          Record<LegalDocumentType, string>,
      };
    };
    const before = await stage('fixture-before');
    const after = await stage('fixture-after');
    const initial = { generation: 1, bundleHash: hashLegalPolicyBundle('en', before) };
    const pointers = await connection.db!.createCollection<{ _id: string } & typeof initial & { bundle: typeof before }>(
      LEGAL_POLICY_ACTIVATION_COLLECTION,
    );
    await pointers.insertOne({ _id: 'en', ...initial, bundle: before });
    const store = new LegalPolicyActivation(documents);
    const owner = new LegalService(documents, acceptances, store);

    const displayed = await owner.getCurrentRequiredDocuments('en', now);
    assert.deepEqual(displayed.policyPresentation, { locale: 'en', ...initial, ...before });
    const latest = await store.compareAndSet('en', initial, after, now);
    await assert.rejects(owner.acceptRequiredDocuments({
      ...historicalActor, policyPresentation: displayed.policyPresentation,
    }, 'en', now), (error: unknown) => {
      assert.ok(error instanceof ConflictException);
      assert.equal(error.getStatus(), 409);
      assert.deepEqual(error.getResponse(), {
        code: 'legal_policy_presentation_stale', message: 'The displayed legal policy changed. Reload before accepting.',
      });
      return true;
    });
    assert.equal(await acceptances.countDocuments(), 0);

    const status = await owner.getUserAcceptanceStatus(historicalActor, 'en', now);
    const presentation = status.policyPresentation;
    assert.ok(presentation);
    assert.deepEqual(presentation, { locale: 'en', ...latest, ...after });
    for (const invalid of [
      { ...presentation, locale: 'fr' },
      { ...presentation, version: before.version },
      { ...presentation, documentHashes: { ...after.documentHashes, privacy_policy: '0'.repeat(64) } },
    ]) {
      await assert.rejects(owner.acceptRequiredDocuments({
        ...historicalActor, policyPresentation: invalid,
      }, 'en', now), BadRequestException);
    }

    function barrier() {
      let release!: () => void;
      const wait = new Promise<void>((resolve) => { release = resolve; });
      return { wait, release };
    }
    const written = barrier();
    const permitCommit = barrier();
    const competing = barrier();
    class PausedAcceptance extends LegalPolicyActivation {
      override withCurrentPresentation(
        locale: string, requested: unknown, at: Date,
        write: (rows: LegalDocumentEntity[], session: ClientSession) => Promise<void>,
      ): Promise<void> {
        return super.withCurrentPresentation(locale, requested, at, async (rows, session) => {
          await write(rows, session);
          written.release();
          await permitCommit.wait;
        });
      }
    }
    const pausedOwner = new LegalService(documents, acceptances, new PausedAcceptance(documents));
    const accepting = pausedOwner.acceptRequiredDocuments({ ...historicalActor, policyPresentation: presentation }, 'en', now);
    await Promise.race([written.wait, accepting.then(() => assert.fail('Acceptance committed without entering the fence.'))]);
    const client = connection.getClient();
    const observer = ({ commandName, command }: { commandName: string; command: Record<string, unknown> }) => {
      if (commandName === 'update' && command.update === LEGAL_POLICY_ACTIVATION_COLLECTION) competing.release();
    };
    client.on('commandStarted', observer);
    const changing = store.compareAndSet('en', latest, before, now);
    try {
      await Promise.race([competing.wait, changing.then(() => assert.fail('Activation did not attempt its CAS.'))]);
      assert.equal(await acceptances.countDocuments(), 0);
    } finally {
      client.off('commandStarted', observer);
      permitCommit.release();
      await Promise.all([accepting, changing]);
    }
    assert.equal((await changing).generation, 3);
    const committed = await acceptances.find({ principalId: historicalActor.principalId }).lean().exec();
    assert.equal(committed.length, LEGAL_DOCUMENT_TYPES.length);
    assert.ok(committed.every((row) => row.documentVersion === after.version &&
      row.documentHash === after.documentHashes[row.documentType as LegalDocumentType]));
    assert.equal((await owner.getUserAcceptanceStatus(historicalActor, 'en', now)).productAccessAllowed, false);
    await assert.rejects(owner.acceptRequiredDocuments({ ...historicalActor, policyPresentation: presentation }, 'en', now), ConflictException);
    assert.equal(await acceptances.countDocuments(), committed.length);

    const oldClient = await legacy.acceptRequiredDocuments({ ...historicalActor, principalId: 'legacy-client' }, 'en', now);
    assert.equal(oldClient.productAccessAllowed, true);
    assert.equal('policyPresentation' in oldClient, false);
  } finally {
    try {
      await connection.dropDatabase();
    } finally {
      await connection.close();
    }
  }
});

test('legal policy pointer prevents reseeding, rejects stale activation, and restores exact prior history', {
  skip: !mongo || !installedFixture,
  timeout: 30_000,
}, async () => {
  const { LegalService: PreviouslyInstalled } = require(installedFixture!) as { LegalService: typeof LegalService };
  const connection = await createConnection(mongo!, {
    dbName: `legal_policy_pointer_${randomUUID().replaceAll('-', '')}`,
  }).asPromise();
  try {
    const documents = connection.model(LegalDocumentEntity.name, LegalDocumentSchema);
    const acceptances = connection.model(LegalAcceptanceEntity.name, LegalAcceptanceSchema);
    await Promise.all([documents.init(), acceptances.init()]);
    const installed = new PreviouslyInstalled(documents, acceptances);
    const legacy = new LegalService(documents, acceptances);
    const store = new LegalPolicyActivation(documents);
    const controlled = new LegalService(documents, acceptances, store);
    await assert.rejects(controlled.getCurrentRequiredDocuments('en', now), ServiceUnavailableException);
    assert.equal(await documents.countDocuments(), 0);

    const previousRows = (await installed.getCurrentRequiredDocuments('en', now)).data;
    function bundle(rows: typeof previousRows, version: string) {
      assert.equal(rows.length, LEGAL_DOCUMENT_TYPES.length);
      assert.ok(rows.every((row) => row.version === version));
      return {
        version,
        documentHashes: Object.fromEntries(rows.map((row) => [row.documentType, row.documentHash])) as
          Record<LegalDocumentType, string>,
      };
    }
    const previous = bundle(previousRows, previousVersion);
    assert.deepEqual(previous, previousBundle);
    assert.equal(hashLegalPolicyBundle('en', previous), previousBundleHash);
    const initial = { generation: 1, bundleHash: previousBundleHash };
    const pointers = await connection.db!.createCollection<{ _id: string } & typeof initial & { bundle: typeof previous }>(
      LEGAL_POLICY_ACTIVATION_COLLECTION,
    );
    await pointers.insertOne({ _id: 'en', ...initial, bundle: previous });
    assert.deepEqual((await controlled.getCurrentRequiredDocuments('en', now)).data, previousRows);
    assert.equal(await documents.countDocuments({ version: candidateVersion }), 0);

    await assert.rejects(controlled.prepareRevisedPolicyBundle('0'.repeat(64)), ConflictException);
    assert.equal(await documents.countDocuments({ version: candidateVersion }), 0);
    const candidate = await controlled.prepareRevisedPolicyBundle(revisedBundleHash);
    assert.deepEqual(candidate, revisedBundle);
    const stagedRows = await documents.find({ version: candidateVersion }).sort({ documentType: 1 }).lean().exec();
    assert.equal(stagedRows.length, 3);
    assert.ok(stagedRows.every((row) => row.active === false));
    await controlled.prepareRevisedPolicyBundle(revisedBundleHash);
    assert.deepEqual(await documents.find({ version: candidateVersion }).sort({ documentType: 1 }).lean().exec(), stagedRows);
    assert.deepEqual((await controlled.getCurrentRequiredDocuments('en', now)).data, previousRows);
    await acceptances.insertMany(previousRows.map((row) => ({
      ...historicalActor, documentType: row.documentType, documentVersion: row.version,
      documentHash: row.documentHash, acceptedAt: now,
    })));
    const history = () => acceptances.find().sort({ _id: 1 }).lean().exec();
    const priorAcceptances = await history();
    await assert.rejects(store.compareAndSet('en', initial, {
      ...candidate, documentHashes: { ...candidate.documentHashes, privacy_policy: '0'.repeat(64) },
    }, now), ServiceUnavailableException);

    const race = await Promise.allSettled([
      store.compareAndSet('en', initial, candidate, now),
      store.compareAndSet('en', initial, candidate, now),
    ]);
    const [winner] = race.filter((r) => r.status === 'fulfilled');
    const losers = race.filter((r) => r.status === 'rejected');
    assert.equal(losers.length, 1);
    assert.ok(losers[0].reason instanceof ConflictException);
    assert.deepEqual(winner.value, { generation: 2, bundleHash: revisedBundleHash });
    const candidateRows = (await controlled.getCurrentRequiredDocuments('en', now)).data;
    assert.deepEqual(bundle(candidateRows, candidateVersion), revisedBundle);
    assert.equal((await controlled.getUserAcceptanceStatus(historicalActor, 'en', now)).productAccessAllowed, false);
    assert.deepEqual(await history(), priorAcceptances);
    await acceptances.insertMany(candidateRows.map((row) => ({
      ...historicalActor, documentType: row.documentType, documentVersion: row.version,
      documentHash: row.documentHash, acceptedAt: now,
    })));
    const retained = await history();
    assert.equal(retained.length, 6);
    assert.equal((await controlled.getUserAcceptanceStatus(historicalActor, 'en', now)).productAccessAllowed, true);
    await assert.rejects(controlled.acceptRequiredDocuments(historicalActor, 'en', now), ServiceUnavailableException);

    const recovered = await store.compareAndSet('en', winner.value, previous, now);
    assert.deepEqual(recovered, { ...initial, generation: 3 });
    await assert.rejects(store.compareAndSet('en', initial, candidate, now), ConflictException);
    assert.deepEqual((await legacy.getCurrentRequiredDocuments('en', now)).data, previousRows);
    assert.deepEqual((await controlled.getCurrentRequiredDocuments('en', now)).data, previousRows);
    assert.equal((await controlled.getUserAcceptanceStatus(historicalActor, 'en', now)).productAccessAllowed, true);
    await documents.updateOne({ version: previousVersion, documentType: 'privacy_policy' }, { $set: { content: 'fixture tamper' } });
    await assert.rejects(controlled.getCurrentRequiredDocuments('en', now), ServiceUnavailableException);
    assert.deepEqual(await history(), retained);
  } finally {
    try {
      await connection.dropDatabase();
    } finally {
      await connection.close();
    }
  }
});
