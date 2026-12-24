# WA BLAST Android

Android companion app for WA BLAST. This is a separate Android project and does not replace the Chrome extension.

## Current MVP
- Import CSV contacts using the `Nama,WA` header (also recognizes Name/Phone and WhatsApp).
- Personalize message templates with `[Nama]`.
- Configure an interval from 5 to 60 seconds.
- Open a prepared WhatsApp chat via Android share/deep link; the user must press Send in WhatsApp.
- Mark a recipient as sent manually before moving to the next contact.

## Build
From this directory, run:

```sh
gradle assembleDebug
```

APK output: `app/build/outputs/apk/debug/app-debug.apk`.

GitHub Actions builds this APK on pushes to the `android-apk` branch and uploads it as the `wa-blast-android-debug` artifact.

## Important
This first APK is an MVP build. Offline lifetime license verification and administrator-controlled device reset are not yet wired to Eko License Manager; do not distribute it as a licensed commercial release until that integration is completed and tested. The app requires the user to confirm each message in WhatsApp and is not an unattended sender.
