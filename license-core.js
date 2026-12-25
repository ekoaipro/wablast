(function () {
  'use strict';

  const LICENSE_MANAGER = 'https://ekolicensemanager.vercel.app';
  const PRODUCT_CODE = 'WCRX';
  const DEVICE_KEY = 'waBlastDeviceId';
  const LICENSE_KEY = 'waBlastLicenseKey';
  const PUBLIC_KEY_CACHE = 'waBlastLicensePublicKey';

  function decodeBase64Url(value) {
    const normalized = String(value).replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
    const binary = atob(padded);
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  }

  function decodeBase64(value) {
    const binary = atob(String(value));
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

  async function restoreDeviceIdFromLicenseKey(licenseCode) {
    const code = String(licenseCode || '').trim();
    if (!code.startsWith('EKO1.')) throw new Error('Format License Key tidak dikenali.');
    const envelope = JSON.parse(new TextDecoder().decode(decodeBase64Url(code.slice(5))));
    const restoredId = envelope && envelope.payload && envelope.payload.deviceId;
    if (typeof restoredId !== 'string' || !/^[A-F0-9]{32}$/i.test(restoredId)) {
      throw new Error('Device ID pada License Key tidak valid.');
    }
    // Jangan simpan Device ID sebelum tanda tangan License Key diverifikasi.
    return restoredId.toUpperCase();
  }

  async function saveDeviceId(deviceId) {
    if (typeof deviceId !== 'string' || !/^[A-F0-9]{32}$/i.test(deviceId)) {
      throw new Error('Device ID tidak valid.');
    }
    await chrome.storage.local.set({ [DEVICE_KEY]: deviceId.toUpperCase() });
  }

  async function getPublicKey(forceRefresh = false) {
    const cached = await chrome.storage.local.get(PUBLIC_KEY_CACHE);
    if (!forceRefresh && cached[PUBLIC_KEY_CACHE]) return cached[PUBLIC_KEY_CACHE];

    const response = await fetch(LICENSE_MANAGER + '/api/public-key', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    });
    if (!response.ok) {
      throw new Error('Tidak dapat terhubung ke Eko License Manager untuk mengambil public key.');
    }
    const data = await response.json();
    if (data.algorithm !== 'Ed25519' || typeof data.publicKey !== 'string') {
      throw new Error('Public key dari License Manager tidak valid.');
    }
    await chrome.storage.local.set({ [PUBLIC_KEY_CACHE]: data.publicKey });
    return data.publicKey;
  }

  async function importPublicKey(pem) {
    const base64 = String(pem).replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g, '');
    return crypto.subtle.importKey(
      'spki',
      decodeBase64(base64),
      { name: 'Ed25519' },
      false,
      ['verify']
    );
  }

  async function verifyKey(licenseCode, expectedDeviceId, options = {}) {
    try {
      const code = String(licenseCode || '').trim();
      if (!code.startsWith('EKO1.')) {
        return { valid: false, reason: 'Format License Key tidak dikenali. Gunakan key dari Eko License Manager.' };
      }

      const encoded = code.slice(5);
      const envelope = JSON.parse(new TextDecoder().decode(decodeBase64Url(encoded)));
      const payload = envelope && envelope.payload;
      if (!payload || envelope.algorithm !== 'Ed25519' || typeof envelope.signature !== 'string') {
        return { valid: false, reason: 'Struktur License Key tidak valid.' };
      }
      if (payload.schema !== 1 || payload.productCode !== PRODUCT_CODE) {
        return { valid: false, reason: 'Lisensi tidak cocok dengan produk WA BLAST CHROME (WCRX).' };
      }
      if (payload.deviceId !== expectedDeviceId) {
        return { valid: false, reason: 'License Key bukan untuk komputer ini.' };
      }
      if (!['lifetime', 'term'].includes(payload.type)) {
        return { valid: false, reason: 'Jenis lisensi tidak dikenali.' };
      }
      if (payload.type === 'term') {
        const expiry = Date.parse(payload.expiresAt || '');
        if (!Number.isFinite(expiry) || Date.now() > expiry) {
          return { valid: false, reason: 'Masa berlaku lisensi telah berakhir.' };
        }
      }

      let pem = options.publicKey;
      if (!pem) {
        const cached = await chrome.storage.local.get(PUBLIC_KEY_CACHE);
        pem = cached[PUBLIC_KEY_CACHE];
      }
      if (!pem && options.allowNetwork !== false) pem = await getPublicKey();
      if (!pem) return { valid: false, reason: 'Public key belum tersedia. Hubungkan internet untuk aktivasi pertama.' };

      const publicKey = await importPublicKey(pem);
      const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
      const signature = decodeBase64(envelope.signature);
      const valid = await crypto.subtle.verify({ name: 'Ed25519' }, publicKey, signature, payloadBytes);
      if (!valid) return { valid: false, reason: 'Tanda tangan lisensi tidak sah.' };
      return { valid: true, payload };
    } catch (error) {
      return { valid: false, reason: error.message || 'License Key tidak valid atau tidak dapat diverifikasi.' };
    }
  }

  async function getStatus() {
    const data = await chrome.storage.local.get([DEVICE_KEY, LICENSE_KEY, PUBLIC_KEY_CACHE]);
    if (!data[DEVICE_KEY] || !data[LICENSE_KEY]) {
      return { valid: false, reason: 'Aplikasi belum diaktivasi.' };
    }
    return verifyKey(data[LICENSE_KEY], data[DEVICE_KEY], {
      publicKey: data[PUBLIC_KEY_CACHE],
      allowNetwork: false
    });
  }

  async function requireActive() {
    const status = await getStatus();
    if (!status.valid) throw new Error('Lisensi WA BLAST belum aktif. Silakan aktivasi menggunakan License Key dari Eko License Manager.');
    return status;
  }

  globalThis.WABlastLicense = {
    getDeviceId,
    restoreDeviceIdFromLicenseKey,
    saveDeviceId,
    getPublicKey,
    verifyKey,
    getStatus,
    requireActive,
    saveKey: key => chrome.storage.local.set({ [LICENSE_KEY]: String(key).trim() }),
    getKey: async () => (await chrome.storage.local.get(LICENSE_KEY))[LICENSE_KEY] || '',
    getProductCode: () => PRODUCT_CODE
  };
})();