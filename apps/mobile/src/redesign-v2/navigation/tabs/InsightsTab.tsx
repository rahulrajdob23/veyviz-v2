// apps/mobile/src/redesign-v2/navigation/tabs/InsightsTab.tsx
import React from 'react';

import { TabPlaceholder } from './TabPlaceholder';

// The Insights plan replaces this whole file body with:
//   export { default } from '../../insights/InsightsNavigator';
// InsightsNavigator must be a DEFAULT export taking no props - it reads
// useServices() itself. A named-export-only navigator makes that re-export
// `undefined`, and this file silently stays a placeholder with every test
// still green. No other plan may edit this file.
export default function InsightsTab() {
  return <TabPlaceholder name="Insights" />;
}
