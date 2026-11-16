const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

// Runs only inside the Cloud Android build step. Credentials stay in its private volume.
const root = '/workspace';
const mobile = path.join(root, 'apps/mobile');
const privateRoot = '/private/mobile';
const output = '/workspace/mobile-output';
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const versionCode = Number(process.env.MOBILE_VERSION_CODE);
if (!Number.isSafeInteger(versionCode) || versionCode <= 28) throw new Error('Update versionCode must exceed APK28');
if (!/^[a-f0-9]{40}$/.test(process.env.MOBILE_SOURCE_REVISION ?? '')) throw new Error('Exact source revision required');

// SOURCE_BINDING_START -- checked before reading signing inputs or mutating source.
function verifySourceBinding({ workspace, manifestPath, executingHelper, environment, requestedVersion }) {
  const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const sha256 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  const sha1 = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
  if (!sha1(environment.MOBILE_SOURCE_REVISION) || !sha1(environment.MOBILE_SOURCE_TREE) ||
      !sha256(environment.MOBILE_MANIFEST_SHA256) || !sha256(environment.MOBILE_HELPER_SHA256) ||
      !sha256(environment.MOBILE_ARCHIVE_SHA256) || !/^[1-9][0-9]*$/.test(environment.MOBILE_SOURCE_GENERATION ?? '') ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(environment.MOBILE_QUALIFICATION_BUILD_ID ?? '')) throw new Error('Source binding inputs missing');
  if (fs.lstatSync(workspace).isSymbolicLink() || fs.realpathSync(workspace) !== workspace ||
      fs.lstatSync(manifestPath).isSymbolicLink() || !fs.lstatSync(manifestPath).isFile() || digest(manifestPath) !== environment.MOBILE_MANIFEST_SHA256) throw new Error('Source manifest not authenticated');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.sourceRevision !== environment.MOBILE_SOURCE_REVISION || manifest.sourceTree !== environment.MOBILE_SOURCE_TREE ||
      manifest.versionCode !== requestedVersion || manifest.fullGitArchive !== true || manifest.submodules !== 0 || manifest.lfsPointers !== 0 ||
      !Array.isArray(manifest.files) || !manifest.files.length || manifest.files.length > 100000 ||
      !Array.isArray(manifest.generatedDirectories) || manifest.generatedDirectories.length > 2048 || !Array.isArray(manifest.builtPackages)) throw new Error('Source manifest identity mismatch');
  const expected = new Map(), directories = new Set(['']);
  for (const item of manifest.files) {
    const name = item && item.path;
    if (typeof name !== 'string' || !name || name.startsWith('/') || name.includes('\\') || name.includes('\0') ||
        name.split('/').some(segment => !segment || segment === '.' || segment === '..' || segment === 'node_modules') ||
        name === 'source-manifest.json' || name === 'mobile-output' || name.startsWith('mobile-output/') || name === 'apps/mobile/android' || name.startsWith('apps/mobile/android/') ||
        name.startsWith('libs/contracts/dist/') || name.startsWith('libs/shared/dist/') || !sha256(item.sha256) || expected.has(name)) throw new Error('Source manifest path refused');
    expected.set(name, item.sha256); const segments = name.split('/'); segments.pop();
    while (segments.length) { directories.add(segments.join('/')); segments.pop(); }
  }
  const helper = 'apps/mobile/tools/operator-label-android-build.cjs';
  if (path.resolve(executingHelper) !== path.join(workspace, helper) || expected.get(helper) !== environment.MOBILE_HELPER_SHA256 ||
      digest(executingHelper) !== environment.MOBILE_HELPER_SHA256) throw new Error('Executing helper mismatch');
  const builds = new Set(manifest.builtPackages);
  if (builds.size !== manifest.builtPackages.length || [...builds].some(name => !['libs/contracts', 'libs/shared', 'libs/internal-rpc'].includes(name))) throw new Error('Generated build declaration refused');
  const generated = new Set(manifest.generatedDirectories);
  if (generated.size !== manifest.generatedDirectories.length) throw new Error('Duplicate generated directory');
  for (const name of generated) {
    if (typeof name !== 'string' || !name || name.startsWith('/') || name.includes('\\') || name.includes('\0') ||
        name.split('/').some(segment => !segment || segment === '.' || segment === '..')) throw new Error('Generated directory path refused');
    const isDependency = name === 'node_modules' || name.endsWith('/node_modules');
    const parent = isDependency && name !== 'node_modules' ? name.slice(0, -'/node_modules'.length) : '';
    const isBuild = ['libs/contracts/dist', 'libs/shared/dist', 'libs/internal-rpc/dist'].includes(name);
    if ((!isDependency && !isBuild) || (parent && !expected.has(`${parent}/package.json`)) ||
        (isBuild && (!builds.has(name.slice(0, -'/dist'.length)) || !expected.has(`${name.slice(0, -'/dist'.length)}/package.json`))) ||
        [...expected.keys()].some(item => item === name || item.startsWith(name + '/') || name.startsWith(item + '/')) ||
        [...generated].some(other => other !== name && (other.startsWith(name + '/') || name.startsWith(other + '/')))) throw new Error('Generated directory refused');
  }
  const seen = new Set();
  function visit(dir, relative) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      if (name === 'source-manifest.json') continue;
      const target = path.join(dir, entry.name), stat = fs.lstatSync(target);
      if (generated.has(name)) {
        if (stat.isSymbolicLink() || !stat.isDirectory() || fs.realpathSync(target) !== target) throw new Error('Generated directory not contained');
        continue;
      }
      if (stat.isSymbolicLink()) throw new Error('Source symlink refused');
      if (stat.isDirectory()) { if (!directories.has(name)) throw new Error('Extra source directory'); visit(target, name); }
      else if (stat.isFile()) { const bytes = fs.readFileSync(target); if (!expected.has(name) || seen.has(name) || bytes.subarray(0, 43).toString('utf8').startsWith('version https://git-lfs.github.com/spec/v1') || crypto.createHash('sha256').update(bytes).digest('hex') !== expected.get(name)) throw new Error('Source file mismatch'); seen.add(name); }
      else throw new Error('Source entry refused');
    }
  }
  visit(workspace, ''); if (seen.size !== expected.size) throw new Error('Source file missing');
  return { sourceRevision: manifest.sourceRevision, sourceTree: manifest.sourceTree, manifestSHA256: environment.MOBILE_MANIFEST_SHA256,
    helperSHA256: environment.MOBILE_HELPER_SHA256, archiveSHA256: environment.MOBILE_ARCHIVE_SHA256, sourceGeneration: environment.MOBILE_SOURCE_GENERATION,
    qualificationBuildId: environment.MOBILE_QUALIFICATION_BUILD_ID, sourceFileCount: seen.size };
}
// SOURCE_BINDING_END
const sourceBinding = verifySourceBinding({ workspace: root, manifestPath: path.join(root, 'source-manifest.json'), executingHelper: __filename,
  environment: process.env, requestedVersion: versionCode });

