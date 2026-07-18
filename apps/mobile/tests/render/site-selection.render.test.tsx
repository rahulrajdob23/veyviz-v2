import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { SiteSelectionScreen } from '../../src/native/screens/SiteSelectionScreen';

const noop = () => undefined;

describe('SiteSelectionScreen rendered interactions', () => {
  it('expands and collapses organizations independently without fabricating health', () => {
    const result = render(
      <SiteSelectionScreen
        northCampusExpanded
        onBack={noop}
        onEnterDashboard={noop}
        onHelp={noop}
        onNorthCampusExpandedChange={noop}
        onSearchQueryChange={noop}
        onSelectSite={noop}
        onTenantExpandedChange={noop}
        onWestRimExpandedChange={noop}
        searchQuery=""
        selectedSiteId={null}
        sites={[
          { id: 'site-a', name: 'Site A', organizationName: 'Organization A' },
          { id: 'site-b', name: 'Site B', organizationName: 'Organization B' },
        ]}
        tenantExpanded
        westRimExpanded
      />,
    );

    expect(result.getByLabelText('Select Site A')).toBeTruthy();
    expect(result.getByLabelText('Select Site B')).toBeTruthy();
    expect(result.queryByText('Operational')).toBeNull();
    expect(result.queryByText('Total Online')).toBeNull();

    fireEvent.press(result.getByLabelText('Organization A'));

    expect(result.queryByLabelText('Select Site A')).toBeNull();
    expect(result.getByLabelText('Select Site B')).toBeTruthy();
  });
});
