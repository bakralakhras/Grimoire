'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// Native builds run on this computer. EAS is used only to retrieve the existing
// signing credentials once; the Android build itself never enters its queue.
const root = path.resolve(__dirname, '..');
const output = path.join(root, '.expo', 'local-apk');
fs.mkdirSync(output, { recursive: true });
const started = Date.now();
const report = { version: require('../package.json').version, success: false };
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, env, windowsHide: true, stdio: 'inherit', ...options });
  if (result.error || result.status !== 0) throw new Error(result.error?.message || `${command} exited with ${result.status}`);
}
const env = { ...process.env, CI: '1', NODE_ENV: 'production', DEBUG: '',
  ANDROID_HOME: process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || 'C:\\Android\\Sdk',
  SANCTUM_CREDENTIALS_FILE: path.resolve(process.env.SANCTUM_CREDENTIALS_FILE || path.join(root, 'credentials.json')),
};
env.ANDROID_SDK_ROOT = env.ANDROID_HOME;
try {
  if (process.platform !== 'win32') throw new Error('This local build helper currently targets Windows.');
  if (!fs.existsSync(path.join(env.ANDROID_HOME, 'platform-tools', 'adb.exe'))) throw new Error('Install the Android SDK and set ANDROID_HOME.');
  if (!fs.existsSync(path.join(env.ANDROID_HOME, 'cmake', '3.31.6', 'bin', 'ninja.exe'))) throw new Error('Install Android SDK CMake 3.31.6 for Windows long-path support.');
  const credentials = JSON.parse(fs.readFileSync(env.SANCTUM_CREDENTIALS_FILE, 'utf8'));
  const signing = credentials.android?.keystore;
  if (!signing?.keystorePath || !fs.existsSync(path.resolve(path.dirname(env.SANCTUM_CREDENTIALS_FILE), signing.keystorePath))) {
    throw new Error('Download the existing Android keystore with eas credentials -p android first.');
  }
  run(process.execPath, [require.resolve('expo/bin/cli'), 'prebuild', '--platform', 'android', '--no-install']);
  fs.writeFileSync(path.join(output, 'signing.gradle'), `
def credentialsFile = new File(System.getenv('SANCTUM_CREDENTIALS_FILE'))
def credentials = new groovy.json.JsonSlurper().parse(credentialsFile)
def key = credentials.android.keystore
android {
    signingConfigs {
        sanctumLocalRelease {
            storeFile new File(credentialsFile.parentFile, key.keystorePath)
            storePassword key.keystorePassword
            keyAlias key.keyAlias
            keyPassword key.keyPassword
        }
    }
    buildTypes.release.signingConfig = signingConfigs.sanctumLocalRelease
}
`);
  const gradle = path.join(root, 'android', 'app', 'build.gradle');
  const hook = "apply from: new File(rootProject.projectDir.parentFile, '.expo/local-apk/signing.gradle')";
  if (!fs.readFileSync(gradle, 'utf8').includes(hook)) fs.appendFileSync(gradle, '\n' + hook + '\n');
  // Two ARM architectures cover Android phones; omit emulator architectures and
  // shrinking in this sideload build to keep local builds faster.
  run('.\\gradlew.bat', [':app:assembleRelease', '--no-daemon', '--max-workers=3', '--console=plain',
    '-Pandroid.cmakeVersion=3.31.6',
    '-PreactNativeArchitectures=arm64-v8a,armeabi-v7a', '-Pandroid.enableMinifyInReleaseBuilds=false',
    '-Pandroid.enableShrinkResourcesInReleaseBuilds=false'], { cwd: path.join(root, 'android'), shell: true });
  const apk = path.join(root, 'dist', `Sanctum-Android-${report.version}.apk`);
  fs.mkdirSync(path.dirname(apk), { recursive: true });
  fs.copyFileSync(path.join(root, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'), apk);
  report.success = true; report.apk = apk; report.bytes = fs.statSync(apk).size;
  console.log(`Built ${apk}`);
} catch (error) {
  report.error = error.message; console.error(error.message); process.exitCode = 1;
} finally {
  report.elapsedSeconds = Math.round((Date.now() - started) / 1000);
  fs.writeFileSync(path.join(output, 'build-result.json'), JSON.stringify(report, null, 2));
}
