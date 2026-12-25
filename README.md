# WABLAST WEB

**Tagline:** Whatsapp Web Bulk Sender

**Stable version:** 1.7.2

WABLAST WEB adalah ekstensi Chrome untuk mengirim pesan WhatsApp secara massal melalui WhatsApp Web.

## Fitur versi 1.7.2

- Import kontak dari CSV atau Excel (.xlsx), atau tempel data kontak langsung.
- Template pesan dengan variabel nama `[Name]`.
- Pengaturan jeda pengiriman acak antara 5–60 detik.
- Jadwal pengiriman.
- Riwayat aktivitas dan export laporan.
- Notifikasi error dan peringatan tetap ditampilkan; notifikasi hijau penyelesaian massal yang tidak diperlukan disembunyikan.

## Instalasi unpacked

1. Download ZIP branch `stable/v1.7.2`.
2. Ekstrak ZIP ke folder.
3. Buka `chrome://extensions` di Chrome.
4. Aktifkan **Developer mode**.
5. Klik **Load unpacked**, lalu pilih folder hasil ekstrak yang berisi `manifest.json`.

## Aktivasi lisensi

1. Buka WABLAST WEB dan salin Device ID.
2. Buat lisensi produk **WABLAST WEB CHROME (WCRX)** di Eko License Manager.
3. Salin License Key yang diterbitkan.
4. Tempel License Key ke WABLAST WEB dan klik **Aktifkan Lisensi**.
5. Aktivasi pertama memerlukan internet untuk mengambil public verification key. Setelah itu, verifikasi tanda tangan dan masa berlaku dilakukan secara lokal.

## Keamanan

- Ekstensi tidak menyimpan private signing key.
- Tanda tangan lisensi menggunakan Ed25519.
- Lisensi terikat pada kode produk dan Device ID yang sesuai.
- Masa berlaku mengikuti lisensi yang diterbitkan Eko License Manager.
