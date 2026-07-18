jest.setTimeout(10_000);

jest.mock('@expo/vector-icons/MaterialIcons', () => {
  const React = require('react');
  const { Text } = require('react-native');
  const MaterialIcons = (props: Record<string, unknown>) =>
    React.createElement(Text, props, String(props.name ?? ''));
  MaterialIcons.glyphMap = {};
  return { __esModule: true, default: MaterialIcons };
});
