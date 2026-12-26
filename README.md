## Version 1.8.5 (Develop — Media Build Diagnostics)

- Checks that the panel, background service worker and media script are all version 1.8.5 before starting or scheduling a media campaign. A mixed installation is rejected rather than silently using an older sender.
- Shows versions near the Start button, plus live stages for opening a chat, reading the file, identifying the target, opening attachments, preview and send confirmation.
- Media failure logs include the media build and last stage; diagnostics do not store phone numbers, captions or attachment contents.
- Update in place: stop old queues, close the side panel, copy **all** extracted files into the existing extension folder, reload from chrome://extensions, refresh WhatsApp Web and reopen the panel. Check all three build numbers match before the first test. Do not uninstall the extension.

## Version 1.8.4 (Develop — Media Chat Readiness Fix)

- Memperbaiki kondisi chat tidak siap saat WhatsApp menghapus parameter nomor tujuan atau menggunakan ID kontak berbeda. Antrean media menunggu tanda draft unik yang berasal dari URL tujuan; tanda ini harus dihapus dan diverifikasi kosong sebelum file dimasukkan. Tanda tidak dikirim oleh extension.
- Deteksi tombol lampiran dan kolom pesan lebih fleksibel, termasuk layout tanpa footer; pilihan gambar juga dapat menggunakan event paste file lokal jika input gambar tidak ditemukan.
- Status proses ada tepat di bawah tombol Mulai; tombol Hentikan tersedia selama antrean aktif dan diperiksa kembali sebelum media dikirim.
- Uji ulang dengan nomor sendiri, jangan berpindah chat atau menekan Kirim di WhatsApp saat proses berjalan. Jika proses gagal dan tanda sementara masih terlihat di draft, hapus tanda tersebut. Jangan klik Kirim untuk tanda tersebut.
- Catatan: selector WhatsApp Web dapat berubah. Media yang tidak terkonfirmasi tidak otomatis dikirim ulang.

## Version 1.8.3 (Develop — Media Support)

- Tambah pilihan pesan Teks, Gambar + caption, serta Dokumen + caption.
- Satu file lokal per campaign: JPG/JPEG, PNG, WEBP, PDF, DOC/DOCX, XLS/XLSX, PPT/PPTX, TXT dan CSV; ukuran 1 byte–10 MiB.
- Caption opsional memakai variabel yang sama seperti template teks, termasuk [Nama], [WA] dan kolom CSV/Excel lainnya.
- Mendukung jadwal: file disimpan di IndexedDB extension, sehingga penutupan side panel tidak menghapus lampiran. Lampiran dihapus setelah campaign selesai atau dibatalkan.
- Tidak mengirim caption sebagai pesan teks terpisah. Jika preview atau editor caption WhatsApp Web tidak dapat dikenali, pengiriman gagal dengan keterangan; setelah klik Send, status tidak terkonfirmasi jika gelembung media baru tidak terlihat. Status Terkirim bukan bukti penerimaan atau dibaca.
- Jalankan hanya untuk penerima yang telah menyetujui pesan. Selalu uji pada nomor Anda sendiri terlebih dahulu; tampilan WhatsApp Web dapat berubah dan memerlukan pembaruan selector.
- Untuk memperbarui extension, salin file ke folder instalasi yang sama dan pilih Reload di chrome://extensions; jangan uninstall agar lisensi dan data terjaga.

## Version 1.8.0 (Stable)

- Stabilizes contact-header detection for `WA`, `No WA`, `No. WA`, `Nomor WA`, `Nomor WhatsApp`, `Phone`, and common mobile-number column names.
- Normalizes header punctuation, spaces, underscores, and hyphens consistently so contact data maps to the correct phone field.
- Keeps template replacement for `[Nama]`, `[WA]`, `[No WA]`, `[Nomor WA]`, and custom columns such as `[Kota]`.
- Retains the existing license verification, scheduled campaigns, queue controls, randomized 5–60 second delay, and activity logs.
- Version is synchronized with `manifest.json` (`1.8.0`).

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

