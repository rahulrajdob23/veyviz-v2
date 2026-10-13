// Initialize React Native's platform globals before Expo's WinterCG patches.
// This is explicit because pnpm workspace serialization can omit Metro pre-modules.
import 'react-native';
// Must precede any navigator or screen import, or React Navigation's gestures
// are registered against a handler root that does not exist yet. It sits after
// 'react-native' so the platform-globals ordering above still holds.
import 'react-native-gesture-handler';
import { registerRootComponent } from 'expo';

import App from './App';

registerRootComponent(App);
