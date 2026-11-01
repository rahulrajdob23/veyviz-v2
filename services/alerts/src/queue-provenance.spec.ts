import { committedQueueProvenance } from './queue-provenance';

it('preserves the V1 key and marker without assigning queue meaning to a custom label', () => {
  expect(committedQueueProvenance({ type: 'ai_rule_queue_threshold' }).classification).toBe('verified_queue');
  expect(committedQueueProvenance({ type: 'open_checkout', payload: { aiRule: {
    thresholdType: 'ai_rule_queue_threshold', ruleId: 'queue', metrics: { queueDepth: 6 },
  } } })).toMatchObject({ classification: 'verified_queue', value: 6, ruleId: 'queue' });
  expect(committedQueueProvenance({ type: 'open_checkout' }).classification).toBe('unknown');
});

it('withholds V2 classification when observations do not prove the matched predicate', () => {
  expect(committedQueueProvenance({ type: 'open_checkout', ruleEpisodeOperation: 'open', payload: { aiRule: {
    thresholdType: 'ai_rule_queue_threshold', measuredEvidence: { observations: [{ queueDepth: 6 }] },
  } } })).toEqual({ version: 1, classification: 'unknown', reason: 'matched_predicate_unavailable' });
});

it('cannot use historical compatibility for a new generic event even when its body claims a queue marker', () => {
  expect(committedQueueProvenance({ type: 'ai_rule_queue_threshold', receivedAt: 10,
    payload: { aiRule: { thresholdType: 'ai_rule_queue_threshold', metrics: { queueDepth: 6 } } },
  })).toMatchObject({ classification: 'unknown', reason: 'source_classification_unverified' });
});
