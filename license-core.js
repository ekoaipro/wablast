(function () {
  'use strict';
  const PUBLIC_KEY = 'sfplqRgqy75iFnoCAevzMKiYMhA9AKhL1aRpDz82n1U';
  const PRODUCT = 'WABLAST-CRX';
  const DEVICE_KEY = 'waBlastDeviceId';
  const LICENSE_KEY = 'waBlastLicenseKey';

  function decodeBase64Url(value) {
    const normalized = String(value).replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
    const binary = atob(padded);
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  }

  function encodeBase64Url(bytes) {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  async function getDeviceId() {
    const stored = await chrome.storage.local.get(DEVICE_KEY);
    if (stored[DEVICE_KEY]) return stored[DEVICE_KEY];
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const id = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
    await chrome.storage.local.set({ [DEVICE_KEY]: id });
    return id;
  }

  async function verifyKey(licenseKey, expectedDeviceId) {
    try {
      const parts = String(licenseKey || '').trim().split('.');
      if (parts.length !== 2) return { valid: false, reason: 'Format License Key tidak valid.' };
      const payloadBytes = decodeBase64Url(parts[0]);
      const signature = decodeBase64Url(parts[1]);
      const payloadText = new TextDecoder().decode(payloadBytes);
      const payload = JSON.parse(payloadText);
      if (payload.version !== 1 || payload.product !== PRODUCT || payload.licenseType !== 'lifetime') {
        return { valid: false, reason: 'Lisensi tidak cocok dengan produk WA BLAST.' };
      }
      if (payload.deviceId !== expectedDeviceId) {
        return { valid: false, reason: 'License Key bukan untuk komputer ini.' };
      }
      const publicKey = await crypto.subtle.importKey(
        'raw', decodeBase64Url(PUBLIC_KEY), { name: 'Ed25519' }, false, ['verify']
      );
      const valid = await crypto.subtle.verify(
        { name: 'Ed25519' }, publicKey, signature, payloadBytes
      );
      return valid
        ? { valid: true, payload }
        : { valid: false, reason: 'Tanda tangan lisensi tidak sah.' };
    } catch (error) {
      return { valid: false, reason: 'License Key tidak valid atau tidak dapat diverifikasi.' };
    }
  }

  async function getStatus() {
    const data = await chrome.storage.local.get([DEVICE_KEY, LICENSE_KEY]);
    if (!data[DEVICE_KEY] || !data[LICENSE_KEY]) return { valid: false, reason: 'Aplikasi belum diaktivasi.' };
    return verifyKey(data[LICENSE_KEY], data[DEVICE_KEY]);
  }

  async function requireActive() {
    const status = await getStatus();
    if (!status.valid) throw new Error('Lisensi WA BLAST belum aktif. Silakan aktivasi License Key.');
    return status;
  }

  globalThis.WABlastLicense = {
    getDeviceId,
    verifyKey,
    getStatus,
    requireActive,
    saveKey: key => chrome.storage.local.set({ [LICENSE_KEY]: String(key).trim() }),
    getKey: async () => (await chrome.storage.local.get(LICENSE_KEY))[LICENSE_KEY] || ''
  };
})();