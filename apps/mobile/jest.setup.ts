// Revision R8 Step 3. index.js imports react-native-gesture-handler for the
// navigator gestures; without its jest setup, any suite mounting a navigator
// fails on the missing native module.
import 'react-native-gesture-handler/jestSetup';

jest.setTimeout(10_000);

jest.mock('@expo/vector-icons/MaterialIcons', () => {
  const React = require('react');
  const { Text } = require('react-native');
  const MaterialIcons = (props: Record<string, unknown>) =>
    React.createElement(Text, props, String(props.name ?? ''));
  MaterialIcons.glyphMap = {};
  return { __esModule: true, default: MaterialIcons };
});
