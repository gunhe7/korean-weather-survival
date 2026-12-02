import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const androidAppDir = path.join(root, 'android', 'app');

if (!fs.existsSync(androidAppDir)) {
  console.error('[harden-android] android/app directory not found. Run "npx cap add android" first.');
  process.exit(1);
}

// 1. Write strict Android Network Security Config (HTTPS-only, System CAs only - blocks MITM proxy certs)
const xmlDir = path.join(androidAppDir, 'src', 'main', 'res', 'xml');
fs.mkdirSync(xmlDir, { recursive: true });
const netSecXml = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
</network-security-config>
`;
fs.writeFileSync(path.join(xmlDir, 'network_security_config.xml'), netSecXml, 'utf8');
console.log('[harden-android] Wrote res/xml/network_security_config.xml');

// 2. Harden AndroidManifest.xml (allowBackup=false, usesCleartextTraffic=false, networkSecurityConfig, sensorLandscape)
const manifestPath = path.join(androidAppDir, 'src', 'main', 'AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let xml = fs.readFileSync(manifestPath, 'utf8');

  // Enforce allowBackup="false"
  if (/android:allowBackup\s*=\s*"[^"]*"/.test(xml)) {
    xml = xml.replace(/android:allowBackup\s*=\s*"[^"]*"/, 'android:allowBackup="false"');
  } else {
    xml = xml.replace('<application', '<application\n        android:allowBackup="false"');
  }

  // Enforce usesCleartextTraffic="false"
  if (/android:usesCleartextTraffic\s*=\s*"[^"]*"/.test(xml)) {
    xml = xml.replace(/android:usesCleartextTraffic\s*=\s*"[^"]*"/, 'android:usesCleartextTraffic="false"');
  } else {
    xml = xml.replace('<application', '<application\n        android:usesCleartextTraffic="false"');
  }

  // Attach strict networkSecurityConfig
  if (!xml.includes('android:networkSecurityConfig')) {
    xml = xml.replace('<application', '<application\n        android:networkSecurityConfig="@xml/network_security_config"');
  }

  // Lock main activity to sensorLandscape
  if (!xml.includes('android:screenOrientation')) {
    xml = xml.replace('<activity', '<activity\n            android:screenOrientation="sensorLandscape"');
  }

  fs.writeFileSync(manifestPath, xml, 'utf8');
  console.log('[harden-android] Hardened AndroidManifest.xml');
}

// 3. Enforce Fullscreen Immersive + Notch Cutout in styles.xml
const stylesPath = path.join(androidAppDir, 'src', 'main', 'res', 'values', 'styles.xml');
if (fs.existsSync(stylesPath)) {
  let styles = fs.readFileSync(stylesPath, 'utf8');
  if (!styles.includes('windowFullscreen')) {
    styles = styles.replace(
      '</style>',
      '    <item name="android:windowFullscreen">true</item>\n        <item name="android:windowLayoutInDisplayCutoutMode">shortEdges</item>\n    </style>'
    );
    fs.writeFileSync(stylesPath, styles, 'utf8');
    console.log('[harden-android] Updated styles.xml for fullscreen cutout mode');
  }
}

// 4. Harden android/app/build.gradle (Enable R8 minifyEnabled + shrinkResources + CI Release Keystore Signing)
const gradlePath = path.join(androidAppDir, 'build.gradle');
if (fs.existsSync(gradlePath)) {
  let gradle = fs.readFileSync(gradlePath, 'utf8');

  // Enable R8 code shrinking, obfuscation & resource shrinking for release builds
  gradle = gradle.replace(/minifyEnabled\s+false/g, 'minifyEnabled true\n            shrinkResources true');

  // Inject conditional Play Store release signingConfig driven by environment variables
  if (!gradle.includes('PLAY_KEYSTORE_PATH')) {
    const signingBlock = `
    def ksPath = System.getenv("PLAY_KEYSTORE_PATH")
    def hasReleaseKeystore = ksPath != null && ksPath.trim().length() > 0 && file(ksPath).exists()
    if (hasReleaseKeystore) {
        signingConfigs {
            release {
                storeFile file(ksPath)
                storePassword System.getenv("PLAY_KEYSTORE_PASSWORD")
                keyAlias System.getenv("PLAY_KEY_ALIAS")
                keyPassword System.getenv("PLAY_KEY_PASSWORD")
            }
        }
    }
    buildTypes {`;
    gradle = gradle.replace(/\bbuildTypes\s*\{/, signingBlock);

    gradle = gradle.replace(
      /minifyEnabled\s+true\s*\r?\n\s*shrinkResources\s+true/,
      `minifyEnabled true\n            shrinkResources true\n            if (hasReleaseKeystore) {\n                signingConfig signingConfigs.release\n            }`
    );
  }

  fs.writeFileSync(gradlePath, gradle, 'utf8');
  console.log('[harden-android] Enabled R8 obfuscation, resource shrinking, and conditional Play signing in build.gradle');
}

// 5. Append Capacitor & WebView JavascriptInterface keep-rules to proguard-rules.pro
const proguardPath = path.join(androidAppDir, 'proguard-rules.pro');
const keepMarker = '# K-Weather Survival Security Keep Rules';
const existingProguard = fs.existsSync(proguardPath) ? fs.readFileSync(proguardPath, 'utf8') : '';
if (!existingProguard.includes(keepMarker)) {
  const keepRules = `
${keepMarker}
-keep class com.getcapacitor.** { *; }
-keep class io.capawesome.capacitorjs.plugins.firebase.appcheck.** { *; }
-keep class com.google.firebase.appcheck.** { *; }
-keep class com.google.android.play.core.integrity.** { *; }
-keep class com.android.billingclient.** { *; }
-keep class cc.fovea.** { *; }
-keep class org.apache.cordova.** { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
}
-assumenosideeffects class android.util.Log {
    public static int d(...);
    public static int v(...);
}
`;
  fs.writeFileSync(proguardPath, existingProguard + keepRules, 'utf8');
  console.log('[harden-android] Appended R8 keep rules to proguard-rules.pro');
}

// 6. Upgrade minSdkVersion=23 (Play Billing 9+) & compileSdk/targetSdk=35 (Android 15 / Google Play)
const androidRootDir = path.join(root, 'android');
const variablesPath = path.join(androidRootDir, 'variables.gradle');
if (fs.existsSync(variablesPath)) {
  let vars = fs.readFileSync(variablesPath, 'utf8');
  vars = vars.replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 23');
  vars = vars.replace(/compileSdkVersion\s*=\s*\d+/, 'compileSdkVersion = 35');
  vars = vars.replace(/targetSdkVersion\s*=\s*\d+/, 'targetSdkVersion = 35');
  fs.writeFileSync(variablesPath, vars, 'utf8');
  console.log('[harden-android] Updated variables.gradle to minSdkVersion=23, compileSdkVersion=35, targetSdkVersion=35');
}

const gradlePropsPath = path.join(androidRootDir, 'gradle.properties');
if (fs.existsSync(gradlePropsPath)) {
  let props = fs.readFileSync(gradlePropsPath, 'utf8');
  if (!props.includes('android.suppressUnsupportedCompileSdk')) {
    props += '\nandroid.suppressUnsupportedCompileSdk=35\n';
    fs.writeFileSync(gradlePropsPath, props, 'utf8');
    console.log('[harden-android] Added android.suppressUnsupportedCompileSdk=35 to gradle.properties');
  }
}

// 7. Add Google's official Maven Central mirror ahead of mavenCentral() to eliminate CI 429 rate limits
const rootGradlePath = path.join(androidRootDir, 'build.gradle');
if (fs.existsSync(rootGradlePath)) {
  let rootGradle = fs.readFileSync(rootGradlePath, 'utf8');
  const mirrorUrl = 'https://maven-central.storage-download.googleapis.com/maven2/';
  if (!rootGradle.includes(mirrorUrl)) {
    rootGradle = rootGradle.replace(
      /mavenCentral\(\)/g,
      `maven { url "${mirrorUrl}" }\n        mavenCentral()`
    );
    fs.writeFileSync(rootGradlePath, rootGradle, 'utf8');
    console.log('[harden-android] Added Google Maven Central mirror to android/build.gradle');
  }
}

