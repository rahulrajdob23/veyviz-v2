'use strict';

const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');

// Keep the exact request until the owner confirms every event. SQLite serializes
// reservations for a sender instance, including independent camera processes.
function openMeasurementOutbox(path, instance) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS sender_checkpoint (
        instance TEXT PRIMARY KEY,
        last_sequence INTEGER NOT NULL,
        pending_payload TEXT
      ) STRICT;
    `);
    const get = db.prepare('SELECT last_sequence, pending_payload FROM sender_checkpoint WHERE instance = ?');
    const put = db.prepare(`INSERT INTO sender_checkpoint VALUES (?, ?, ?)
      ON CONFLICT(instance) DO UPDATE SET last_sequence = excluded.last_sequence, pending_payload = excluded.pending_payload`);
    const clear = db.prepare('UPDATE sender_checkpoint SET pending_payload = NULL WHERE instance = ? AND pending_payload = ?');
    return {
      pending: () => get.get(instance)?.pending_payload ?? null,
      reserve(build) {
        db.exec('BEGIN IMMEDIATE');
        try {
          const previous = get.get(instance);
          assert(!previous?.pending_payload, 'PENDING_MEASUREMENT_REQUIRES_RESUME');
          const firstSequence = Math.max(Date.now(), (previous?.last_sequence ?? 0) + 1);
          const batch = build(firstSequence);
          const lastSequence = firstSequence + batch.items.length - 1;
          assert(batch.items.length && Number.isSafeInteger(lastSequence), 'INVALID_MEASUREMENT_SEQUENCE');
          const payload = JSON.stringify(batch);
          put.run(instance, lastSequence, payload);
          db.exec('COMMIT');
          return payload;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
      complete: payload => clear.run(instance, payload),
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

async function deliverMeasurement(send, payload, { retry, verifyReplay }) {
  const endpoint = 'topology/measurement-frames/v2/batch';
  const bytes = Buffer.from(payload);
  const ids = JSON.parse(payload).items.map(item => item.frame.eventId);
  const deliver = async (operation, acceptCommitted) => {
    const results = (await send(operation, endpoint, bytes)).data?.results;
    assert(results?.length === ids.length && results.every((row, index) =>
      row.eventId === ids[index] && (
        (acceptCommitted && row.outcome?.disposition === 'committed' && row.outcome.receipt?.result === 'accepted') ||
        (row.outcome?.disposition === 'duplicate-committed' && row.outcome.receipt?.result === 'duplicate')
      )), `${operation}_REQUIRED`);
    return results.filter(row => row.outcome.disposition === 'duplicate-committed').length;
  };
  const duplicates = await deliver(retry ? 'MEASUREMENT_RESUME' : 'MEASUREMENT_COMMIT', true);
  const duplicateReplay = verifyReplay ? await deliver('MEASUREMENT_REPLAY', false) : 0;
  return { eventIds: ids, committed: ids.length - duplicates, duplicates, duplicateReplay };
}

module.exports = { openMeasurementOutbox, deliverMeasurement };
