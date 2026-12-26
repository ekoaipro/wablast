# WABLAST WEB

**Tagline:** Whatsapp Web Bulk Sender

## Version 1.6.1 (Develop)

- Fixes schedule-status restoration so empty and unknown states are informational, never success.
- Shows completed schedules as success, cancelled schedules as information, and missed/failed schedules as warning or error.
- Prevents an empty-schedule message from being rendered with success styling even if an older background event sends the wrong status.

## Version 1.5.8

- Adds modern, animated notification cards for success, error, warning, and information states.
- Shows scheduled-send confirmation with a clearer title, scheduled time, and Chrome-running reminder.

Chrome extension for WhatsApp Web bulk messaging.

## Version 1.5.7

- Integrates with Eko License Manager at https://ekolicensemanager.vercel.app/.
- Uses product code `WCRX`, matching the WABLAST WEB CHROME product in the license dashboard.
- Accepts EKO1 License Keys issued by the web dashboard.
- Verifies Ed25519 signatures using the public key endpoint `/api/public-key`.
- Binds the license to the extension's local Device ID.
- Supports both lifetime and date-limited licenses as issued by the License Manager.
- Caches the public verification key locally so an activated license can be verified offline.
- Keeps the signing private key on the License Manager server.

## Install unpacked

1. Download the ZIP archive for the `develop` branch.
2. Extract the ZIP file to a folder.
3. Open `chrome://extensions` in Chrome.
4. Enable **Developer mode**.
5. Click **Load unpacked** and select the extracted `wablast-develop` folder.

## License activation

1. Open WABLAST WEB and copy the Device ID.
2. In Eko License Manager, create a license for product **WABLAST WEB CHROME (WCRX)** and enter that Device ID.
3. Copy the generated License Key.
4. Paste the key into WABLAST WEB and click **Aktifkan Lisensi**.
5. The first activation requires an internet connection to retrieve the public verification key. After activation, signature and expiry checks are performed locally.

## Security

- The extension contains no signing private key.
- License signatures use Ed25519.
- A license is valid only for its matching product code and Device ID.
- Term licenses are rejected after their expiry timestamp.


## Version 1.6.2 (Develop)

- Does not treat an empty message composer as proof of successful sending.
- Marks a message as sent only after its outgoing message bubble is visible in the WhatsApp Web conversation.
- Separates unconfirmed attempts from sent and failed counts in the activity log.


## Version 1.6.4 (Develop)

- Accepts WhatsApp Web clearing the message composer after clicking Send as a sent indication when the outgoing bubble selector is unavailable.
- Records a message as unconfirmed, rather than failed, if the composer still contains text and no outgoing message bubble is detected.
- Clarifies that composer clearing is not proof of recipient delivery or read status.


## Version 1.6.5 (Develop)

- Simplifies the sent activity log message when WhatsApp Web clears the composer after Send.
- Removes the lengthy verification disclaimer from the activity detail.


## Version 1.6.6 (Develop)

- Shortens the sent activity log detail to “Pesan terkirim.”


## Version 1.6.7 (Develop)

- Removes redundant activity detail for successful sends; the “Terkirim” status above is sufficient.


## Version 1.6.8 (Develop)

- Adds license Device ID recovery from the signed EKO1 License Key during manual reactivation.
- Allows an existing license key to restore its original device binding after reinstalling the unpacked extension or changing its folder/extension identity, subject to Ed25519 signature verification.
- Normal updates should still replace files in the same extension folder and use Reload; do not remove the extension.


## Version 1.6.9 (Develop)

- Fixes license activation error caused by reassigning a constant Device ID variable.
- Verifies the License Key signature before saving a recovered Device ID, preventing an invalid key from overwriting the locally stored device binding.


## Version 1.7.0 (Develop)

- Removes fallback error text from successful send records when WhatsApp Web returns an empty detail.
- Hides redundant details for successful sends in activity history and CSV exports, including older saved log entries.
- Keeps diagnostic details for unconfirmed and failed sends.


## Version 1.7.1 (Develop)

- Enforces an empty detail field when recording successful sends, so fallback diagnostic text cannot be saved under Terkirim status.


## Version 1.7.2 (Develop)

- Hides the green completion notice after all contacts have been processed; errors and warnings remain visible.


## Version 1.7.3 (Develop)

- Removes the Company column from exported activity logs and renames Phone Number to WhatsApp Number (Nomor WA).


## Version 1.7.4 (Develop)

- Rebrands the extension as **WABLAST WEB** with the tagline **Whatsapp Web Bulk Sender**.
- Updates the Chrome extension name, side-panel title, visible product labels, and README branding.


## Version 1.7.5 (Develop) — Critical Bug Fix

- Serializes queue, schedule, tab and control actions in the background worker; uses campaign and attempt IDs and rejects overlapping starts.
- Adds Pause, Resume and Stop controls with persisted progress. Stop cannot undo a click already performed. Interrupted/uncertain attempts are not automatically resent.
- Fails closed unless the active conversation has a matching numeric title **and** matching personal recipient IDs in the rendered message history, the composer matches the intended message, and a uniquely scoped Send button is available. Unrecognized/opaque DOM identifiers, saved names, empty conversations and changing WhatsApp markup may prevent automated sending; do not bypass the verification.
- Records Sent only when a new uniquely identified outgoing bubble matches the message in the verified chat. It is not proof of delivery or reading. Missing/uncertain evidence pauses the campaign; inspect the history before continuing.
- Corrects CSV header/no-header imports, quoting, duplicate numbers and international-format validation. XLSX first-sheet import rejects formulas as contact values and limits file/expanded size. Enter phone numbers as text to avoid spreadsheet rounding.
- Moves schedule writes to the service worker and does not automatically run overdue/legacy schedules on restart. Legacy running queues stop after update; current queues pause after restart.
- Protects CSV exports from leading formula markers.
- Preserves WABLAST WEB branding, WCRX license integration and existing packaging workflow.

Regression tests (no real WhatsApp messages): `node --test tests/regression.cjs`.
The DOM checks are intentionally conservative and must be validated in a live WhatsApp Web session using a consenting test recipient before a stable release. Chrome alarm timing is best-effort, especially for packed extensions.
