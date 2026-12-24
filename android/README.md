# WA BLAST Android

Native Android app (Kotlin) for consent-based, one-at-a-time WhatsApp outreach.

## Features
- Import CSV with header `Nama,WA` (UTF-8; quoted comma fields supported).
- Personalize messages with `{nama}`.
- Start, pause, resume, and stop the contact queue.
- Opens recipients with WhatsApp click-to-chat. The operator must review the recipient and tap **Send** in WhatsApp; this app does not automate taps or bypass WhatsApp safeguards.
- Offline Ed25519 license verification bound to Android ID.

## License file format
The app expects a JSON envelope:
```json
{"payload":"BASE64URL_OF_UTF8_JSON","signature":"BASE64URL_ED25519_SIGNATURE"}
```
Decoded payload:
```json
{"productId":"WA-BLAST-ANDROID","deviceId":"ANDROID_ID","expiresAt":"2027-12-31"}
```
Use an empty `expiresAt` for a lifetime license. Signature is Ed25519 over the exact decoded payload bytes.

Configure the raw 32-byte Ed25519 public key (Base64) as Gradle property `licensePublicKey` or repository secret `WA_BLAST_ANDROID_LICENSE_PUBLIC_KEY`. Never commit a private key. Until the matching public key from Eko License Manager is configured, license verification intentionally fails closed.

## Build
Open this directory in Android Studio, or run `gradle :app:assembleDebug`.
APK: `app/build/outputs/apk/debug/app-debug.apk`.
GitHub Actions builds and uploads the debug APK. A signed release package can be added with Android keystore secrets after release signing is configured.
