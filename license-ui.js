document.addEventListener('DOMContentLoaded', async () => {
  const gate = document.getElementById('licenseGate');
  const app = document.getElementById('appContent');
  const deviceField = document.getElementById('deviceId');
  const keyField = document.getElementById('licenseKey');
  const activateButton = document.getElementById('activateLicense');
  const copyButton = document.getElementById('copyDeviceId');
  const message = document.getElementById('licenseMessage');
  let appLoaded = false;

  function showMessage(text, type) {
    message.textContent = text;
    message.className = 'license-message ' + (type || '');
  }

  function loadApp() {
    gate.hidden = true;
    app.hidden = false;
    if (appLoaded) return;
    appLoaded = true;
    const script = document.createElement('script');
    script.src = 'popup.js';
    document.body.appendChild(script);
  }

  let deviceId = await WABlastLicense.getDeviceId();
  deviceField.value = deviceId;
  const savedKey = await WABlastLicense.getKey();
  if (savedKey) keyField.value = savedKey;

  const current = await WABlastLicense.getStatus();
  if (current.valid) {
    const typeLabel = current.payload.type === 'lifetime'
      ? 'Lisensi Lifetime aktif.'
      : 'Lisensi aktif sampai ' + new Date(current.payload.expiresAt).toLocaleDateString('id-ID') + '.';
    showMessage(typeLabel, 'success');
    loadApp();
  } else {
    gate.hidden = false;
    app.hidden = true;
    showMessage(current.reason || 'Masukkan License Key untuk mengaktifkan aplikasi.', 'error');
  }

  copyButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(deviceId);
      showMessage('Device ID berhasil disalin. Masukkan ke Eko License Manager saat membuat lisensi.', 'success');
    } catch (_) {
      deviceField.select();
      document.execCommand('copy');
      showMessage('Device ID disalin.', 'success');
    }
  });

  activateButton.addEventListener('click', async () => {
    const key = keyField.value.trim();
    if (!key) return showMessage('Masukkan License Key terlebih dahulu.', 'error');
    activateButton.disabled = true;
    activateButton.textContent = 'Memeriksa...';
    try {
      // Pulihkan Device ID asli dari License Key agar pemasangan ulang atau
      // perubahan lokasi folder tidak memaksa penerbitan lisensi baru.
      deviceId = await WABlastLicense.restoreDeviceIdFromLicenseKey(key);
      deviceField.value = deviceId;
      // Ambil public key resmi dari License Manager pada aktivasi pertama.
      const publicKey = await WABlastLicense.getPublicKey?.();
      const result = await WABlastLicense.verifyKey(key, deviceId, { publicKey });
      if (!result.valid) return showMessage(result.reason, 'error');
      await WABlastLicense.saveDeviceId(deviceId);
      await WABlastLicense.saveKey(key);
      const typeLabel = result.payload.type === 'lifetime'
        ? 'Aktivasi berhasil. Lisensi Lifetime aktif.'
        : 'Aktivasi berhasil. Lisensi berlaku sampai ' + new Date(result.payload.expiresAt).toLocaleDateString('id-ID') + '.';
      showMessage(typeLabel, 'success');
      loadApp();
    } catch (error) {
      showMessage(error.message || 'Aktivasi gagal.', 'error');
    } finally {
      activateButton.disabled = false;
      activateButton.textContent = 'Aktifkan Lisensi';
    }
  });
});