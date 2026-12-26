(() => {
  const versionLabel = document.getElementById('extensionVersion');
  if (versionLabel && chrome.runtime && chrome.runtime.getManifest) {
    versionLabel.textContent = `versi ${chrome.runtime.getManifest().version}`;
  }

  const fileInput = document.getElementById('contactFile');
  const importButton = document.getElementById('importContacts');
  const contactData = document.getElementById('contactData');
  const messageInput = document.getElementById('message');

  const minIntervalInput = document.getElementById('minInterval');
  const maxIntervalInput = document.getElementById('maxInterval');
  const startButton = document.getElementById('startButton');
  const statusDiv = document.getElementById('status');
  const logList = document.getElementById('logList');
  const exportLogsButton = document.getElementById('exportLogs');
  const clearLogsButton = document.getElementById('clearLogs');
  const logSummary = document.getElementById('logSummary');

  const scheduleAtInput = document.getElementById('scheduleAt');
  const scheduleButton = document.getElementById('scheduleButton');
  const cancelScheduleButton = document.getElementById('cancelScheduleButton');
  const scheduleStatus = document.getElementById('scheduleStatus');

  let sendLogs = [];

  let contacts = [];
  let queueState = null;
  let busy = false;
  const pauseButton = document.getElementById('pauseButton');
  const resumeButton = document.getElementById('resumeButton');
  const stopButton = document.getElementById('stopButton');
  const progress = document.getElementById('queueProgress');
  // Hindari pemulihan status awal menimpa tombol jika pengguna sudah menekan Mulai.
  let queueActionStarted = false;

  loadLogs();

  // Perbarui Log Aktivitas saat service worker menyimpan hasil pengiriman.
  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes.waBlastLogs) loadLogs();
      if (changes.waBlastQueueState) renderQueue(changes.waBlastQueueState.newValue);
      if (changes.waBlastScheduledCampaign) renderSchedule(changes.waBlastScheduledCampaign.newValue);
    });
  }
  restoreQueueState();
  restoreScheduleState();
  scheduleButton.addEventListener('click', createSchedule);
  cancelScheduleButton.addEventListener('click', cancelSchedule);
  exportLogsButton.addEventListener('click', exportLogs);
  clearLogsButton.addEventListener('click', clearLogs);
  importButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('Ukuran file maksimal 5 MB.');
      const rows = file.name.toLowerCase().endsWith('.csv')
        ? parseCSV(await file.text())
        : await parseXLSX(await file.arrayBuffer());
      const imported = normalizeRows(rows);
      if (!imported.length) throw new Error('Tidak ada kontak valid. Pastikan file memiliki kolom Nama dan WA.');
      contactData.value = [['Nama', 'WA'], ...imported.map(c => [c.name, c.phone_number])]
        .map(row => row.map(quoteCell).join(',')).join('\n');
      contacts = imported;
      showStatus(imported.length + ' kontak berhasil dimuat. Periksa data sebelum memulai blast.', 'success');
    } catch (error) {
      showStatus('Gagal membaca file: ' + error.message, 'error');
    } finally {
      fileInput.value = '';
    }
  });
  contactData.addEventListener('input', () => {
    try { contacts = normalizeRows(parseCSV(contactData.value)); }
    catch (_) { contacts = []; }
  });

  startButton.addEventListener('click', startSending);
  pauseButton.addEventListener('click', () => queueCommand('WA_BLAST_PAUSE'));
  resumeButton.addEventListener('click', () => queueCommand('WA_BLAST_RESUME'));
  stopButton.addEventListener('click', () => {
    if (confirm('Hentikan campaign? Pesan yang sudah ditekan Kirim tidak dapat dibatalkan.')) queueCommand('WA_BLAST_STOP');
  });


  async function createSchedule() {
    scheduleButton.disabled = true;
    try {
      const response = await command({ type: 'WA_BLAST_SCHEDULE', ...readCampaign(), scheduleAt: new Date(scheduleAtInput.value).getTime() });
      renderSchedule(response.schedule);
    } catch (error) { showScheduleStatus(error.message, 'error'); }
    finally { scheduleButton.disabled = false; }
  }
  async function cancelSchedule() {
    cancelScheduleButton.disabled = true;
    try { renderSchedule((await command({ type: 'WA_BLAST_CANCEL_SCHEDULE' })).schedule); }
    catch (error) { showScheduleStatus(error.message, 'error'); }
    finally { cancelScheduleButton.disabled = false; }
  }
  async function restoreScheduleState() {
    try { renderSchedule((await chrome.storage.local.get('waBlastScheduledCampaign')).waBlastScheduledCampaign); }
    catch (error) { showScheduleStatus(error.message, 'error'); }
  }
  function renderSchedule(schedule) {
    const statuses = {
      scheduled: ['Jadwal tersimpan untuk ' + (schedule ? new Date(schedule.scheduleAt).toLocaleString() : '') + '. Panel boleh ditutup; Chrome harus tetap berjalan.', 'success'],
      started: ['Pengiriman terjadwal sedang berjalan.', 'info'], completed: ['Pengiriman terjadwal selesai.', 'success'],
      cancelled: ['Jadwal dibatalkan.', 'info'], missed: ['Jadwal terlewat.', 'warning'],
      failed: ['Jadwal gagal: ' + (schedule?.statusLabel || ''), 'error'], stopped: ['Jadwal dihentikan.', 'warning']
    };
    const [message, type] = statuses[schedule?.status] || ['Belum ada jadwal pengiriman.', 'info'];
    showScheduleStatus(message, type);
    cancelScheduleButton.style.display = ['scheduled','failed','missed'].includes(schedule?.status) ? 'block' : 'none';
  }

  function showScheduleStatus(message, type) {
    renderNotice(scheduleStatus, message, type, true);
  }

  function parseCSV(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    const delimiters = [',', ';', '\t'];
    const counts = Object.fromEntries(delimiters.map(d => [d, 0]));
    let inQuote = false;
    for (const ch of text) {
      if (ch === '"') inQuote = !inQuote;
      if (!inQuote && /[\r\n]/.test(ch)) break;
      if (!inQuote && delimiters.includes(ch)) counts[ch]++;
    }
    const delimiter = delimiters.sort((a,b) => counts[b]-counts[a])[0];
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
    if (quoted) throw new Error('CSV memiliki tanda kutip yang tidak ditutup.');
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
    const files = Object.create(null);
    let expanded = 0;
    if (count > 2000) throw new Error("File XLSX terlalu kompleks.");
    for (let i = 0; i < count; i++) {
      if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) throw new Error('Struktur ZIP Excel tidak valid.');
      const method = view.getUint16(offset + 10, true);
      const compressedSize = view.getUint32(offset + 20, true);
      expanded += view.getUint32(offset + 24, true);
      if (expanded > 30 * 1024 * 1024) throw new Error("Ukuran data XLSX terlalu besar.");
      const nameLen = view.getUint16(offset + 28, true);
      const extraLen = view.getUint16(offset + 30, true);
      const commentLen = view.getUint16(offset + 32, true);
      const localOffset = view.getUint32(offset + 42, true);
      const name = new TextDecoder().decode(bytes.slice(offset + 46, offset + 46 + nameLen));
      if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) throw new Error('Struktur ZIP Excel tidak valid.');
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + localNameLen + localExtraLen;
      if (start + compressedSize > bytes.length) throw new Error('File Excel terpotong.');
      const compressed = bytes.slice(start, start + compressedSize);
      let content;
      if (method === 0) content = compressed;
      else if (method === 8) {
        const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        const reader = stream.getReader();
        const chunks = []; let length = 0;
        const expected = view.getUint32(offset + 24, true);
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.length;
            if (length > expected || length > 30 * 1024 * 1024) throw new Error('Data XLSX melebihi batas.');
            chunks.push(value);
          }
        } finally { await reader.cancel().catch(() => {}); }
        content = new Uint8Array(length);
        let pos = 0; for (const chunk of chunks) { content.set(chunk, pos); pos += chunk.length; }
      } else throw new Error('Metode kompresi Excel tidak didukung.');
      if (content.length !== view.getUint32(offset + 24, true)) throw new Error('Ukuran entri XLSX tidak valid.');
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
        if (cell.getElementsByTagName('f').length) value = '';
        if ((!cell.getAttribute('t') || cell.getAttribute('t') === 'n') && /^[+-]?\d+(?:\.\d+)?[eE][+-]?\d+$/.test(value)) {
          const number = Number(value);
          value = Number.isSafeInteger(number) ? String(number) : '';
        }
        row[index] = value;
      }
      rows.push(row.map(v => v == null ? '' : String(v)));
    }
    return rows;
  }

  function quoteCell(value) { return '"' + String(value ?? '').replace(/"/g, '""') + '"'; }
  function normalizeRows(rows) {
    if (!rows.length) return [];
    const clean = value => String(value || '').trim().toLowerCase().replace(/[ _-]/g, '');
    const first = rows[0].map(clean);
    const find = names => first.findIndex(v => names.includes(v));
    let nameCol = find(['nama','name','fullname','namakontak']);
    let phoneCol = find(['wa','whatsapp','nomor','nomorwa','nomorwhatsapp','telepon','phone','phonenumber','nomortelepon','nohp','whatsappnumber']);
    const hasHeader = nameCol >= 0 || phoneCol >= 0;
    if (hasHeader && phoneCol < 0) throw new Error('Kolom Nomor WA tidak ditemukan.');
    if (!hasHeader) { nameCol = rows[0].length === 1 ? -1 : 0; phoneCol = rows[0].length === 1 ? 0 : 1; }
    const seen = new Set();
    const result = [];
    for (const row of hasHeader ? rows.slice(1) : rows) {
      const raw = String(row[phoneCol] || '').trim();
      const phone = raw.replace(/[+ ()-]/g, '');
      if (!/^\+?[\d ()-]+$/.test(raw) || !/^[1-9]\d{9,14}$/.test(phone))
        throw new Error('Nomor WA tidak valid. Gunakan format internasional 10–15 digit tanpa awalan 0.');
      if (seen.has(phone)) continue;
      seen.add(phone);
      result.push({ name: String(row[nameCol] || '').trim(), company_name: '', phone_number: phone });
    }
    return result;
  }
  function readCampaign() {
    if (!messageInput.value.trim()) throw new Error('Isi template pesan terlebih dahulu.');
    contacts = normalizeRows(parseCSV(contactData.value));
    if (!contacts.length) throw new Error('Import atau tempel data kontak terlebih dahulu.');
    return { contacts, message: messageInput.value, minDelay: Number(minIntervalInput.value), maxDelay: Number(maxIntervalInput.value) };
  }
  function renderQueue(state) {
    queueState = state;
    const running = Boolean(state?.running);
    startButton.disabled = running || busy;
    startButton.textContent = running ? 'Campaign Aktif' : 'Mulai Mengirim';
    pauseButton.disabled = !running || state.paused || busy;
    resumeButton.disabled = !running || !state.paused || busy;
    stopButton.disabled = !running || busy;
    progress.textContent = state ? (state.paused ? 'Dijeda' : running ? 'Berjalan' : state.phase === 'completed' ? 'Selesai' : 'Dihentikan') + ' · ' + state.index + '/' + state.contacts.length + ' kontak' : 'Belum ada campaign.';
  }
  async function restoreQueueState() {
    try {
      const stored = await chrome.storage.local.get('waBlastQueueState');
      if (!queueActionStarted) renderQueue(stored.waBlastQueueState);
    } catch (error) { showStatus(error.message, 'error'); }
  }
  async function command(message) {
    const response = await sendBackgroundMessage(message);
    if (!response?.ok) throw new Error(response?.error || 'Tidak ada konfirmasi dari background.');
    return response;
  }
  async function queueCommand(type, payload = {}) {
    if (busy) return;
    queueActionStarted = true; busy = true; renderQueue(queueState);
    try { renderQueue((await command({ type, ...payload })).state); }
    catch (error) { showStatus(error.message, 'error'); }
    finally { busy = false; renderQueue(queueState); }
  }
  function startSending() {
    try {
      const campaign = readCampaign();
      if (confirm('Pastikan setiap penerima mengharapkan pesan ini. Mulai campaign untuk ' + campaign.contacts.length + ' kontak?'))
        queueCommand('WA_BLAST_START', campaign);
    } catch (error) { showStatus(error.message, 'error'); }
  }

  function sendBackgroundMessage(message) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(message, response => {
          const runtimeError = chrome.runtime.lastError;
          if (runtimeError) {
            reject(new Error(runtimeError.message || 'Komunikasi dengan background gagal.'));
            return;
          }
          if (typeof response === 'undefined') {
            reject(new Error('Background tidak mengirim balasan. Muat ulang extension melalui chrome://extensions.'));
            return;
          }
          resolve(response);
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === 'WA_BLAST_STATUS') showStatus(message.text, message.status || 'info');
    if (message?.type === 'WA_BLAST_SCHEDULE_STATUS') showScheduleStatus(message.text, message.status || 'info');
  });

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

  function renderLogs() {
    if (!logList) return;
    logList.replaceChildren();
    const counts = sendLogs.reduce((acc, item) => {
      acc[item.status] = (acc[item.status] || 0) + 1;
      return acc;
    }, {});
    logSummary.textContent = 'Total: ' + sendLogs.length + ' | Terkirim: ' + (counts['Terkirim'] || 0) + ' | Tidak terkonfirmasi: ' + (counts['Tidak Terkonfirmasi'] || 0) + ' | Gagal: ' + (counts['Gagal'] || 0);
    sendLogs.slice(0, 100).forEach(item => {
      const line = document.createElement('div');
      line.className = 'log-entry';
      const heading = document.createElement('strong');
      heading.textContent = (item.status === 'Terkirim' ? '✓ ' : item.status === 'Tidak Terkonfirmasi' ? '⚠ ' : '✕ ') + (item.name || item.phone) + ' — ' + item.status;
      const meta = document.createElement('small');
      meta.textContent = new Date(item.time).toLocaleString() + ' · ' + item.phone;
      const detail = document.createElement('div');
      detail.textContent = item.status === 'Terkirim' ? '' : (item.detail || '');
      line.append(heading, meta);
      if (detail.textContent) line.appendChild(detail);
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
    const columns = ['Waktu', 'Nama', 'Nomor WA', 'Status', 'Keterangan'];
    const rows = sendLogs.map(item => [item.time, item.name, item.phone, item.status, item.status === 'Terkirim' ? '' : item.detail]);
    const csvCell = value => { const raw = String(value ?? ''); return quoteCell(/^[\s]*[=+\-@]/.test(raw) ? "'" + raw : raw); };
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
    if (!confirm('Hapus seluruh log aktivitas WABLAST WEB?')) return;
    sendLogs = [];
    await storageSet('waBlastLogs', []);
    renderLogs();
    showStatus('Log aktivitas dihapus.', 'success');
  }

  function showStatus(message, type) {
    renderNotice(statusDiv, message, type, false);
  }

  function renderNotice(element, message, type, isSchedule) {
    if (!element) return;
    let kind = ['success', 'error', 'warning', 'info'].includes(type) ? type : 'info';
    // Empty schedule is always informational, even if an older background message labels it success.
    if (isSchedule && /^Belum ada jadwal/i.test(String(message || '').trim())) kind = 'info';
    const icons = { success: '✓', error: '!', warning: '⚠', info: 'i' };
    let title = kind === 'success' ? 'Berhasil' : kind === 'error' ? 'Terjadi Kesalahan' : kind === 'warning' ? 'Perhatian' : 'Informasi';
    let body = String(message || '');
    let detail = '';

    if (isSchedule && kind === 'success' && body.startsWith('Jadwal tersimpan untuk ')) {
      title = 'Jadwal Berhasil Disimpan!';
      const parts = body.match(/^Jadwal tersimpan untuk (.+?)\. Panel boleh ditutup; Chrome harus tetap berjalan\.?$/);
      if (parts) {
        body = 'Pengiriman pesan sudah masuk ke antrean terjadwal.';
        detail = '📅 ' + parts[1] + '\n⏱ Chrome harus tetap berjalan agar pengiriman diproses sesuai jadwal.';
      } else {
        body = body.replace('Jadwal tersimpan untuk ', 'Waktu pengiriman: ');
      }
    } else if (isSchedule && kind === 'success' && body.includes('Jadwal pengiriman dibatalkan')) {
      title = 'Jadwal Dibatalkan';
      body = 'Jadwal pengiriman berhasil dibatalkan.';
    } else if (isSchedule && kind === 'info' && body.includes('Belum ada jadwal')) {
      title = 'Belum Ada Jadwal';
    } else if (isSchedule && kind === 'success' && body.startsWith('Menunggu jadwal:')) {
      title = 'Jadwal Sedang Menunggu';
    } else if (body.startsWith('Aktivitas') || body.startsWith('Pengiriman')) {
      title = kind === 'success' ? 'Proses Berjalan' : title;
    }

    element.className = 'notice-card ' + kind;
    element.replaceChildren();

    const icon = document.createElement('span');
    icon.className = 'notice-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = icons[kind];

    const content = document.createElement('div');
    content.className = 'notice-content';

    const heading = document.createElement('strong');
    heading.className = 'notice-title';
    heading.textContent = title;

    const paragraph = document.createElement('p');
    paragraph.className = 'notice-message';
    paragraph.textContent = body;

    content.append(heading, paragraph);
    if (detail) {
      const extra = document.createElement('span');
      extra.className = 'notice-detail';
      extra.style.whiteSpace = 'pre-line';
      extra.textContent = detail;
      content.append(extra);
    }
    element.append(icon, content);
    element.hidden = false;
  }
})();
