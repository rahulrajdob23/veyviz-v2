import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const sourceUrl = new URL('./SiteSelectionScreen.tsx', import.meta.url);
const appUrl = new URL('../../../App.tsx', import.meta.url);

test('site selection renders supplied sites without fixed slot ids or a three-site cap', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /sites\.find\(\(site\) => site\.id === selectedSiteId\)/);
  assert.match(source, /group\.sites\.map\(\(site\) =>/);
  assert.match(source, /onPress=\{onSelectSite\}/);
  assert.doesNotMatch(source, /site-a01|site-b04|site-w01/);
  assert.doesNotMatch(source, /\.slice\(0,\s*3\)|SITE_SLOTS/);
});

test('site search is derived from real tenant site metadata', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  for (const field of [
    'site.id',
    'site.name',
    'site.organizationName',
    'site.buildingName',
    'site.status',
  ]) {
    assert.match(source, new RegExp(field.replace('.', '\\.')));
  }
  assert.match(source, /searchable\.includes\(term\)/);
});

test('site health never renders fabricated fixed camera totals', async () => {
  const source = await readFile(sourceUrl, 'utf8');

  assert.match(source, /typeof onlineCameraCount === 'number'/);
  assert.match(source, /typeof activeFaultCount === 'number'/);
  assert.match(source, /expandedOrganizations\[name\] \?\? sitesExpanded/);
  assert.match(source, /toggleOrganization\(group\.name\)/);
  assert.doesNotMatch(source, />Operational</);
  assert.match(
    source,
    /typeof onlineCameraCount === 'number' && typeof activeFaultCount === 'number'/,
  );
  assert.doesNotMatch(source, />1,248</);
  assert.doesNotMatch(source, />14</);
});

test('site selection keeps the dashboard action inside the dynamic viewport', async () => {
  const source = await readFile(sourceUrl, 'utf8');
  const app = await readFile(appUrl, 'utf8');

  assert.match(app, /SafeAreaProvider, SafeAreaView/);
  // The bottom edge is deliberately absent: @react-navigation/bottom-tabs already
  // adds insets.bottom itself (BottomTabBar.js:236,252), so consuming it here too
  // counted it twice - the tab bar floated a full inset above the true bottom of
  // the screen, with a strip of frame colour showing underneath it.
  assert.match(app, /<SafeAreaView\s+edges=\{\['top', 'right', 'left'\]\}/);
  assert.match(source, /<ScrollView[\s\S]*?style=\{styles\.scroll\}/);
  assert.match(source, /scroll:\s*\{\s*flex:\s*1,\s*flexShrink:\s*1\s*\}/);
  assert.match(source, /footer:\s*\{\s*flexShrink:\s*0,/);
  assert.doesNotMatch(source, /navigationBarHeight|bottomInset:\s*\d+/);
});