const appFile = path.join(mobile, 'app.json');
const app = read(appFile);
const profileName = process.env.MOBILE_BUILD_PROFILE ?? 'release-apk';
const customerBuild = profileName === 'customer-apk';
const origin = customerBuild ? 'https://app.veyviz.com' : 'https://staging.veyviz.com';
const profile = read(path.join(mobile, 'eas.json')).build[profileName];
if ((!customerBuild && profileName !== 'release-apk') ||
    app.expo.android.package !== 'ai.veyviz.mobile.v1' ||
    profile?.env?.EXPO_PUBLIC_API_BASE_URL !== origin ||
    profile.env.EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUER_REALM_BASE_URLS !== `${origin}/keycloak/realms` ||
    profile.env.EXPO_PUBLIC_MOBILE_PUSH_ENABLED !== (customerBuild ? 'false' : 'true')) {
  throw new Error('Approved mobile identity and profile required');
}
if (read(path.join(mobile, 'package.json')).expo.autolinking.android.buildFromSource.join(',') !== 'expo-video') throw new Error('Only patched Expo Video may build from source');
const firebase = path.join(privateRoot, 'google-services' + '.json');
if (!customerBuild) {
  const sender = read(firebase);
  if (sender.type || sender.project_info?.project_id !== 'veyviz-staging' || !sender.client?.some(client => client.client_info?.android_client_info?.package_name === app.expo.android.package)) throw new Error('Approved Android Firebase config required');
}
const signing = read(path.join(privateRoot, 'signing-backup.json'));
const keyFile = path.join(privateRoot, path.win32.basename(signing.keystorePath));
if (!fs.statSync(keyFile).isFile() || ![signing.keystorePassword, signing.keyAlias, signing.keyPassword].every(value => typeof value === 'string' && value.length)) throw new Error('Complete original signing inputs required');
const env = { ...process.env, ...profile.env, GOOGLE_SERVICES_JSON: customerBuild ? '' : firebase,
  NODE_ENV: 'production', CI: '1', EXPO_NO_TELEMETRY: '1', NODE_OPTIONS: '--max-old-space-size=1536',
  VEYVIZ_LOCAL_KEYSTORE: keyFile, VEYVIZ_LOCAL_STORE_PASSWORD: signing.keystorePassword,
  VEYVIZ_LOCAL_KEY_ALIAS: signing.keyAlias, VEYVIZ_LOCAL_KEY_PASSWORD: signing.keyPassword };
