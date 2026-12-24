document.addEventListener('DOMContentLoaded', async () => {
  const gate = document.getElementById('licenseGate');
  const app = document.getElementById('appContent');
  const deviceField = document.getElementById('deviceId');
  const keyField = document.getElementById('licenseKey');
  const licenseFile = document.getElementById('licenseFile');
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

  const deviceId = await WABlastLicense.getDeviceId();
  deviceField.value = deviceId;
  const savedKey = await WABlastLicense.getKey();
  if (savedKey) keyField.value = savedKey;
  const current = await WABlastLicense.getStatus();
  if (current.valid) {
    showMessage('Lisensi Lifetime aktif untuk perangkat ini.', 'success');
    loadApp();
  } else {
    gate.hidden = false;
    app.hidden = true;
    showMessage(current.reason || 'Masukkan lisensi untuk mengaktifkan aplikasi.', 'error');
  }

  licenseFile.addEventListener('change', async () => {
    const file = licenseFile.files && licenseFile.files[0];
    if (!file) return;
    try {
      keyField.value = await file.text();
      showMessage('File lisensi berhasil dimuat. Klik Aktifkan Lisensi.', 'success');
    } catch (_) {
      showMessage('File lisensi tidak dapat dibaca.', 'error');
    } finally {
      licenseFile.value = '';
    }
  });

  copyButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(deviceId);
      showMessage('Device ID berhasil disalin. Kirimkan kepada penjual untuk dibuatkan lisensi.', 'success');
    } catch (_) {
      deviceField.select();
      document.execCommand('copy');
      showMessage('Device ID disalin.', 'success');
    }
  });

  activateButton.addEventListener('click', async () => {
    const key = keyField.value.trim();
    if (!key) return showMessage('Masukkan License Key atau file lisensi terlebih dahulu.', 'error');
    activateButton.disabled = true;
    try {
      const result = await WABlastLicense.verifyKey(key, deviceId);
      if (!result.valid) return showMessage(result.reason, 'error');
      await WABlastLicense.saveKey(key);
      showMessage('Aktivasi berhasil. Lisensi Lifetime sudah aktif.', 'success');
      loadApp();
    } catch (error) {
      showMessage(error.message || 'Aktivasi gagal.', 'error');
    } finally {
      activateButton.disabled = false;
    }
  });
});
