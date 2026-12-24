# WA BLAST — Chrome Extension

## Install
1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Select **Load unpacked** and choose the folder containing `manifest.json`.

## Offline license — v1.5.4
- License issuance is handled by **Eko License Manager** (offline).
- In Eko License Manager, create a product with code exactly `WBCRX`, then issue a Lifetime license using the Device ID shown by WA BLAST.
- Export the Eko License Manager public key as PEM. Copy it to `license-public-key.txt` in the WA BLAST source before building/distributing the extension.
- Never copy the private signing key into this repository or the customer extension.
- Customer activation accepts the compact `EKO1.` license code by copy-paste. The signed JSON file remains available as an admin backup. Signature verification uses Ed25519 locally and requires no internet connection.
- A license is valid only for product code `WBCRX`, type `lifetime` (sesuai jenis lisensi yang diterbitkan), and the matching Device ID.

### Important device-binding note
The Device ID is a random persistent identifier stored in Chrome extension storage, not a hardware serial number. It normally remains stable for the same Chrome profile. Clearing extension data or using a new Chrome profile creates a new Device ID; moving to another computer requires the seller to issue a new license.

## Build / release checklist
1. Export the public key from the seller's Eko License Manager.
2. Replace the contents of `license-public-key.txt` with that public PEM.
3. Confirm the product code in Eko License Manager is `WBCRX`.
4. Test a valid license, wrong-device license, wrong-product license, and modified signature.
5. Increment `manifest.json` version for every subsequent code change.

Use WhatsApp responsibly and contact only recipients who have given appropriate permission.
