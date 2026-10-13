import React from 'react';
import { Text } from 'react-native';
import { render } from '@testing-library/react-native';

import {
  CapabilityProvider,
  useCapability,
} from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider, useScope, scopeLabel } from '../../../src/redesign-v2/state/ScopeContext';

function CapabilityProbe() {
  return <Text>{useCapability('live') ? 'live-on' : 'live-off'}</Text>;
}

function ScopeProbe() {
  const { scope } = useScope();
  return <Text>{scopeLabel(scope)}</Text>;
}

describe('v2 scope and capability bindings', () => {
  it('hides a capability the tenant was not granted', () => {
    const view = render(
      <CapabilityProvider granted={[]}>
        <CapabilityProbe />
      </CapabilityProvider>,
    );
    expect(view.getByText('live-off')).toBeTruthy();
  });

  it('shows a capability the tenant was granted', () => {
    const view = render(
      <CapabilityProvider granted={['live']}>
        <CapabilityProbe />
      </CapabilityProvider>,
    );
    expect(view.getByText('live-on')).toBeTruthy();
  });

  it('hides a capability whose own route reports denied even though it was granted', () => {
    const view = render(
      <CapabilityProvider granted={['live']} failed={{ live: 'denied' }}>
        <CapabilityProbe />
      </CapabilityProvider>,
    );
    expect(view.getByText('live-off')).toBeTruthy();
  });

  it('defaults scope to all sites, labelled in human language', () => {
    const view = render(
      <ScopeProvider>
        <ScopeProbe />
      </ScopeProvider>,
    );
    expect(view.getByText('All sites')).toBeTruthy();
  });
});
