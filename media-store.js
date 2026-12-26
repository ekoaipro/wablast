// Local attachment storage shared by the side panel and MV3 service worker.
// The queue/schedule stores only metadata, not a second copy of the file.
globalThis.WABlastMedia = (() => {
  const MAX_BYTES = 10 * 1024 * 1024;
  const imageTypes = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp'
  };
  const documentTypes = {
    pdf: 'application/pdf', doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    txt: 'text/plain', csv: 'text/csv'
  };

  function describe(file, kind) {
    if (!file || !['image', 'document'].includes(kind)) throw new Error('Pilih gambar atau dokumen terlebih dahulu.');
    const ext = String(file.name || '').split('.').pop().toLowerCase();
    const types = kind === 'image' ? imageTypes : documentTypes;
    const type = Object.hasOwn(types, ext) && types[ext];
    if (!type) throw new Error(kind === 'image' ? 'Gunakan JPG, PNG, atau WEBP.' : 'Format dokumen belum didukung.');
    if (!Number.isInteger(file.size) || file.size < 1 || file.size > MAX_BYTES) {
      throw new Error('Ukuran lampiran harus lebih dari 0 dan maksimal 10 MB.');
    }
    return { kind, name: file.name, type, size: file.size };
  }

  function open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('waBlastMedia', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('attachments', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function transaction(mode, operation) {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('attachments', mode);
        const request = operation(tx.objectStore('attachments'));
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = tx.onabort = () => reject(tx.error || request.error || new Error('Penyimpanan lampiran gagal.'));
      });
    } finally {
      db.close();
    }
  }

  async function save(file, kind) {
    const metadata = { ...describe(file, kind), id: crypto.randomUUID() };
    await transaction('readwrite', store => store.put({
      ...metadata, blob: file.slice(0, file.size, metadata.type)
    }));
    return metadata;
  }

  async function get(metadata) {
    if (!metadata || typeof metadata.id !== 'string') throw new Error('Referensi lampiran tidak valid.');
    const record = await transaction('readonly', store => store.get(metadata.id));
    if (!record || !record.blob || record.blob.size !== metadata.size ||
        record.kind !== metadata.kind || record.name !== metadata.name || record.type !== metadata.type) {
      throw new Error('File lampiran tidak tersedia. Pilih ulang file dan buat campaign baru.');
    }
    describe(record, record.kind);
    return record;
  }

  async function payload(metadata) {
    const record = await get(metadata);
    const bytes = new Uint8Array(await record.blob.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 16384) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
    }
    return { kind: record.kind, name: record.name, type: record.type, base64: btoa(binary) };
  }

  async function remove(metadata) {
    if (metadata && typeof metadata.id === 'string') {
      await transaction('readwrite', store => store.delete(metadata.id));
    }
  }

  return { describe, save, get, payload, remove, MAX_BYTES };
})();
