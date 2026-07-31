// Test-only public build metadata. Customer and RC builds use app.config.js and the
// source-owned Android/EAS build profile instead of this Jest setup module.
process.env.EXPO_PUBLIC_API_BASE_URL = 'https://hub.veyviz.com';