// Historical local init scripts also remap Windows drives and native build paths.
const cloudSigningInit = path.join(privateRoot, 'cloud-mobile-signing.init.gradle');
fs.writeFileSync(cloudSigningInit, `gradle.beforeProject { project ->
    project.afterEvaluate {
        if (project.path == ':app' && project.plugins.hasPlugin('com.android.application')) {
            def android = project.extensions.getByName('android')
            project.extensions.getByName('react').extraPackagerArgs = ['--max-workers', '2']
            ['VEYVIZ_LOCAL_KEYSTORE', 'VEYVIZ_LOCAL_STORE_PASSWORD', 'VEYVIZ_LOCAL_KEY_ALIAS', 'VEYVIZ_LOCAL_KEY_PASSWORD'].each {
                if (!System.getenv(it)) throw new GradleException('Missing private signing input: ' + it)
            }
            def signing = android.signingConfigs.create('approvedCloud')
            signing.storeFile = new File(System.getenv('VEYVIZ_LOCAL_KEYSTORE'))
            signing.storePassword = System.getenv('VEYVIZ_LOCAL_STORE_PASSWORD')
            signing.keyAlias = System.getenv('VEYVIZ_LOCAL_KEY_ALIAS')
            signing.keyPassword = System.getenv('VEYVIZ_LOCAL_KEY_PASSWORD')
            android.buildTypes.debug.signingConfig = signing
            android.buildTypes.release.signingConfig = signing
        }
    }
}
`, { mode: 0o600 });
function run(command, args, cwd, log) {
  const fd = fs.openSync(path.join(privateRoot, log), 'w', 0o600);
  try {
    const result = spawnSync(command, args, { cwd, env, stdio: ['ignore', fd, fd] });
    if (result.error || result.status !== 0) throw new Error(`Cloud native step failed: ${log}`);
  } finally { fs.closeSync(fd); }
}
app.expo.android.versionCode = versionCode;
fs.writeFileSync(appFile, JSON.stringify(app, null, 2) + '\n');
run('pnpm', ['exec', 'expo', 'prebuild', '--platform', 'android', '--no-install'], mobile, 'prebuild.log');
const android = path.join(mobile, 'android');
const gradle = fs.readFileSync(path.join(android, 'app/build.gradle'), 'utf8');
const generatedVersion = gradle.match(/\bversionCode\s+(\d+)\b/)?.[1];
if (Number(generatedVersion) !== versionCode || !gradle.includes("applicationId 'ai.veyviz.mobile.v1'")) throw new Error('Generated Android identity differs');
const activity = path.join(android, 'app/src/main/java/ai/veyviz/mobile/v1/MainActivity.kt');
if ((fs.readFileSync(activity, 'utf8').match(/window\.setFlags\(WindowManager\.LayoutParams\.FLAG_SECURE, WindowManager\.LayoutParams\.FLAG_SECURE\)/g) ?? []).length !== 1) throw new Error('Generated screen protection missing');
const activityHash = sha(activity);
run('bash', ['./gradlew', ':expo-video:compileReleaseKotlin', ':app:assembleRelease', ':app:bundleRelease',
  '-PreactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64', '--init-script', cloudSigningInit,
  '--no-daemon', '--console=plain', '--max-workers=2', '-Dorg.gradle.jvmargs=-Xmx1536m -XX:MaxMetaspaceSize=512m'], android, 'gradle.log');
