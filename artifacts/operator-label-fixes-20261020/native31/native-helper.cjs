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
const appFile = path.join(mobile, 'app.json');
const app = read(appFile);
const profile = read(path.join(mobile, 'eas.json')).build['release-apk'];
if (app.expo.android.package !== 'ai.veyviz.mobile.v1' || profile.env.EXPO_PUBLIC_API_BASE_URL !== 'https://staging.veyviz.com' || profile.env.EXPO_PUBLIC_MOBILE_PUSH_ENABLED !== 'true') throw new Error('Approved staging mobile identity/profile required');
if (read(path.join(mobile, 'package.json')).expo.autolinking.android.buildFromSource.join(',') !== 'expo-video') throw new Error('Only patched Expo Video may build from source');
const firebase = path.join(privateRoot, 'google-services' + '.json');
const sender = read(firebase);
if (sender.type || sender.project_info?.project_id !== 'veyviz-staging' || !sender.client?.some(client => client.client_info?.android_client_info?.package_name === app.expo.android.package)) throw new Error('Approved Android Firebase config required');
const signing = read(path.join(privateRoot, 'signing-backup.json'));
const keyFile = path.join(privateRoot, path.win32.basename(signing.keystorePath));
if (!fs.statSync(keyFile).isFile() || ![signing.keystorePassword, signing.keyAlias, signing.keyPassword].every(value => typeof value === 'string' && value.length)) throw new Error('Complete original signing inputs required');
const env = { ...process.env, ...profile.env, GOOGLE_SERVICES_JSON: firebase,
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
run('bash', ['./gradlew', ':expo-video:compileReleaseKotlin', ':app:assembleRelease',
  '-PreactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64', '--init-script', cloudSigningInit,
  '--no-daemon', '--console=plain', '--max-workers=2', '-Dorg.gradle.jvmargs=-Xmx1536m -XX:MaxMetaspaceSize=512m'], android, 'gradle.log');
if (sha(activity) !== activityHash) throw new Error('Protected activity changed during compilation');
fs.mkdirSync(output, { recursive: true });
const apk = path.join(android, 'app/build/outputs/apk/release/app-release.apk');
const tools = path.join(process.env.ANDROID_HOME, 'build-tools', '36.0.0');
const checked = spawnSync(path.join(tools, 'apksigner'), ['verify', '--print-certs', apk], { encoding: 'utf8', env });
const certificate = checked.stdout?.match(/Signer #1 certificate SHA-256 digest: ([a-f0-9]+)/i)?.[1]?.toLowerCase();
if (checked.status !== 0 || certificate !== '7e137dec183946c830aaafe8f214a24cf58dd861ff9d8e025c0ad6cfb45a1000') throw new Error('APK must verify with the installed APK28 signing certificate');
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
const sourceManifest = read(path.join(root, 'source-manifest.json'));
if (sourceManifest.sourceRevision !== '7577eaada9b55f432e1fbe2114b4e67029611d03' || sourceManifest.sourceRevision !== process.env.MOBILE_SOURCE_REVISION || sourceManifest.versionCode !== versionCode || !sourceManifest.fullGitArchive) throw new Error('Exact qualified label source required');
const files = [apk].map(file => {
  const name = `Veyviz-Mobile-operator-label-v${versionCode}${path.extname(file)}`;
  fs.copyFileSync(file, path.join(output, name));
  return { name, sha256: sha(file), bytes: fs.statSync(file).size };
});
fs.writeFileSync(path.join(output, 'native-build-receipt.json'), JSON.stringify({
  sourceRevision: process.env.MOBILE_SOURCE_REVISION, cloudBuildId: process.env.MOBILE_CLOUD_BUILD_ID,
  versionCode, package: app.expo.android.package, certificateSHA256: certificate,
  activitySHA256: activityHash, protectedActivityUnchanged: true, packagedFlagSecureVerified: true, packagedABIs, files,
  qualificationBuildId: process.env.MOBILE_QUALIFICATION_BUILD_ID, archiveSHA256: process.env.MOBILE_ARCHIVE_SHA256,
  sourceGeneration: process.env.MOBILE_SOURCE_GENERATION, helperSHA256: process.env.MOBILE_HELPER_SHA256,
  compositeSource: sourceManifest, manifestSHA256: sha(path.join(root, "source-manifest.json")),
  installed: false, nativeDeviceProof: false, fcmSendPerformed: false,
}, null, 2) + '\n');
