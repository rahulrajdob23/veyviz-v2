import { render } from '@testing-library/react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React from 'react';
import { Text } from 'react-native';

// Revision R8 Step 6. Five planned suites mount a navigator; if the jest
// transform cannot handle @react-navigation this fails here, once, rather
// than five plans later.
const Stack = createNativeStackNavigator();

function Only() {
  return <Text>navigator mounted</Text>;
}

describe('react-navigation renders under jest-expo', () => {
  it('mounts a native stack and renders its screen', () => {
    const view = render(
      <NavigationContainer>
        <Stack.Navigator>
          <Stack.Screen name="Only" component={Only} />
        </Stack.Navigator>
      </NavigationContainer>,
    );

    expect(view.getByText('navigator mounted')).toBeTruthy();
  });
});