if (sha(activity) !== activityHash) throw new Error('Protected activity changed during compilation');
fs.mkdirSync(output, { recursive: true });
const apk = path.join(android, 'app/build/outputs/apk/release/app-release.apk');
const aab = path.join(android, 'app/build/outputs/bundle/release/app-release.aab');
const tools = path.join(process.env.ANDROID_HOME, 'build-tools', '36.0.0');
const checked = spawnSync(path.join(tools, 'apksigner'), ['verify', '--print-certs', apk], { encoding: 'utf8', env });
const certificate = checked.stdout?.match(/Signer #1 certificate SHA-256 digest: ([a-f0-9]+)/i)?.[1]?.toLowerCase();
if (checked.status !== 0 || certificate !== '7e137dec183946c830aaafe8f214a24cf58dd861ff9d8e025c0ad6cfb45a1000') throw new Error('APK must verify with the installed APK28 signing certificate');
const bundleCheck = spawnSync('jarsigner', ['-verify', aab], { encoding: 'utf8' });
const bundleCert = spawnSync('keytool', ['-printcert', '-jarfile', aab], { encoding: 'utf8' });
const bundleDigest = bundleCert.stdout?.match(/SHA256:\s*([A-F0-9:]+)/i)?.[1]?.replace(/:/g, '').toLowerCase();
if (bundleCheck.status !== 0 || bundleCert.status !== 0 || bundleDigest !== certificate) throw new Error('AAB must verify with the same update certificate');
const identity = spawnSync(path.join(tools, 'aapt'), ['dump', 'badging', apk], { encoding: 'utf8' });
if (identity.status !== 0 || !identity.stdout.includes("package: name='ai.veyviz.mobile.v1'") || !identity.stdout.includes(`versionCode='${versionCode}'`)) throw new Error('APK package/version inspection failed');
const listed = spawnSync('unzip', ['-Z1', apk], { encoding: 'utf8' });
const packagedABIs = [...new Set((listed.stdout ?? '').split('\n').map(entry => entry.match(/^lib\/([^/]+)\/.+\.so$/)?.[1]).filter(Boolean))].sort();
const expectedABIs = ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'].sort();
if (listed.status !== 0 || JSON.stringify(packagedABIs) !== JSON.stringify(expectedABIs)) throw new Error('Actual APK must contain all four native ABIs');
if (identity.stdout.includes('application-debuggable')) throw new Error('Release APK must not be debuggable');
const dex = spawnSync(path.join(process.env.ANDROID_HOME, 'cmdline-tools/latest/bin/apkanalyzer'), ['dex', 'code', '--class', 'ai.veyviz.mobile.v1.MainActivity', apk], { encoding: 'utf8', env });
if (dex.status !== 0 || !/onCreate/.test(dex.stdout) || !/setFlags/.test(dex.stdout) || !/(?:0x2000|8192)/i.test(dex.stdout)) throw new Error('Actual packaged MainActivity FLAG_SECURE proof required');
fs.writeFileSync(path.join(output, 'MainActivity.packaged-dex.txt'), dex.stdout);
const files = [apk, aab].map(file => {
  const name = `Veyviz-Mobile-${customerBuild ? 'customer' : 'operator-label'}-v${versionCode}${path.extname(file)}`;
  fs.copyFileSync(file, path.join(output, name));
  return { name, sha256: sha(file), bytes: fs.statSync(file).size };
});
fs.writeFileSync(path.join(output, 'native-build-receipt.json'), JSON.stringify({
  sourceRevision: process.env.MOBILE_SOURCE_REVISION, cloudBuildId: process.env.MOBILE_CLOUD_BUILD_ID,
  versionCode, package: app.expo.android.package, certificateSHA256: certificate,
  profile: profileName, apiOrigin: origin, pushEnabled: !customerBuild,
  activitySHA256: activityHash, protectedActivityUnchanged: true, packagedFlagSecureVerified: true, packagedABIs, sourceBinding, files,
  installed: false, nativeDeviceProof: false, fcmSendPerformed: false,
}, null, 2) + '\n');
