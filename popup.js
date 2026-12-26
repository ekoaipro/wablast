(() => {
  const PANEL_BUILD = '1.8.5';
  const versionLabel = document.getElementById('extensionVersion');
  const mediaBuildStatus = document.getElementById('mediaBuildStatus');
  if (versionLabel && chrome.runtime && chrome.runtime.getManifest) {
    versionLabel.textContent = `versi ${chrome.runtime.getManifest().version}`;
  }

  const fileInput = document.getElementById('contactFile');
  const importButton = document.getElementById('importContacts');
  const contactData = document.getElementById('contactData');
  const messageInput = document.getElementById('message');
  const dynamicVariables = document.getElementById('dynamicVariables');
  const messageType = document.getElementById('messageType');
  const mediaFields = document.getElementById('mediaFields');
  const mediaInput = document.getElementById('mediaFile');
  const mediaInfo = document.getElementById('mediaInfo');
  const mediaHelp = document.getElementById('mediaHelp');
  const mediaPreview = document.getElementById('mediaPreview');
  const removeMedia = document.getElementById('removeMedia');
  const messageLabel = document.getElementById('messageLabel');
  let selectedFile = null;
  let previewUrl = null;
  let creatingCampaign = false;
  let matchingMediaBuild = false;

  async function checkMediaBuild() {
    try {
      const result = await sendBackgroundMessage({ type: 'WA_BLAST_GET_BUILD' });
      matchingMediaBuild = Boolean(result?.ok && result.manifestVersion === PANEL_BUILD &&
        result.backgroundBuild === PANEL_BUILD && result.mediaBuild === PANEL_BUILD);
      mediaBuildStatus.textContent = 'Panel ' + PANEL_BUILD + ' | Background ' + (result?.backgroundBuild || '-') +
        ' | Media ' + (result?.mediaBuild || '-') + (matchingMediaBuild ? ' ✓ Sinkron' : ' — Tidak sinkron');
    } catch (_) {
      matchingMediaBuild = false;
      mediaBuildStatus.textContent = 'Panel ' + PANEL_BUILD + ' | Background/media lama atau tidak merespons.';
    }
    mediaBuildStatus.style.color = matchingMediaBuild ? '#087a3b' : '#b42318';
    return matchingMediaBuild;
  }

  async function requireMediaBuild(draft) {
    if (draft.kind === 'text') return;
    if (!(await checkMediaBuild())) {
      throw new Error('Versi background/media belum sinkron. Hentikan antrean, tutup panel, timpa seluruh file extension dan Reload melalui chrome://extensions.');
    }
  }

  function clearMedia(resetInput = true) {
    selectedFile = null;
    if (resetInput !== false) mediaInput.value = '';
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    mediaPreview.removeAttribute('src');
    mediaPreview.hidden = true;
    removeMedia.hidden = true;
    mediaInfo.textContent = 'Belum ada file dipilih.';
  }

  function updateMediaMode() {
    clearMedia();
    const kind = messageType.value;
    mediaFields.hidden = kind === 'text';
    messageLabel.textContent = kind === 'text' ? 'Template Pesan' : 'Caption (opsional)';
    messageInput.placeholder = kind === 'text' ? 'Halo [Nama], kami ingin menawarkan layanan.' : 'Halo [Nama], berikut lampirannya.';
    mediaInput.accept = kind === 'image' ? '.jpg,.jpeg,.png,.webp' : '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv';
    mediaHelp.textContent = (kind === 'image' ? 'JPG, PNG, WEBP' : 'PDF, Word, Excel, PowerPoint, TXT, CSV') + ' • Maks. 10 MB';
  }
  messageType.addEventListener('change', updateMediaMode);
  removeMedia.addEventListener('click', clearMedia);
  mediaInput.addEventListener('change', () => {
    const file = mediaInput.files && mediaInput.files[0];
    clearMedia(false);
    if (!file) return;
    try {
      const metadata = WABlastMedia.describe(file, messageType.value);
      selectedFile = file;
      mediaInfo.textContent = metadata.name + ' (' + (metadata.size / 1024 / 1024).toFixed(2) + ' MB)';
      removeMedia.hidden = false;
      if (metadata.kind === 'image') {
        previewUrl = URL.createObjectURL(file);
        mediaPreview.src = previewUrl;
        mediaPreview.hidden = false;
      }
    } catch (error) {
      mediaInput.value = '';
      mediaInfo.textContent = error.message;
      showStatus(error.message, 'error');
    }
  });
  updateMediaMode();

  function validateMessage() {
    if (messageType.value === 'text') {
      if (!messageInput.value.trim()) return 'Isi template pesan terlebih dahulu.';
    } else {
      try { WABlastMedia.describe(selectedFile, messageType.value); }
      catch (error) { return error.message; }
    }
    return '';
  }

  function captureDraft() {
    return { kind: messageType.value, file: selectedFile, caption: messageInput.value };
  }

  async function saveMediaForCampaign(draft) {
    return draft.kind === 'text' ? null : WABlastMedia.save(draft.file, draft.kind);
  }

  async function releaseMediaUnlessInUse(media) {
    if (!media) return;
    try {
      const stored = await chrome.storage.local.get(['waBlastQueueState', 'waBlastScheduledCampaign']);
      if (stored.waBlastQueueState?.media?.id !== media.id && stored.waBlastScheduledCampaign?.media?.id !== media.id) {
        await WABlastMedia.remove(media);
      }
    } catch (error) { console.warn('Pembersihan lampiran gagal:', error); }
  }

  async function removeScheduledMedia(schedule) {
    if (schedule.media) {
      const media = schedule.media;
      delete schedule.media;
      await chrome.storage.local.set({ waBlastScheduledCampaign: schedule });
      await releaseMediaUnlessInUse(media);
    }
  }

  // Sisipkan variabel pada posisi kursor tanpa menghapus isi template yang sudah ada.
  document.querySelectorAll('.variable-chip').forEach(button => {
    button.addEventListener('click', () => {
      const variable = button.dataset.variable || '';
      const start = messageInput.selectionStart ?? messageInput.value.length;
      const end = messageInput.selectionEnd ?? start;
      messageInput.setRangeText(variable, start, end, 'end');
      messageInput.focus();
    });
  });

  const minIntervalInput = document.getElementById('minInterval');
  const maxIntervalInput = document.getElementById('maxInterval');
  const startButton = document.getElementById('startButton');
  const stopButton = document.getElementById('stopButton');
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
  let currentIndex = 0;
  let isSending = false;
  let sendTimer = null;
  // Hindari pemulihan status awal menimpa tombol jika pengguna sudah menekan Mulai.
  let queueActionStarted = false;

  loadLogs();

  // Perbarui Log Aktivitas saat service worker menyimpan hasil pengiriman.
  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') return;
      if (changes.waBlastLogs) loadLogs();
      if (changes.waBlastQueueState) syncQueueControls(changes.waBlastQueueState.newValue);
    });
  }
  restoreQueueState();
  restoreScheduleState();
  checkMediaBuild();
  scheduleButton.addEventListener('click', createSchedule);
  cancelScheduleButton.addEventListener('click', cancelSchedule);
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
      contactData.value = rows.map(row => row.map(csvCell).join(',')).join('\n');
      contacts = imported;
      renderDynamicVariables(rows);
      const extraCount = rows.length ? Math.max(0, rows[0].length - 2) : 0;
      showStatus(imported.length + ' kontak berhasil dimuat' + (extraCount ? ' dengan ' + extraCount + ' kolom tambahan' : '') + '. Periksa data sebelum memulai blast.', 'success');
    } catch (error) {
      showStatus('Gagal membaca file: ' + error.message, 'error');
    } finally {
      fileInput.value = '';
    }
  });
  contactData.addEventListener('input', () => {
    const rows = parseCSV(contactData.value);
    contacts = normalizeRows(rows);
    renderDynamicVariables(rows);
  });

  startButton.addEventListener('click', startSending);
  stopButton.addEventListener('click', async () => {
    stopButton.disabled = true;
    try {
      const response = await sendBackgroundMessage({ type: 'WA_BLAST_STOP' });
      if (!response?.ok) throw new Error(response?.error || 'Background tidak mengonfirmasi Stop.');
      syncQueueControls(null);
      showStatus('Pengiriman dihentikan. Jika file sudah diklik Kirim, periksa chat sebelum mengulang.', 'info');
    } catch (error) {
      showStatus('Gagal menghentikan pengiriman: ' + error.message, 'error');
    } finally { stopButton.disabled = false; }
  });


  async function createSchedule() {
    if (creatingCampaign) return;
    const messageError = validateMessage();
    if (messageError) return showScheduleStatus(messageError, 'error');
    const scheduledContacts = normalizeRows(parseCSV(contactData.value));
    if (!scheduledContacts.length) return showScheduleStatus('Import atau tempel data kontak terlebih dahulu.', 'error');
    const minDelay = Number(minIntervalInput.value);
    const maxDelay = Number(maxIntervalInput.value);
    if (!Number.isInteger(minDelay) || !Number.isInteger(maxDelay) || minDelay < 5 || maxDelay > 60 || minDelay > maxDelay) {
      return showScheduleStatus('Jeda harus 5 sampai 60 detik dan minimum tidak boleh melebihi maksimum.', 'error');
    }
    if (!scheduleAtInput.value) return showScheduleStatus('Pilih tanggal dan jam pengiriman.', 'error');
    const scheduleAt = new Date(scheduleAtInput.value).getTime();
    if (!Number.isFinite(scheduleAt) || scheduleAt < Date.now() + 60000) {
      return showScheduleStatus('Pilih waktu minimal 1 menit dari sekarang.', 'error');
    }
    const draft = captureDraft();
    creatingCampaign = true;
    scheduleButton.disabled = true;
    let media = null;
    try {
      await WABlastLicense.requireActive();
      await requireMediaBuild(draft);
      // Simpan jadwal langsung dari panel. Ini menghindari kegagalan message port
      // ketika service worker baru dibangunkan oleh Chrome.
      const stored = await chrome.storage.local.get({
        waBlastQueueState: null,
        waBlastScheduledCampaign: null
      });
      if (stored.waBlastQueueState && stored.waBlastQueueState.running) {
        throw new Error('Masih ada pengiriman aktif. Selesaikan atau hentikan dahulu.');
      }
      const previousSchedule = stored.waBlastScheduledCampaign;
      if (previousSchedule && previousSchedule.status === 'scheduled') {
        if (Number(previousSchedule.scheduleAt) <= Date.now()) {
          previousSchedule.status = 'missed';
          previousSchedule.statusLabel = 'Terlewat - waktu jadwal sudah lewat';
          previousSchedule.missedAt = Date.now();
          await chrome.storage.local.set({ waBlastScheduledCampaign: previousSchedule });
          await chrome.alarms.clear('waBlastScheduledStart');
          await removeScheduledMedia(previousSchedule);
        } else {
          throw new Error('Masih ada jadwal aktif. Batalkan jadwal lama terlebih dahulu.');
        }
      }
      media = await saveMediaForCampaign(draft);
      const schedule = {
        status: 'scheduled',
        statusLabel: 'Menunggu',
        scheduleAt,
        contacts: scheduledContacts,
        message: draft.caption,
        media,
        minDelay,
        maxDelay,
        createdAt: Date.now()
      };
      await chrome.storage.local.set({ waBlastScheduledCampaign: schedule });
      try {
        await chrome.alarms.create('waBlastScheduledStart', { when: scheduleAt });
        await chrome.alarms.create('waBlastScheduleWatchdog', { periodInMinutes: 1 });
      } catch (alarmError) {
        await chrome.storage.local.remove('waBlastScheduledCampaign');
        throw alarmError;
      }
      showScheduleStatus('Jadwal tersimpan untuk ' + new Date(scheduleAt).toLocaleString() + '. Panel boleh ditutup; Chrome harus tetap berjalan.', 'success');
      cancelScheduleButton.style.display = 'block';
    } catch (error) {
      showScheduleStatus('Gagal membuat jadwal: ' + error.message, 'error');
    } finally {
      await releaseMediaUnlessInUse(media);
      creatingCampaign = false;
      scheduleButton.disabled = false;
    }
  }

  async function cancelSchedule() {
    cancelScheduleButton.disabled = true;
    try {
      const stored = await chrome.storage.local.get('waBlastScheduledCampaign');
      const schedule = stored.waBlastScheduledCampaign;
      if (!schedule || !['scheduled', 'missed', 'failed'].includes(schedule.status)) {
        throw new Error('Tidak ada jadwal aktif atau tertinggal untuk dibatalkan.');
      }
      await chrome.alarms.clear('waBlastScheduledStart');
      await chrome.alarms.clear('waBlastScheduleWatchdog');
      schedule.status = 'cancelled';
      schedule.statusLabel = 'Dibatalkan';
      schedule.cancelledAt = Date.now();
      await chrome.storage.local.set({ waBlastScheduledCampaign: schedule });
      await removeScheduledMedia(schedule);
      showScheduleStatus('Jadwal pengiriman dibatalkan.', 'success');
      cancelScheduleButton.style.display = 'none';
    } catch (error) {
      showScheduleStatus('Gagal membatalkan jadwal: ' + error.message, 'error');
    } finally {
      cancelScheduleButton.disabled = false;
    }
  }

  async function restoreScheduleState() {
    try {
      // Baca langsung dari storage agar pemulihan jadwal tidak bergantung pada
      // message port service worker yang dapat tertutup saat Chrome membangunkannya.
      const stored = await chrome.storage.local.get('waBlastScheduledCampaign');
      const schedule = stored.waBlastScheduledCampaign;
      if (schedule && schedule.status === 'scheduled' && Number(schedule.scheduleAt) <= Date.now()) {
        schedule.status = 'missed';
        schedule.statusLabel = 'Terlewat - waktu jadwal sudah lewat';
        schedule.missedAt = Date.now();
        await chrome.storage.local.set({ waBlastScheduledCampaign: schedule });
        await chrome.alarms.clear('waBlastScheduledStart');
        await removeScheduledMedia(schedule);
        showScheduleStatus('Jadwal lama terlewat dan tidak berjalan. Batalkan jadwal tersebut atau buat jadwal baru.', 'error');
        cancelScheduleButton.style.display = 'block';
      } else if (schedule && schedule.status === 'scheduled') {
        scheduleAtInput.value = new Date(schedule.scheduleAt - new Date().getTimezoneOffset() * 60000).toISOString().slice(0,16);
        showScheduleStatus('Jadwal tersimpan untuk ' + new Date(schedule.scheduleAt).toLocaleString() + '. Panel boleh ditutup; Chrome harus tetap berjalan.', 'success');
        cancelScheduleButton.style.display = 'block';
      } else if (schedule && schedule.status) {
        const statusMessages = {
          started: ['Pengiriman terjadwal sedang dimulai.', 'info'],
          completed: ['Pengiriman terjadwal telah selesai.', 'success'],
          cancelled: ['Jadwal pengiriman sudah dibatalkan.', 'info'],
          missed: ['Jadwal terlewat dan tidak dijalankan.', 'warning'],
          failed: ['Jadwal gagal dijalankan: ' + (schedule.statusLabel || 'terjadi kesalahan') + '.', 'error'],
          stopped: ['Pengiriman terjadwal dihentikan.', 'warning']
        };
        const state = statusMessages[schedule.status] || ['Status jadwal: ' + (schedule.statusLabel || schedule.status) + '.', 'info'];
        showScheduleStatus(state[0], state[1]);
        cancelScheduleButton.style.display = ['missed', 'failed'].includes(schedule.status) ? 'block' : 'none';
      } else {
        showScheduleStatus('Belum ada jadwal pengiriman.', 'info');
        cancelScheduleButton.style.display = 'none';
      }
    } catch (error) {
      showScheduleStatus('Tidak dapat memulihkan jadwal dari penyimpanan: ' + error.message, 'error');
    }
  }

  function showScheduleStatus(message, type) {
    renderNotice(scheduleStatus, message, type, true);
  }

  function parseCSV(text) {
    text = String(text || '');
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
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

  function csvCell(value) {
    return '"' + String(value == null ? '' : value).replace(/"/g, '""') + '"';
  }

  function renderDynamicVariables(rows) {
    if (!dynamicVariables) return;
    dynamicVariables.replaceChildren();
    if (!rows.length) return;
    const headers = rows[0];
    const clean = value => String(value || '').trim().toLowerCase().replace(/[\s_.-]/g, '');
    const nameCol = headers.findIndex(v => ['nama', 'name', 'fullname', 'namakontak', 'contactname'].includes(clean(v)));
    const phoneCol = headers.findIndex(v => ['wa', 'whatsapp', 'nomor', 'nomorwa', 'nowa', 'nomorwhatsapp', 'telepon', 'phone', 'phonenumber', 'nomortelepon', 'nohp', 'hp', 'mobile', 'mobilephone', 'whatsappnumber'].includes(clean(v)));
    if (nameCol < 0 && phoneCol < 0) return;
    headers.forEach((header, index) => {
      const label = String(header || '').trim();
      if (!label || index === nameCol || index === phoneCol || ['company', 'companyname', 'perusahaan'].includes(clean(label))) return;
      const token = '[' + label + ']';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'variable-chip';
      button.dataset.variable = token;
      button.textContent = token;
      button.addEventListener('click', () => {
        const start = messageInput.selectionStart ?? messageInput.value.length;
        const end = messageInput.selectionEnd ?? start;
        messageInput.setRangeText(token, start, end, 'end');
        messageInput.focus();
      });
      dynamicVariables.appendChild(button);
    });
  }

  function normalizeRows(rows) {
    if (!rows.length) return [];
    const clean = value => String(value || '').trim().toLowerCase().replace(/[\s_.-]/g, '');
    const first = rows[0].map(clean);
    const find = names => first.findIndex(v => names.includes(v));
    let nameCol = find(['nama', 'name', 'fullname', 'namakontak', 'contactname']);
    let phoneCol = find(['wa', 'whatsapp', 'nomor', 'nomorwa', 'nowa', 'nomorwhatsapp', 'telepon', 'phone', 'phonenumber', 'nomortelepon', 'nohp', 'hp', 'mobile', 'mobilephone', 'whatsappnumber']);
    let headers = rows[0];
    let dataRows = rows;
    const hasHeaders = nameCol >= 0 || phoneCol >= 0;
    if (hasHeaders) dataRows = rows.slice(1);
    else {
      nameCol = 0;
      phoneCol = 1;
      headers = ['Nama', 'WA', ...rows[0].slice(2).map((_, i) => 'Kolom ' + (i + 3))];
    }
    if (phoneCol < 0) phoneCol = 1;
    if (nameCol < 0) nameCol = phoneCol === 0 ? 1 : 0;
    const reserved = new Set([nameCol, phoneCol]);
    return dataRows.map(row => {
      const customFields = {};
      headers.forEach((header, index) => {
        const key = String(header || '').trim();
        if (key && !reserved.has(index)) customFields[key] = String(row[index] == null ? '' : row[index]).trim();
      });
      const companyIndex = headers.findIndex(header => ['company', 'companyname', 'perusahaan'].includes(clean(header)));
      return {
        name: String(row[nameCol] || '').trim(),
        company_name: companyIndex >= 0 ? String(row[companyIndex] || '').trim() : '',
        phone_number: String(row[phoneCol] || '').replace(/[^\d+]/g, ''),
        custom_fields: customFields
      };
    }).filter(c => c.phone_number.replace(/\D/g, '').length >= 8);
  }

  function syncQueueControls(state) {
    isSending = Boolean(state?.running);
    startButton.disabled = isSending || creatingCampaign;
    startButton.textContent = isSending ? (state.paused ? 'Pengiriman Dijeda' : 'Mengirim...') : 'Mulai Mengirim';
    stopButton.hidden = !isSending;
  }

  async function restoreQueueState() {
    try {
      const stored = await chrome.storage.local.get({ waBlastQueueState: null });
      // Pembacaan storage saat popup dibuka bisa selesai setelah Mulai ditekan.
      // Jangan biarkan hasil lama menonaktifkan tombol Jeda/Stop yang baru aktif.
      if (queueActionStarted) return;
      const state = stored.waBlastQueueState || null;
      syncQueueControls(state);
      if (isSending) {
        const progress = Math.min(Number(state.index || 0), (state.contacts || []).length);
        const diagnostic = state.media ? (await chrome.storage.local.get('waBlastMediaProgress')).waBlastMediaProgress : null;
        if (diagnostic && diagnostic.build === PANEL_BUILD) {
          showStatus('Media ' + diagnostic.index + '/' + diagnostic.total + ': ' + diagnostic.label, 'info');
          return;
        }
        showStatus((state.paused ? 'Pengiriman sedang dijeda.' : 'Pengiriman masih berjalan.') + ' Progres: ' + progress + '/' + (state.contacts || []).length + ' kontak.', 'success');
      }
    } catch (error) {
      showStatus('Tidak dapat memulihkan status antrean: ' + error.message, 'error');
    }
  }

  async function startSending() {
    if (creatingCampaign) return;
    const messageError = validateMessage();
    if (messageError) return showStatus(messageError, 'error');
    contacts = normalizeRows(parseCSV(contactData.value));
    if (!contacts.length) return showStatus('Import file CSV / Excel atau tempel data kontak terlebih dahulu.', 'error');
    const minDelay = Number(minIntervalInput.value);
    const maxDelay = Number(maxIntervalInput.value);
    if (!Number.isInteger(minDelay) || !Number.isInteger(maxDelay) || minDelay < 5 || maxDelay < 5 || minDelay > 60 || maxDelay > 60) {
      return showStatus('Jeda harus berupa angka bulat antara 5 sampai 60 detik.', 'error');
    }
    if (minDelay > maxDelay) return showStatus('Jeda minimum tidak boleh lebih besar dari jeda maksimum.', 'error');
    queueActionStarted = true;
    isSending = true;
    startButton.disabled = true;
    startButton.textContent = 'Mengirim...';
    const draft = captureDraft();
    const campaignContacts = contacts;
    creatingCampaign = true;
    let media = null;
    try {
      await requireMediaBuild(draft);
      showStatus(draft.kind === 'text' ? 'Menyiapkan antrean teks...' : 'Menyiapkan antrean media... Jangan pindah chat atau tekan Kirim di WhatsApp.', 'info');
      media = await saveMediaForCampaign(draft);
      const response = await sendBackgroundMessage({ type: 'WA_BLAST_START', contacts: campaignContacts, message: draft.caption, media, minDelay, maxDelay });
      if (!response || !response.ok) throw new Error(response && response.error ? response.error : 'Tidak ada konfirmasi dari background.');
      // Progress is reported by the background; do not overwrite its latest stage.
    } catch (error) {
      syncQueueControls(null);
      showStatus('Tidak dapat memulai pengiriman: ' + error.message, 'error');
    } finally {
      await releaseMediaUnlessInUse(media);
      creatingCampaign = false;
      if (!isSending) startButton.disabled = false;
    }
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
    if (!message) return;
    if (message.type === 'WA_BLAST_SCHEDULE_STATUS') {
      showScheduleStatus(message.text, message.status || 'success');
      if (message.done || message.cancelled || message.started) cancelScheduleButton.style.display = 'none';
      return;
    }
    if (message.type === 'WA_BLAST_STATUS') {
      showStatus(message.text, message.done ? 'info' : (message.status || 'success'));
      if (message.done || message.stopped) syncQueueControls(null);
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
        ? 'Pesan berhasil dikirim ke ' + (contact.name || contact.phone_number) + '. Pesan terlihat pada percakapan WhatsApp.'
        : 'Pengiriman belum dapat dikonfirmasi.';
      await addLog(contact, sent ? 'Terkirim' : 'Tidak Terkonfirmasi', detail);
      showStatus(sent ? 'Pesan berhasil dikirim ke ' + (contact.name || contact.phone_number) + '!' : 'Tombol kirim tidak ditemukan untuk ' + (contact.name || contact.phone_number), sent ? 'success' : 'error');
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

