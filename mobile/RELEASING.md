# Releasing the Android app

The website's **Download Android App** button links to the latest GitHub Release that contains APK files. It shows "not released yet" until such a release exists. Releases are permanent downloads, unlike CI artifacts, which expire.

Only signed APKs are published. A release build without a signing key stops with an error. The one exception is a local test build with `ALLOW_DEBUG_SIGNING=1`: that APK is signed with the debug key, installs on a test phone, and must never be published. The release workflow also fails if an APK is debug-signed.

## One-time setup (owner, on your own computer)

1. Create an upload keystore. Keep it, and its passwords, outside Git and backed up. Losing it means existing installs cannot be updated.

   ```bash
   keytool -genkeypair -v -keystore upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload
   ```

2. For local signed builds, create `mobile/android/key.properties`. It is ignored by Git.

   ```properties
   storeFile=C:/path/outside/the/repo/upload.jks
   storePassword=…
   keyAlias=upload
   keyPassword=…
   ```

3. For releases from GitHub Actions, add these repository **secrets** (Settings → Secrets and variables → Actions):
   - `ANDROID_KEYSTORE_BASE64`: the output of `base64 -w0 upload.jks` (on Windows, `certutil -encode` and then remove the header lines)
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEY_PASSWORD`

   Then add these repository **variables**. They are public values and are compiled into the app:
   - `SUPABASE_URL`
   - `SUPABASE_PUBLISHABLE_KEY`: the publishable key only, never a secret or service-role key

   Never paste these values into chats or issues.

## Build locally

```bash
cd mobile
node tool/build_apks.mjs     # reads the public URL and publishable key from cloud/app/.env.local
```

The output goes to `build/app/outputs/flutter-apk/`: one APK per CPU architecture (`arm64-v8a`, `armeabi-v7a`, `x86_64`) plus `SHA256SUMS.txt`. The script prints each file's size and checksum.

## Publish a release

1. Test the APK on a real phone first: camera, QR scan, receipt or meter reading, offline save, then reconnect and check that each item syncs exactly once.
2. Update `version:` in `pubspec.yaml`.
3. Push a tag:

   ```bash
   git tag android-v0.3.0 && git push origin android-v0.3.0
   ```

4. The `android-release` workflow then:
   - tests and builds;
   - checks that the APKs are not debug-signed;
   - creates the GitHub Release with the APKs and checksums.

The website button picks the release up automatically.

## Which APK

| File | For |
|---|---|
| `app-arm64-v8a-release.apk` | Almost all phones from about 2017 onward |
| `app-armeabi-v7a-release.apk` | Older 32-bit phones |
| `app-x86_64-release.apk` | Emulators and some Chromebooks |

Android asks the person to allow installs from their browser, because the app is not distributed through Google Play.
