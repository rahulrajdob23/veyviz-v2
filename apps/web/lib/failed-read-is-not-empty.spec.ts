import { readFileSync } from 'node:fs';
import path from 'node:path';

// A read that failed and a read that legitimately returned nothing are not the same thing.
// Rendering the second message for the first case is the defect class this product keeps
// shipping: the screen states, in plain words, that the operator's configuration is empty.
describe('a failed read is never rendered as a confident empty result', () => {
  const read = (...segments: string[]) =>
    readFileSync(path.join(__dirname, '..', ...segments), 'utf8');

  it('inventory analytics data separates "could not load" from "none configured"', () => {
    const source = read('app', '[locale]', 'inventory', 'page.tsx');

    expect(source).toContain('setAnalyticsFailed(true);');
    expect(source).toContain('copy.analytics.loadFailed');
    // The failure branch has to be tested before the empty branch, otherwise the empty
    // message wins and the failure message is unreachable. `lastIndexOf` skips the earlier
    // `analyticsLoading && analyticsItems.length === 0` guard, which is a different branch.
    expect(source.indexOf('analyticsFailed ? (')).toBeLessThan(
      source.lastIndexOf('analyticsItems.length === 0 ? ('),
    );
  });

  it('watchlist keeps a failed recipient lookup from accusing saved recipients', () => {
    const workspace = read('components', 'watchlist', 'watchlist-workspace.tsx');
    const sheet = read('components', 'watchlist', 'watchlist-person-editor-sheet.tsx');

    expect(workspace).toContain('setRecipientsUnavailable(true);');
    expect(workspace).toContain("t('policy.recipientsUnavailable')");
    expect(sheet).toContain("t('personPolicy.recipientsUnavailable')");
    // With no list to compare against, every saved recipient looks missing, and each one is
    // offered a Remove button. Suppress the comparison rather than invite the deletion.
    expect(workspace).toContain('const broken = recipientsUnavailable');
  });

  it('ships both messages in both locales', () => {
    for (const locale of ['en', 'ar'] as const) {
      const messages = JSON.parse(read('i18n', 'messages', `${locale}.json`));
      const workspace = messages.watchlist.workspace;
      expect(typeof workspace.policy.recipientsUnavailable).toBe('string');
      expect(typeof workspace.personPolicy.recipientsUnavailable).toBe('string');
    }

    const inventory = read('i18n', 'messages', 'inventory.ts');
    expect(inventory).toContain('loadFailed:');
  });
});
