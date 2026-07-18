// Initialize React Native's platform globals before Expo's WinterCG patches.
// This is explicit because pnpm workspace serialization can omit Metro pre-modules.
import 'react-native';
import { registerRootComponent } from 'expo';

import App from './App';

registerRootComponent(App);
