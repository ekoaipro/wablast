# WA BLAST — Chrome Extension

WA BLAST is a Manifest V3 Chrome extension for WhatsApp CRM and customer messaging. The extension opens directly to its main popup; no login, registration, or logout is required. The existing PHP/MySQL contact API remains available for fetching CRM contacts.

## Build CRX and ZIP

GitHub Actions packages the extension whenever code is pushed to `main` or a version tag is created. You can also run it manually from **Actions → Build WA BLAST CRX → Run workflow**.

The workflow publishes:
- `WA-BLAST.crx` — Chrome extension package.
- `WA-BLAST.zip` — unpacked extension files for Chrome Developer Mode.
- `wa-blast.pem` — signing key; keep it private and back it up securely.

For repeatable releases, configure the repository secret `CRX_PRIVATE_KEY_BASE64` with the Base64 encoding of the same private PEM key. Without it, each build creates a new key and extension ID.

## Install in Chrome

1. Download and extract `WA-BLAST.zip` from the workflow artifact.
2. Open `chrome://extensions`.
3. Enable **Developer mode**.
4. Select **Load unpacked** and choose the extracted extension folder.

A locally packed CRX is suitable for controlled distribution/testing. Normal Chrome installations generally require extensions to be installed through the Chrome Web Store or managed enterprise policy.

## Backend configuration

The **Fetch Contacts from Database** feature currently calls `http://localhost/3.0/api.php`. The PHP/MySQL backend must therefore be running at that address on the same computer. Before distributing WA BLAST to other users, deploy the backend over HTTPS and update the endpoint and manifest host permissions.

The login and registration screens are no longer part of the extension package. PHP backend source files remain in the repository for reference; the extension build only includes the manifest, popup, JavaScript, and icons.

## Features

- Open directly to the WA BLAST interface without account login or registration.
- Fetch contacts from the MySQL API.
- Personalize message templates with `[Name]` and `[Company]`.
- Configure a sending interval and stop the sending process.

Use WhatsApp responsibly, message only appropriate contacts, and comply with applicable laws and WhatsApp's terms.

## License

See the repository's license information.
