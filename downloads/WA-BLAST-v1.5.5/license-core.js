(function () {
  'use strict';
  const LEGACY_PUBLIC_KEY = 'sfplqRgqy75iFnoCAevzMKiYMhA9AKhL1aRpDz82n1U';
  const PRODUCT = 'WBCRX';
  const LEGACY_PRODUCT = 'WABLAST-CRX';
  const DEVICE_KEY = 'waBlastDeviceId';
  const LICENSE_KEY = 'waBlastLicenseKey';

  function decodeBase64Url(value) {
    const normalized = String(value).replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
    const binary = atob(padded);
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  }

  function decodeBase64(value) {
    const normalized = String(value).replace(/\s/g, '');
    const binary = atob(normalized);
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  }

  async function getDeviceId() {
    const stored = await chrome.storage.local.get(DEVICE_KEY);
    if (stored[DEVICE_KEY]) return stored[DEVICE_KEY];
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const id = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
    await chrome.storage.local.set({ [DEVICE_KEY]: id });
    return id;
  }

  async function getEkoPublicKey() {
    const response = await fetch(chrome.runtime.getURL('license-public-key.txt'));
    if (!response.ok) throw new Error('File public key lisensi tidak dapat dibaca.');
    const pem = (await response.text()).trim();
    if (!pem.startsWith('-----BEGIN PUBLIC KEY-----') || !pem.includes('-----END PUBLIC KEY-----')) {
      throw new Error('Public key Eko License Manager belum dipasang pada build WA BLAST.');
    }
    const body = pem.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g, '');
    return crypto.subtle.importKey('spki', decodeBase64(body), { name: 'Ed25519' }, false, ['verify']);
  }

  async function verifyEkoLicense(raw, expectedDeviceId) {
    let license;
    try { license = JSON.parse(raw); }
    catch (_) { return { valid: false, reason: 'Format lisensi JSON dari Eko License Manager tidak valid.' }; }

    const payload = license && license.payload;
    if (!payload || license.algorithm !== 'Ed25519' || !license.signature) {
      return { valid: false, reason: 'Struktur file lisensi tidak dikenali.' };
    }
    if (payload.schema !== 1 || payload.productCode !== PRODUCT || payload.type !== 'lifetime') {
      return { valid: false, reason: 'Lisensi bukan lisensi Lifetime untuk WA BLAST.' };
    }
    if (payload.deviceId !== expectedDeviceId) {
      return { valid: false, reason: 'Lisensi ini diterbitkan untuk Device ID lain.' };
    }
    if (payload.expiresAt) {
      const expiry = Date.parse(payload.expiresAt);
      if (!Number.isFinite(expiry) || Date.now() > expiry) {
        return { valid: false, reason: 'Lisensi sudah kedaluwarsa atau tanggalnya tidak valid.' };
      }
    }

    try {
      const publicKey = await getEkoPublicKey();
      const signature = decodeBase64(license.signature);
      const signedBytes = new TextEncoder().encode(JSON.stringify(payload));
      const valid = await crypto.subtle.verify({ name: 'Ed25519' }, publicKey, signature, signedBytes);
      return valid ? { valid: true, payload } : { valid: false, reason: 'Tanda tangan digital lisensi tidak sah.' };
    } catch (error) {
      return { valid: false, reason: error.message || 'Public key tidak dapat digunakan untuk verifikasi.' };
    }
  }

  async function verifyLegacyKey(licenseKey, expectedDeviceId) {
    try {
      const parts = String(licenseKey || '').trim().split('.');
      if (parts.length !== 2) return { valid: false, reason: 'Format License Key tidak valid.' };
      const payloadBytes = decodeBase64Url(parts[0]);
      const signature = decodeBase64Url(parts[1]);
      const payload = JSON.parse(new TextDecoder().decode(payloadBytes));
      if (payload.version !== 1 || payload.product !== LEGACY_PRODUCT || payload.licenseType !== 'lifetime') {
        return { valid: false, reason: 'Lisensi tidak cocok dengan produk WA BLAST.' };
      }
      if (payload.deviceId !== expectedDeviceId) return { valid: false, reason: 'License Key bukan untuk perangkat ini.' };
      const publicKey = await crypto.subtle.importKey('raw', decodeBase64Url(LEGACY_PUBLIC_KEY), { name: 'Ed25519' }, false, ['verify']);
      const valid = await crypto.subtle.verify({ name: 'Ed25519' }, publicKey, signature, payloadBytes);
      return valid ? { valid: true, payload } : { valid: false, reason: 'Tanda tangan lisensi tidak sah.' };
    } catch (_) {
      return { valid: false, reason: 'License Key tidak valid atau tidak dapat diverifikasi.' };
    }
  }

  function decodeLicenseCode(code) {
    const match = String(code || '').trim().match(/^EKO1\.([A-Za-z0-9_-]+)$/);
    if (!match) return null;
    try { return new TextDecoder().decode(decodeBase64Url(match[1])); }
    catch (_) { return null; }
  }

  async function verifyKey(value, expectedDeviceId) {
    const input = String(value || '').trim();
    if (input.startsWith('EKO1.')) {
      const json = decodeLicenseCode(input);
      if (!json) return { valid: false, reason: 'Kode lisensi tidak valid atau rusak.' };
      return verifyEkoLicense(json, expectedDeviceId);
    }
    if (input.startsWith('{')) return verifyEkoLicense(input, expectedDeviceId);
    return verifyLegacyKey(input, expectedDeviceId);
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
    getDeviceId, verifyKey, getStatus, requireActive,
    saveKey: key => chrome.storage.local.set({ [LICENSE_KEY]: String(key).trim() }),
    getKey: async () => (await chrome.storage.local.get(LICENSE_KEY))[LICENSE_KEY] || ''
  };
})();
