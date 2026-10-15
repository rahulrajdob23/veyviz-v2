const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

const SERVICE = 'androidx.appcompat.app.AppLocalesMetadataHolderService';

function configureAppLocales(manifest) {
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  const services = application.service ??= [];
  let service = services.find((entry) => entry.$?.['android:name'] === SERVICE);
  if (!service) {
    service = { $: { 'android:name': SERVICE } };
    services.push(service);
  }
  service.$['android:enabled'] = 'false';
  service.$['android:exported'] = 'false';
  const metadata = service['meta-data'] ??= [];
  const existing = metadata.find((entry) => entry.$?.['android:name'] === 'autoStoreLocales');
  if (existing) existing.$['android:value'] = 'true';
  else metadata.push({ $: { 'android:name': 'autoStoreLocales', 'android:value': 'true' } });
  return manifest;
}

module.exports = function withAppLocales(config) {
  return withAndroidManifest(config, (mod) => {
    mod.modResults = configureAppLocales(mod.modResults);
    return mod;
  });
};
module.exports.configureAppLocales = configureAppLocales;
