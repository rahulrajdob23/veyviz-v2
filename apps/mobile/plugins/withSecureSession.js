const { withSettingsGradle, withAppBuildGradle, withMainApplication } = require('expo/config-plugins');

function registerLibrary(contents) {
  if (contents.includes("include ':veyviz-secure-session'")) return contents;
  return `${contents}\ninclude ':veyviz-secure-session'\nproject(':veyviz-secure-session').projectDir = new File(rootProject.projectDir, '../modules/veyviz-secure-session/android')\n`;
}

function registerDependency(contents) {
  if (contents.includes("implementation project(':veyviz-secure-session')")) return contents;
  if (!/dependencies\s*\{/.test(contents)) throw new Error('Secure-session app dependency anchor missing.');
  return contents.replace(/dependencies\s*\{/, "$&\n    implementation project(':veyviz-secure-session')");
}

function registerPackage(contents, language) {
  if (language !== 'kt' && language !== 'kotlin') throw new Error('Secure-session registration requires the Kotlin MainApplication template.');
  if (!contents.includes('import ai.veyviz.securesession.VeyvizSecureSessionPackage')) {
    contents = contents.replace(/(package [^\n]+\n)/, '$1\nimport ai.veyviz.securesession.VeyvizSecureSessionPackage\n');
  }
  if (contents.includes('add(VeyvizSecureSessionPackage())')) return contents;
  if (!/PackageList\(this\)\.packages\.apply\s*\{/.test(contents)) {
    throw new Error('Secure-session package registration anchor missing.');
  }
  return contents.replace(/PackageList\(this\)\.packages\.apply\s*\{/, '$&\n            add(VeyvizSecureSessionPackage())');
}

module.exports = function withSecureSession(config) {
  config = withSettingsGradle(config, (mod) => {
    mod.modResults.contents = registerLibrary(mod.modResults.contents);
    return mod;
  });
  config = withAppBuildGradle(config, (mod) => {
    mod.modResults.contents = registerDependency(mod.modResults.contents);
    return mod;
  });
  return withMainApplication(config, (mod) => {
    mod.modResults.contents = registerPackage(mod.modResults.contents, mod.modResults.language);
    return mod;
  });
};
module.exports.registerLibrary = registerLibrary;
module.exports.registerDependency = registerDependency;
module.exports.registerPackage = registerPackage;
