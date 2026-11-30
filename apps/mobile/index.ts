// Polyfill order is load-bearing: the secure RNG must be the first writer of
// crypto.getRandomValues, before any CopilotKit module evaluates.
import './src/boot-pair'
import 'react-native-get-random-values'
import '@copilotkit/react-native/polyfills'
import 'expo-router/entry'
