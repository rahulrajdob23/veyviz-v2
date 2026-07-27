// apps/mobile/src/redesign-v2/navigation/tabs/MoreTab.tsx
import React from 'react';

import { TabPlaceholder } from './TabPlaceholder';

// The More plan replaces this whole file body with:
//   export { default } from '../../more/MoreNavigator';
// MoreNavigator must be a DEFAULT export taking no props - it reads
// useServices() itself. A named-export-only navigator makes that re-export
// `undefined`, and this file silently stays a placeholder with every test
// still green. No other plan may edit this file.
export default function MoreTab() {
  return <TabPlaceholder name="More" />;
}
