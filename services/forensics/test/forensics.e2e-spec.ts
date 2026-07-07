import { describe, expect, it } from '@jest/globals';
import { aggregateForensicsStatus } from '../src/services/forensics.store';

describe('forensics e2e smoke', () => {
  it('keeps the status aggregator available', () => {
    expect(aggregateForensicsStatus(['queued', 'running'])).toBe('running');
  });
});
