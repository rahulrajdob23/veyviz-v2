// Initialize React Native's platform globals before Expo's WinterCG patches.
// This is explicit because pnpm workspace serialization can omit Metro pre-modules.
import 'react-native';
// Must precede any navigator or screen import, or React Navigation's gestures
// are registered against a handler root that does not exist yet. It sits after
// 'react-native' so the platform-globals ordering above still holds.
import 'react-native-gesture-handler';
import { registerRootComponent } from 'expo';
import { LogBox } from 'react-native';

import App from './App';

if (__DEV__) {
  // Keep routine development notices from covering the phone's navigation buttons.
  LogBox.ignoreLogs(['The app is running using the Legacy Architecture.', 'StatusBarModule:', 'Veyviz video startup target missed', 'The `allowsFullscreen` prop is deprecated']);
}

registerRootComponent(App);
