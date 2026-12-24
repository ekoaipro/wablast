document.addEventListener('DOMContentLoaded', () => {
  const fileInput = document.getElementById('contactFile');
  const importButton = document.getElementById('importContacts');
  const contactData = document.getElementById('contactData');
  const messageInput = document.getElementById('message');
  const manualName = document.getElementById('manualName');
  const manualPhone = document.getElementById('manualPhone');
  const addContactButton = document.getElementById('addContact');
  const contactLibrary = document.getElementById('contactLibrary');
  const contactCount = document.getElementById('contactCount');
  const selectAllContactsButton = document.getElementById('selectAllContacts');
  const clearContactSelectionButton = document.getElementById('clearContactSelection');
  const minIntervalInput = document.getElementById('minInterval');
  const maxIntervalInput = document.getElementById('maxInterval');
  const startButton = document.getElementById('startButton');
  const statusDiv = document.getElementById('status');
  const logList = document.getElementById('logList');
  const exportLogsButton = document.getElementById('exportLogs');
  const clearLogsButton = document.getElementById('clearLogs');
  const logSummary = document.getElementById('logSummary');
  let sendLogs = [];
  let savedContacts = [];
  let selectedPhones = new Set();

  let contacts = [];
  let currentIndex = 0;
  let isSending = false;
  let sendTimer = null;

  loadLogs();
  loadContacts();
  addContactButton.addEventListener('click', addManualContact);
  selectAllContactsButton.addEventListener('click', () => { selectedPhones = new Set(savedContacts.map(c => c.phone_number)); renderContactLibrary(); });
  clearContactSelectionButton.addEventListener('click', () => { selectedPhones.clear(); renderContactLibrary(); });
  exportLogsButton.addEventListener('click', exportLogs);
  clearLogsButton.addEventListener('click', clearLogs);
  importButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    try {
      const rows = file.name.toLowerCase().endsWith('.csv')
        ? parseCSV(await file.text())
        : await parseXLSX(await file.arrayBuffer());
      const imported = normalizeRows(rows);
      if (!imported.length) throw new Error('Tidak ada kontak valid. Pastikan file memiliki kolom Nama dan WA.');
      const added = mergeContacts(imported);
      await saveContacts();
      contactData.value = '';
      contacts = [];
      showStatus(imported.length + ' kontak dibaca, ' + added + ' kontak baru disimpan. Pilih kontak untuk blast.', 'success');
    } catch (error) {
      showStatus('Gagal membaca file: ' + error.message, 'error');
    } finally {
      fileInput.value = '';
    }
  });

  contactData.addEventListener('input', () => {
    contacts = normalizeRows(parseCSV(contactData.value));
  });

  startButton.addEventListener('click', () => {
    if (isSending) stopSending();
    else startSending();
  });

  function parseCSV(text) {
    const firstLine = (text.split(/\r?\n/, 1)[0] || '');
    const delimiters = [',', ';', '\t'];
    const delimiter = delimiters.sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"' && quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = !quoted;
      else if (ch === delimiter && !quoted) { row.push(cell.trim()); cell = ''; }
      else if ((ch === '\n' || ch === '\r') && !quoted) {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell.trim()); if (row.some(v => v)) rows.push(row);
        row = []; cell = '';
      } else cell += ch;
    }
    row.push(cell.trim()); if (row.some(v => v)) rows.push(row);
    return rows;
  }

  async function parseXLSX(buffer) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Browser tidak mendukung pembacaan XLSX. Simpan sebagai CSV UTF-8.');
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('File Excel tidak valid.');
    const count = view.getUint16(eocd + 10, true);
    let offset = view.getUint32(eocd + 16, true);
    const files = {};
    for (let i = 0; i < count; i++) {
      if (view.getUint32(offset, true) !== 0x02014b50) break;
      const method = view.getUint16(offset + 10, true);
      const compressedSize = view.getUint32(offset + 20, true);
      const nameLen = view.getUint16(offset + 28, true);
      const extraLen = view.getUint16(offset + 30, true);
      const commentLen = view.getUint16(offset + 32, true);
      const localOffset = view.getUint32(offset + 42, true);
      const name = new TextDecoder().decode(bytes.slice(offset + 46, offset + 46 + nameLen));
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + localNameLen + localExtraLen;
      const compressed = bytes.slice(start, start + compressedSize);
      let content;
      if (method === 0) content = compressed;
      else if (method === 8) {
        const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        content = new Uint8Array(await new Response(stream).arrayBuffer());
      } else throw new Error('Metode kompresi Excel tidak didukung.');
      files[name] = new TextDecoder().decode(content);
      offset += 46 + nameLen + extraLen + commentLen;
    }
    const workbook = new DOMParser().parseFromString(files['xl/workbook.xml'] || '', 'application/xml');
    const rels = new DOMParser().parseFromString(files['xl/_rels/workbook.xml.rels'] || '', 'application/xml');
    const firstSheet = workbook.getElementsByTagName('sheet')[0];
    if (!firstSheet) throw new Error('Sheet Excel kosong.');
    const relId = firstSheet.getAttribute('r:id');
    const relation = Array.from(rels.getElementsByTagName('Relationship')).find(r => r.getAttribute('Id') === relId);
    if (!relation) throw new Error('Sheet Excel tidak ditemukan.');
    const target = relation.getAttribute('Target').replace(/^\//, '').replace(/^xl\//, '');
    const sheetPath = 'xl/' + target;
    const sharedDoc = new DOMParser().parseFromString(files['xl/sharedStrings.xml'] || '<sst/>', 'application/xml');
    const shared = Array.from(sharedDoc.getElementsByTagName('si')).map(si => Array.from(si.getElementsByTagName('t')).map(t => t.textContent).join(''));
    const sheet = new DOMParser().parseFromString(files[sheetPath] || '', 'application/xml');
    const rows = [];
    for (const rowNode of Array.from(sheet.getElementsByTagName('row'))) {
      const row = [];
      for (const cell of Array.from(rowNode.getElementsByTagName('c'))) {
        const ref = cell.getAttribute('r') || '';
        const col = ref.match(/^[A-Z]+/);
        if (!col) continue;
        let index = 0;
        for (const char of col[0]) index = index * 26 + char.charCodeAt(0) - 64;
        index--;
        const valueNode = cell.getElementsByTagName('v')[0];
        const inline = cell.getElementsByTagName('is')[0];
        let value = valueNode ? valueNode.textContent : (inline ? Array.from(inline.getElementsByTagName('t')).map(t => t.textContent).join('') : '');
        if (cell.getAttribute('t') === 's') value = shared[Number(value)] || '';
        row[index] = value;
      }
      rows.push(row.map(v => v == null ? '' : String(v)));
    }
    return rows;
  }

  function normalizeRows(rows) {
    if (!rows.length) return [];
    const clean = value => String(value || '').trim().toLowerCase().replace(/[ _-]/g, '');
    const first = rows[0].map(clean);
    const find = names => first.findIndex(v => names.includes(v));
    let nameCol = find(['nama', 'name', 'fullname', 'namakontak']);
    const phoneCol = find(['wa', 'whatsapp', 'nomor', 'telepon', 'phone', 'phonenumber', 'nomortelepon', 'nohp', 'whatsappnumber']);
    let dataRows = rows;
    if (nameCol >= 0 || phoneCol >= 0) dataRows = rows.slice(1);
    else { nameCol = 0; phoneCol = 1; }
    if (phoneCol < 0) phoneCol = 1;
    if (nameCol < 0) nameCol = phoneCol === 0 ? 1 : 0;
    return dataRows.map(row => ({
      name: String(row[nameCol] || '').trim(),
      company_name: '',
      phone_number: String(row[phoneCol] || '').replace(/[^\d+]/g, '')
    })).filter(c => c.phone_number.replace(/\D/g, '').length >= 8);
  }

  async function loadContacts() {
    try {
      const stored = await storageGet('waBlastContacts', []);
      savedContacts = Array.isArray(stored) ? stored : [];
      selectedPhones = new Set(savedContacts.map(c => c.phone_number));
      renderContactLibrary();
    } catch (error) { showStatus('Tidak dapat membaca database kontak: ' + error.message, 'error'); }
  }

  function mergeContacts(items) {
    const map = new Map(savedContacts.map(c => [c.phone_number, c]));
    let added = 0;
    for (const item of items) {
      const phone = String(item.phone_number || '').replace(/\D/g, '');
      if (phone.length < 8) continue;
      if (!map.has(phone)) added++;
      map.set(phone, { name: item.name || phone, phone_number: phone });
      selectedPhones.add(phone);
    }
    savedContacts = Array.from(map.values());
    renderContactLibrary();
    return added;
  }

  async function saveContacts() {
    await storageSet('waBlastContacts', savedContacts);
    renderContactLibrary();
  }

  async function addManualContact() {
    const name = manualName.value.trim();
    const phone = manualPhone.value.replace(/\D/g, '');
    if (!name) return showStatus('Masukkan nama kontak.', 'error');
    if (phone.length < 8) return showStatus('Nomor WhatsApp minimal 8 digit dan gunakan kode negara.', 'error');
    const existed = savedContacts.some(c => c.phone_number === phone);
    mergeContacts([{ name, phone_number: phone }]);
    await saveContacts();
    manualName.value = '';
    manualPhone.value = '';
    showStatus(existed ? 'Kontak diperbarui.' : 'Kontak berhasil ditambahkan.', 'success');
  }

  function renderContactLibrary() {
    contactLibrary.replaceChildren();
    contactCount.textContent = savedContacts.length + ' kontak tersimpan · ' + selectedPhones.size + ' dipilih untuk blast';
    savedContacts.forEach(contact => {
      const row = document.createElement('label');
      row.className = 'contact-row';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = selectedPhones.has(contact.phone_number);
      check.addEventListener('change', () => {
        if (check.checked) selectedPhones.add(contact.phone_number);
        else selectedPhones.delete(contact.phone_number);
        contactCount.textContent = savedContacts.length + ' kontak tersimpan · ' + selectedPhones.size + ' dipilih untuk blast';
      });
      const label = document.createElement('span');
      label.textContent = contact.name + ' · ' + contact.phone_number;
      const remove = document.createElement('button');
      remove.type = 'button'; remove.textContent = 'Hapus';
      remove.addEventListener('click', async event => {
        event.preventDefault();
        savedContacts = savedContacts.filter(c => c.phone_number !== contact.phone_number);
        selectedPhones.delete(contact.phone_number);
        await saveContacts();
      });
      row.append(check, label, remove);
      contactLibrary.appendChild(row);
    });
    if (!savedContacts.length) contactLibrary.textContent = 'Belum ada kontak tersimpan.';
  }

  function startSending() {
    if (!messageInput.value.trim()) return showStatus('Isi template pesan terlebih dahulu.', 'error');
    const selectedContacts = savedContacts.filter(c => selectedPhones.has(c.phone_number));
    contacts = selectedContacts.length ? selectedContacts : normalizeRows(parseCSV(contactData.value));
    if (!contacts.length) return showStatus('Pilih kontak tersimpan atau tempel data kontak terlebih dahulu.', 'error');
    const minDelay = Number(minIntervalInput.value);
    const maxDelay = Number(maxIntervalInput.value);
    if (!Number.isInteger(minDelay) || !Number.isInteger(maxDelay) || minDelay < 1 || maxDelay < 1 || minDelay > 3600 || maxDelay > 3600) {
      return showStatus('Jeda harus berupa angka bulat antara 1 sampai 3600 detik.', 'error');
    }
    if (minDelay > maxDelay) return showStatus('Jeda minimum tidak boleh lebih besar dari jeda maksimum.', 'error');
    isSending = true;
    startButton.disabled = true;
    startButton.textContent = 'Menyiapkan Pengiriman...';
    chrome.runtime.sendMessage({ type: 'WA_BLAST_START', contacts, message: messageInput.value, minDelay, maxDelay })
      .then(() => {
        startButton.disabled = false;
        startButton.textContent = 'Hentikan Pengiriman';
        showStatus('Antrean dimulai. Proses berjalan di latar belakang.', 'success');
      }).catch(error => {
        isSending = false;
        startButton.disabled = false;
        startButton.textContent = 'Mulai Mengirim';
        showStatus('Tidak dapat memulai pengiriman: ' + error.message, 'error');
      });
  }

  function stopSending() {
    isSending = false;
    chrome.runtime.sendMessage({ type: 'WA_BLAST_STOP' }).catch(() => {});
    startButton.disabled = false;
    startButton.textContent = 'Mulai Mengirim';
    showStatus('Permintaan menghentikan pengiriman dikirim.', 'success');
  }

  chrome.runtime.onMessage.addListener(message => {
    if (message && message.type === 'WA_BLAST_STATUS') {
      showStatus(message.text, message.status || 'success');
      if (message.done || message.stopped) {
        isSending = false;
        startButton.disabled = false;
        startButton.textContent = 'Mulai Mengirim';
      }
    }
  });

  async function sendNextMessage() {
    if (!isSending) return;
    if (currentIndex >= contacts.length) {
      isSending = false;
      startButton.textContent = 'Mulai Mengirim';
      showStatus('Selesai. Memproses ' + contacts.length + ' kontak.', 'success');
      return;
    }
    const contact = contacts[currentIndex];
    const message = messageInput.value.replaceAll('[Name]', contact.name).replaceAll('[Company]', contact.company_name);
    try {
      if (!isValidPhoneNumber(contact.phone_number)) throw new Error('Nomor telepon tidak valid');
      let tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      let tab = tabs[0];
      if (!tab || !tab.url || !tab.url.includes('web.whatsapp.com')) {
        tab = await chrome.tabs.create({ url: 'https://web.whatsapp.com' });
        await new Promise(resolve => setTimeout(resolve, 8000));
      }
      const url = 'https://web.whatsapp.com/send?phone=' + encodeURIComponent(contact.phone_number.replace(/\D/g, '')) + '&text=' + encodeURIComponent(message);
      await chrome.tabs.update(tab.id, { url });
      await new Promise(resolve => setTimeout(resolve, 6000));
      const result = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: async () => {
          for (let attempt = 0; attempt < 30; attempt++) {
            const button = document.querySelector('button[aria-label="Send"], button[aria-label="Kirim"]');
            if (button && !button.disabled) { button.click(); return true; }
            await new Promise(resolve => setTimeout(resolve, 1000));
          }
          return false;
        }
      });
      const sent = Boolean(result[0] && result[0].result);
      const detail = sent
        ? 'Pesan terkirim; kolom pesan sudah kosong setelah tombol kirim ditekan.'
        : 'Tombol kirim tidak ditemukan.';
      await addLog(contact, sent ? 'Terkirim' : 'Gagal', detail);
      showStatus(sent ? 'Pesan terkirim untuk ' + (contact.name || contact.phone_number) : 'Tombol kirim tidak ditemukan untuk ' + (contact.name || contact.phone_number), sent ? 'success' : 'error');
    } catch (error) {
      await addLog(contact, 'Gagal', error.message);
      showStatus('Gagal memproses ' + (contact.name || contact.phone_number) + ': ' + error.message, 'error');
    }
    currentIndex++;
    if (isSending && currentIndex < contacts.length) {
      const minDelay = Number(minIntervalInput.value);
      const maxDelay = Number(maxIntervalInput.value);
      const delaySeconds = Math.floor(Math.random() * (maxDelay - minDelay + 1)) + minDelay;
      showStatus('Menunggu ' + delaySeconds + ' detik sebelum kontak berikutnya...', 'success');
      sendTimer = setTimeout(sendNextMessage, delaySeconds * 1000);
    } else if (isSending) {
      sendNextMessage();
    }
  }

  function isValidPhoneNumber(phone) {
    return typeof phone === 'string' && phone.replace(/\D/g, '').length >= 10;
  }
  async function storageGet(key, fallback) {
    if (globalThis.chrome && chrome.storage && chrome.storage.local) {
      const result = await chrome.storage.local.get({ [key]: fallback });
      return result[key];
    }
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  }

  async function storageSet(key, value) {
    if (globalThis.chrome && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ [key]: value });
      return;
    }
    localStorage.setItem(key, JSON.stringify(value));
  }

  async function loadLogs() {
    try {
      const storedLogs = await storageGet('waBlastLogs', []);
      sendLogs = Array.isArray(storedLogs) ? storedLogs : [];
      renderLogs();
    } catch (error) {
      showStatus('Tidak dapat membaca log lokal: ' + error.message, 'error');
    }
  }

  async function addLog(contact, status, detail) {
    const entry = {
      time: new Date().toISOString(),
      name: contact.name || '',
      company: contact.company_name || '',
      phone: contact.phone_number || '',
      status,
      detail: detail || ''
    };
    sendLogs.unshift(entry);
    sendLogs = sendLogs.slice(0, 5000);
    try {
      await storageSet('waBlastLogs', sendLogs);
    } catch (error) {
      showStatus('Log gagal disimpan: ' + error.message, 'error');
    }
    renderLogs();
  }

  function renderLogs() {
    if (!logList) return;
    logList.replaceChildren();
    const counts = sendLogs.reduce((acc, item) => {
      acc[item.status] = (acc[item.status] || 0) + 1;
      return acc;
    }, {});
    logSummary.textContent = 'Total: ' + sendLogs.length + ' | Terkirim: ' + ((counts['Terkirim'] || 0) + (counts['Diproses'] || 0)) + ' | Gagal: ' + (counts['Gagal'] || 0);
    sendLogs.slice(0, 100).forEach(item => {
      const line = document.createElement('div');
      line.className = 'log-entry';
      const heading = document.createElement('strong');
      heading.textContent = (item.status === 'Terkirim' ? '✓ ' : '✕ ') + (item.name || item.phone) + ' — ' + item.status;
      const meta = document.createElement('small');
      meta.textContent = new Date(item.time).toLocaleString() + ' · ' + item.phone;
      const detail = document.createElement('div');
      detail.textContent = item.detail || '';
      line.append(heading, meta, detail);
      logList.appendChild(line);
    });
    if (!sendLogs.length) {
      const empty = document.createElement('div');
      empty.textContent = 'Belum ada aktivitas pengiriman.';
      logList.appendChild(empty);
    }
  }

  function exportLogs() {
    if (!sendLogs.length) return showStatus('Belum ada log untuk diekspor.', 'error');
    const columns = ['Waktu', 'Nama', 'Perusahaan', 'Nomor Telepon', 'Status', 'Keterangan'];
    const rows = sendLogs.map(item => [item.time, item.name, item.company, item.phone, item.status, item.detail]);
    const csvCell = value => '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"';
    const csv = '\uFEFF' + [columns, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'laporan-wa-blast-' + new Date().toISOString().slice(0, 10) + '.csv';
    link.click();
    URL.revokeObjectURL(url);
    showStatus('Laporan CSV berhasil dibuat.', 'success');
  }

  async function clearLogs() {
    if (!confirm('Hapus seluruh log aktivitas WA BLAST?')) return;
    sendLogs = [];
    await storageSet('waBlastLogs', []);
    renderLogs();
    showStatus('Log aktivitas dihapus.', 'success');
  }

  function showStatus(message, type) {
    statusDiv.textContent = message;
    statusDiv.className = type;
  }
});
