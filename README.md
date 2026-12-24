# WA BLAST — Chrome Extension

WA BLAST is a Manifest V3 Chrome extension for WhatsApp contact management and messaging. It opens directly to the main interface; no login, registration, PHP server, or MySQL database is required.

## Import contacts

- Import a **CSV** file or an **Excel .xlsx** file using the Import button.
- Or paste CSV data directly into the contact box.
- Recommended columns: `Nama`, `Perusahaan` (optional), and `Nomor Telepon`.
- Header names in English are also recognized: `Name`, `Company`, `Phone`, `Phone Number`, `WhatsApp`.
- If there is no header row, use this order: Name, Company, Phone.
- Use international phone format, for example `6281234567890`.
- Legacy Excel `.xls` is not supported; open it in Excel and save as `.xlsx` or `.csv`.

## Install in Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Select **Load unpacked**.
4. Choose the folder containing `manifest.json`.

## Features

- Local CSV and Excel contact import; files are processed in the browser.
- Paste/edit contact rows directly.
- Personalize templates with `[Name]` and `[Company]`.
- Configure a sending interval and stop the process.
- No server endpoint or database credentials.

Use WhatsApp responsibly, contact only people who have given appropriate permission, and comply with applicable laws and WhatsApp's terms. Sending automation may be limited by WhatsApp and selectors may change when WhatsApp Web updates.


## Offline lifetime license (v1.5.0)

- First launch creates a persistent Device ID in Chrome extension storage.
- Send the Device ID to the seller to receive a signed lifetime License Key.
- Activate by pasting the key in the activation panel; verification uses Ed25519 locally and does not require internet access.
- Each key is bound to one Device ID. A replacement key must be issued by the seller when moving to a new computer/profile.
- The signing private key must remain in the seller's offline license generator and must never be committed to this repository. The extension contains only the public verification key.

Note: the Device ID is a persistent installation/profile identifier stored by Chrome, not a hardware serial number. Clearing extension data or creating a new Chrome profile creates a new Device ID.
