importScripts('license-core.js', 'media-store.js', 'media-send.js');
const BACKGROUND_BUILD = '1.8.5';
const MEDIA_PROGRESS_KEY = 'waBlastMediaProgress';

// Buka WA BLAST sebagai panel kanan saat ikon extension diklik.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(error => {
  console.error('Gagal mengatur Side Panel WA BLAST:', error);
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes[STATE_KEY]) return;
  const oldState = changes[STATE_KEY].oldValue;
  const state = changes[STATE_KEY].newValue;
  if (!state || !state.running || state.paused) {
    // Hapus alarm saat Jeda/Stop agar alarm lama tidak mencoba memulai kontak berikutnya.
    chrome.alarms.clear(ALARM_NAME);
    return;
  }
  if (oldState && oldState.paused && !state.paused) {
    if (state.waiting && state.tabId != null) attemptSend(state.tabId);
    else processNext();
  }
});

const STATE_KEY = 'waBlastQueueState';
const LOG_KEY = 'waBlastLogs';
const ALARM_NAME = 'waBlastNext';
const SCHEDULE_KEY = 'waBlastScheduledCampaign';
const SCHEDULE_ALARM = 'waBlastScheduledStart';
const SCHEDULE_WATCHDOG = 'waBlastScheduleWatchdog';
let sendInProgress = false;
let startingQueue = false;
let startingSchedule = false;

// Alarm berkala menjadi cadangan jika alarm jadwal satu kali terlambat/terlewat.
chrome.alarms.create(SCHEDULE_WATCHDOG, { periodInMinutes: 1 }).catch(error => {
  console.error('Gagal mengaktifkan pemeriksa jadwal:', error);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return;
  const actions = {
    WA_BLAST_START: () => startQueue(message),
    WA_BLAST_STOP: () => stopQueue(),
    WA_BLAST_PAUSE: () => pauseQueue(),
    WA_BLAST_RESUME: () => resumeQueue(),
    WA_BLAST_GET_STATE: () => getQueueSnapshot(),
    WA_BLAST_GET_BUILD: () => getBuildInfo(),
    WA_BLAST_MEDIA_STAGE: () => reportMediaStage(message, sender),
    WA_BLAST_MEDIA_CHECK: () => checkMediaAttempt(message, sender),
    WA_BLAST_SCHEDULE: () => createScheduledCampaign(message),
    WA_BLAST_CANCEL_SCHEDULE: () => cancelScheduledCampaign(),
    WA_BLAST_GET_SCHEDULE: () => getScheduledCampaign()
  };
  const action = actions[message.type];
  if (!action) return;
  Promise.resolve().then(async () => {
    if (message.type === 'WA_BLAST_START' || message.type === 'WA_BLAST_SCHEDULE') await WABlastLicense.requireActive();
    return action();
  }).then(
    result => sendResponse({ ok: true, ...(result || {}) }),
    error => sendResponse({ ok: false, error: error && error.message ? error.message : String(error) })
  );
  return true;
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'complete') attemptSend(tabId);
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === ALARM_NAME) processNext();
  if (alarm.name === SCHEDULE_ALARM || alarm.name === SCHEDULE_WATCHDOG) startScheduledCampaign();
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(SCHEDULE_WATCHDOG, { periodInMinutes: 1 });
  recoverScheduledCampaign();
});
chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(SCHEDULE_WATCHDOG, { periodInMinutes: 1 });
  recoverScheduledCampaign();
});

function getBuildInfo() {
  return {
    manifestVersion: chrome.runtime.getManifest().version,
    backgroundBuild: BACKGROUND_BUILD,
    mediaBuild: globalThis.WABLAST_MEDIA_BUILD || 'lama/tidak terdeteksi'
  };
}

function requireMatchingMediaBuild() {
  const build = getBuildInfo();
  if (build.manifestVersion !== BACKGROUND_BUILD || build.mediaBuild !== BACKGROUND_BUILD) {
    throw new Error('Versi file extension tidak sama. Timpa semua isi folder, Reload di chrome://extensions, lalu buka ulang panel.');
  }
}

const mediaStages = {
  navigation: 'Membuka chat tujuan.',
  loading: 'Memuat file lampiran dari penyimpanan lokal.',
  inject: 'Menjalankan modul media di WhatsApp Web.',
  'wait-chat': 'Menunggu penanda chat tujuan.',
  'chat-ready': 'Chat tujuan sudah terdeteksi.',
  'draft-cleared': 'Penanda sementara sudah dihapus.',
  'attach-menu': 'Membuka menu lampiran.',
  'file-picker': 'Memasukkan file melalui pemilih lampiran.',
  'image-paste': 'Mencoba memasukkan gambar melalui paste file.',
  'wait-preview': 'Menunggu pratinjau media dan caption.',
  'preview-ready': 'Pratinjau media ditemukan.',
  'ready-send': 'Pratinjau dan caption siap dikirim.',
  'verify-send': 'Memverifikasi pesan media yang baru dikirim.'
};

async function publishMediaProgress(stage, state) {
  if (!mediaStages[stage]) return;
  const progress = {
    build: BACKGROUND_BUILD, stage, label: mediaStages[stage],
    index: Number(state.index || 0) + 1, total: state.contacts.length,
    time: new Date().toISOString()
  };
  // This key intentionally stores no phone, caption, file name or contents.
  await chrome.storage.local.set({ [MEDIA_PROGRESS_KEY]: progress });
  notify('Media ' + progress.index + '/' + progress.total + ': ' + progress.label, 'info');
}

async function reportMediaStage(message, sender) {
  const state = await getState();
  if (!state?.running || !state.media || !state.processing ||
      state.tabId !== sender.tab?.id || state.mediaMarker !== message.marker ||
      message.build !== BACKGROUND_BUILD || !mediaStages[message.stage]) return { accepted: false };
  await publishMediaProgress(message.stage, state);
  return { accepted: true };
}

async function campaignMedia(message) {
  const media = message.media || null;
  if (media) {
    requireMatchingMediaBuild();
    await WABlastMedia.get(media);
  } else if (!String(message.message || '').trim()) {
    throw new Error('Isi template pesan atau pilih lampiran terlebih dahulu.');
  }
  return media;
}

// Remove local bytes once neither an active queue nor a pending schedule uses them.
async function releaseCampaignMedia(media) {
  if (!media) return;
  try {
    const [queue, scheduled] = await Promise.all([getState(), getScheduledCampaign()]);
    if (queue?.media?.id !== media.id && scheduled.schedule?.media?.id !== media.id) {
      await WABlastMedia.remove(media);
    }
  } catch (error) { console.warn('Pembersihan lampiran gagal:', error); }
}

async function saveTerminalSchedule(schedule) {
  const media = schedule.media;
  delete schedule.media;
  await chrome.storage.local.set({ [SCHEDULE_KEY]: schedule });
  await releaseCampaignMedia(media);
}

async function createScheduledCampaign(message) {
  const scheduleAt = Number(message.scheduleAt);
  const contacts = Array.isArray(message.contacts) ? message.contacts : [];
  const minDelay = Number(message.minDelay);
  const maxDelay = Number(message.maxDelay);
  if (!contacts.length) throw new Error('Tidak ada kontak dalam jadwal.');
  if (!Number.isFinite(scheduleAt) || scheduleAt < Date.now() + 60000) throw new Error('Jadwal harus minimal 1 menit dari sekarang.');
  if (!Number.isInteger(minDelay) || !Number.isInteger(maxDelay) || minDelay < 5 || maxDelay > 60 || minDelay > maxDelay) {
    throw new Error('Rentang jeda harus 5 sampai 60 detik dan minimum tidak boleh melebihi maksimum.');
  }
  const queue = await getState();
  if (queue && queue.running) throw new Error('Masih ada pengiriman aktif. Selesaikan atau hentikan dahulu.');
  const current = await getScheduledCampaign();
  if (current.schedule && current.schedule.status === 'scheduled') {
    if (Number(current.schedule.scheduleAt) <= Date.now()) {
      current.schedule.status = 'missed';
      current.schedule.statusLabel = 'Terlewat - waktu jadwal sudah lewat';
      current.schedule.missedAt = Date.now();
      await saveTerminalSchedule(current.schedule);
      await chrome.alarms.clear(SCHEDULE_ALARM);
    } else {
      throw new Error('Masih ada jadwal aktif. Batalkan jadwal lama terlebih dahulu.');
    }
  }
  const media = await campaignMedia(message);
  const schedule = { status: 'scheduled', statusLabel: 'Menunggu', scheduleAt, contacts,
    message: String(message.message || ''), media, minDelay, maxDelay, createdAt: Date.now() };
  await chrome.storage.local.set({ [SCHEDULE_KEY]: schedule });
  await chrome.alarms.create(SCHEDULE_ALARM, { when: scheduleAt });
  notifySchedule('Jadwal berhasil disimpan untuk ' + new Date(scheduleAt).toLocaleString() + '.', 'success');
  return { scheduled: true, scheduleAt };
}

async function getScheduledCampaign() {
  const data = await chrome.storage.local.get({ [SCHEDULE_KEY]: null });
  return { schedule: data[SCHEDULE_KEY] || null };
}

async function cancelScheduledCampaign() {
  const current = await getScheduledCampaign();
  if (!current.schedule || !['scheduled', 'missed', 'failed'].includes(current.schedule.status)) throw new Error('Tidak ada jadwal aktif atau tertinggal untuk dibatalkan.');
  await chrome.alarms.clear(SCHEDULE_ALARM);
  await chrome.alarms.clear(SCHEDULE_WATCHDOG);
  current.schedule.status = 'cancelled';
  current.schedule.statusLabel = 'Dibatalkan';
  current.schedule.cancelledAt = Date.now();
  await saveTerminalSchedule(current.schedule);
  notifySchedule('Jadwal pengiriman dibatalkan.', 'success', { cancelled: true });
  return { cancelled: true };
}

async function recoverScheduledCampaign() {
  const result = await getScheduledCampaign();
  const schedule = result.schedule;
  if (!schedule || schedule.status !== 'scheduled') return;
  if (schedule.scheduleAt <= Date.now()) await startScheduledCampaign();
  else await chrome.alarms.create(SCHEDULE_ALARM, { when: schedule.scheduleAt });
}

async function startScheduledCampaign() {
  if (startingSchedule) return;
  startingSchedule = true;
  try { return await startScheduledCampaignLocked(); }
  finally { startingSchedule = false; }
}

async function startScheduledCampaignLocked() {
  if (!(await WABlastLicense.getStatus()).valid) {
    await chrome.alarms.clear(SCHEDULE_ALARM);
    notifySchedule('Jadwal tidak dijalankan karena lisensi belum aktif.', 'error');
    return;
  }
  const result = await getScheduledCampaign();
  const schedule = result.schedule;
  if (!schedule || schedule.status !== 'scheduled') return;
  if (schedule.scheduleAt > Date.now()) {
    await chrome.alarms.create(SCHEDULE_ALARM, { when: schedule.scheduleAt });
    return;
  }
  const queue = await getState();
  if (queue && queue.running) {
    schedule.status = 'failed';
    schedule.statusLabel = 'Gagal: antrean lain sedang berjalan';
    await saveTerminalSchedule(schedule);
    notifySchedule('Jadwal tidak dijalankan karena pengiriman lain masih aktif.', 'error');
    return;
  }
  schedule.status = 'started';
  schedule.statusLabel = 'Dimulai';
  schedule.startedAt = Date.now();
  await chrome.storage.local.set({ [SCHEDULE_KEY]: schedule });
  try {
    await startQueue(schedule);
    notifySchedule('Waktu jadwal tiba. Pengiriman otomatis dimulai.', 'success', { started: true });
  } catch (error) {
    schedule.status = 'failed';
    schedule.statusLabel = 'Gagal: ' + (error.message || String(error));
    schedule.failedAt = Date.now();
    await saveTerminalSchedule(schedule);
    notifySchedule('Jadwal gagal memulai pengiriman: ' + (error.message || String(error)), 'error');
  }
}

function notifySchedule(text, status, extra = {}) {
  chrome.runtime.sendMessage({ type: 'WA_BLAST_SCHEDULE_STATUS', text, status, ...extra }).catch(() => {});
}

async function startQueue(message) {
  if (startingQueue) throw new Error('Antrean sedang disiapkan.');
  startingQueue = true;
  try { return await startQueueLocked(message); }
  finally { startingQueue = false; }
}

async function startQueueLocked(message) {
  const existing = await getState();
  if (existing?.running || sendInProgress) throw new Error('Masih ada pengiriman aktif atau kontak yang sedang diproses.');
  const contacts = Array.isArray(message.contacts) ? message.contacts : [];
  if (!contacts.length) throw new Error('Tidak ada kontak dalam antrean.');
  const minDelay = Number(message.minDelay);
  const maxDelay = Number(message.maxDelay);
  if (!Number.isInteger(minDelay) || !Number.isInteger(maxDelay) || minDelay < 5 || maxDelay > 60 || minDelay > maxDelay) {
    throw new Error('Rentang jeda harus berupa angka bulat 5 sampai 60 detik, dan minimum tidak boleh melebihi maksimum.');
  }
  const media = await campaignMedia(message);
  const state = {
    running: true, paused: false, waiting: false, processing: false, index: 0, contacts,
    campaignId: crypto.randomUUID(), media,
    message: String(message.message || ''), minDelay, maxDelay, tabId: null
  };
  await chrome.storage.local.set({ [STATE_KEY]: state });
  notify('Antrean dimulai untuk ' + contacts.length + ' kontak.', 'success');
  await processNext();
  return { started: true };
}

async function pauseQueue() {
  // Simpan status jeda lebih dahulu agar alarm yang sedang berlomba tidak memulai kontak baru.
  const state = await getState();
  if (!state || !state.running) throw new Error('Tidak ada pengiriman aktif untuk dijeda.');
  state.paused = true;
  await chrome.storage.local.set({ [STATE_KEY]: state });
  await chrome.alarms.clear(ALARM_NAME);
  notify('Pengiriman dijeda. Kontak yang sedang diproses dapat diselesaikan, tetapi kontak berikutnya tidak akan dimulai.', 'success', { paused: true });
  return { paused: true };
}

async function resumeQueue() {
  const state = await getState();
  if (!state || !state.running) throw new Error('Tidak ada pengiriman aktif untuk dilanjutkan.');
  state.paused = false;
  await chrome.storage.local.set({ [STATE_KEY]: state });
  notify('Pengiriman dilanjutkan.', 'success', { resumed: true });
  if (state.waiting && state.tabId != null) await attemptSend(state.tabId);
  else await processNext();
  return { resumed: true };
}

async function checkMediaAttempt(message, sender) {
  const state = await getState();
  return { allowed: Boolean(state?.running && state.media && state.processing &&
    state.tabId === sender.tab?.id && state.mediaMarker === message.marker) };
}

async function getQueueSnapshot() {
  const state = await getState();
  return { state: state || null };
}

async function stopQueue() {
  await chrome.alarms.clear(ALARM_NAME);
  const state = await getState();
  const media = state?.media;
  let scheduleMediaId;
  if (state) {
    delete state.media;
    delete state.mediaMarker;
    delete state.mediaNavigationIssued;
    state.running = false; state.paused = false; state.waiting = false; state.processing = false;
    await chrome.storage.local.set({ [STATE_KEY]: state });
  }
  const scheduled = await getScheduledCampaign();
  if (scheduled.schedule && scheduled.schedule.status === 'started') {
    scheduled.schedule.status = 'stopped';
    scheduled.schedule.statusLabel = 'Dihentikan';
    scheduled.schedule.stoppedAt = Date.now();
    scheduleMediaId = scheduled.schedule.media?.id;
    await saveTerminalSchedule(scheduled.schedule);
    notifySchedule('Pengiriman terjadwal dihentikan.', 'success');
  }
  if (media?.id !== scheduleMediaId) await releaseCampaignMedia(media);
  notify('Pengiriman dihentikan.', 'success', { stopped: true });
  return { stopped: true };
}

async function getState() {
  const data = await chrome.storage.local.get({ [STATE_KEY]: null });
  return data[STATE_KEY];
}

async function processNext() {
  if (!(await WABlastLicense.getStatus()).valid) {
    await chrome.alarms.clear(ALARM_NAME);
    notify('Lisensi tidak aktif. Pengiriman dihentikan.', 'error');
    return;
  }
  let state = await getState();
  if (!state || !state.running || state.paused || state.waiting) return;
  if (state.index >= state.contacts.length) {
    state.running = false;
    const media = state.media;
    let scheduleMediaId;
    delete state.media;
    await chrome.storage.local.set({ [STATE_KEY]: state });
    const scheduled = await getScheduledCampaign();
    if (scheduled.schedule && scheduled.schedule.status === 'started') {
      scheduled.schedule.status = 'completed';
      scheduled.schedule.statusLabel = 'Selesai';
      scheduled.schedule.completedAt = Date.now();
      scheduleMediaId = scheduled.schedule.media?.id;
      await saveTerminalSchedule(scheduled.schedule);
      notifySchedule('Pengiriman terjadwal selesai.', 'success', { done: true });
    }
    if (media?.id !== scheduleMediaId) await releaseCampaignMedia(media);
    notify('Selesai memproses ' + state.contacts.length + ' kontak.', 'success', { done: true });
    return;
  }
  const contact = state.contacts[state.index];
  const digits = String(contact.phone_number || '').replace(/\D/g, '');
  if (digits.length < 10) {
    await recordLog(contact, 'Gagal', 'Nomor telepon tidak valid.');
    state.index++;
    await chrome.storage.local.set({ [STATE_KEY]: state });
    return processNext();
  }
  try {
    let tabs = await chrome.tabs.query({ url: 'https://web.whatsapp.com/*' });
    // Periksa ulang setelah operasi async: Jeda/Stop mungkin ditekan saat pencarian tab berlangsung.
    let latest = await getState();
    if (!latest || !latest.running || latest.paused || latest.campaignId !== state.campaignId || latest.index !== state.index || latest.waiting) return;
    state = latest;
    let tab = tabs[0];
    if (!tab) tab = await chrome.tabs.create({ url: 'https://web.whatsapp.com', active: true });
    // Jangan menimpa status Jeda/Stop dengan snapshot antrean yang sudah kedaluwarsa.
    latest = await getState();
    if (!latest || !latest.running || latest.paused || latest.campaignId !== state.campaignId || latest.index !== state.index || latest.waiting) return;
    state = latest;
    state.tabId = tab.id;
    state.waiting = true;
    state.processing = false;
    // A unique draft marker proves that WhatsApp loaded the requested chat even
    // when its SPA strips /send?phone from the URL or uses @lid identifiers.
    // It is erased by the media script before attaching; the normal text send
    // routine must never be invoked for a media campaign.
    state.mediaMarker = state.media ? 'WABLAST-MEDIA-' + crypto.randomUUID() : null;
    state.mediaNavigationIssued = !state.media;
    await chrome.storage.local.set({ [STATE_KEY]: state });
    const text = renderContactTemplate(state.message, contact);
    const url = 'https://web.whatsapp.com/send?phone=' + encodeURIComponent(digits) + '&text=' + encodeURIComponent(state.media ? state.mediaMarker : text);
    if (state.media) await publishMediaProgress('navigation', state);
    const updatedTab = await chrome.tabs.update(tab.id, { url, active: true });
    if (state.media) {
      const pending = await getState();
      if (!pending?.running || pending.campaignId !== state.campaignId || pending.index !== state.index || pending.mediaMarker !== state.mediaMarker) return;
      pending.mediaNavigationIssued = true;
      await chrome.storage.local.set({ [STATE_KEY]: pending });
      // A load-complete event from the previous page must not start a media
      // attempt. Conversely, handle a fast completion that happened before
      // the update request resolved.
      try {
        const current = await chrome.tabs.get(tab.id);
        if (current.status === 'complete') attemptSend(tab.id);
      } catch (_) {
        if (updatedTab?.status === 'complete') attemptSend(tab.id);
      }
    }
    if (!state.media) notify('Membuka chat ' + (contact.name || digits) + ' (' + (state.index + 1) + '/' + state.contacts.length + ').', 'success');
  } catch (error) {
    await recordLog(contact, 'Gagal', 'Gagal membuka WhatsApp Web: ' + error.message);
    const latest = await getState();
    if (!latest || !latest.running || latest.paused || latest.campaignId !== state.campaignId || latest.index !== state.index) return;
    latest.waiting = false;
    latest.index++;
    await chrome.storage.local.set({ [STATE_KEY]: latest });
    await scheduleNext();
  }
}

async function attemptSend(tabId) {
  // Ignore unrelated tab loads before taking the send lock.
  const pending = await getState();
  if (!pending?.running || pending.paused || !pending.waiting || pending.tabId !== tabId ||
      pending.processing || (pending.media && pending.mediaNavigationIssued === false) || sendInProgress) return;
  sendInProgress = true;
  try {
    await attemptSendLocked(tabId);
  } finally {
    sendInProgress = false;
  }
}

async function attemptSendLocked(tabId) {
  if (!(await WABlastLicense.getStatus()).valid) {
    await chrome.alarms.clear(ALARM_NAME);
    notify('Lisensi tidak aktif. Pengiriman dihentikan.', 'error');
    return;
  }
  const state = await getState();
  if (!state || !state.running || state.paused || !state.waiting || state.tabId !== tabId || state.processing) return;
  state.processing = true;
  await chrome.storage.local.set({ [STATE_KEY]: state });
  const contact = state.contacts[state.index];
  let mediaInjectionStarted = false;
  try {
    if (state.media) {
      requireMatchingMediaBuild();
      await publishMediaProgress('loading', state);
      const media = await WABlastMedia.payload(state.media);
      const latest = await getState();
      if (!latest || !latest.running || latest.campaignId !== state.campaignId || latest.index !== state.index) return;
      await publishMediaProgress('inject', state);
      mediaInjectionStarted = true;
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        args: [media, renderContactTemplate(state.message, contact), String(contact.phone_number || '').replace(/\D/g, ''), state.mediaMarker],
        func: sendCampaignMedia
      });
      const result = results?.[0]?.result;
      await finishContact(state, contact, result?.status || 'Gagal', result?.status === 'Terkirim' ? '' : (result?.detail || 'Lampiran tidak dapat diverifikasi.'));
      return;
    }
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      args: [renderContactTemplate(state.message, contact)],
      func: async (caption) => {
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
        const visible = element => element && element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().height > 0;
        const findSendButton = () => {
          const selectors = ['[data-testid="compose-btn-send"]','[data-testid="send"]','button[aria-label="Send"]','button[aria-label="Kirim"]','button[aria-label*="Send"]','button[aria-label*="Kirim"]'];
          let button = selectors.map(selector => Array.from(document.querySelectorAll(selector)).find(visible)).find(Boolean);
          if (button && !button.matches('button')) button = button.closest('button,[role="button"]') || button;
          if (!button) {
            const icon = Array.from(document.querySelectorAll('[data-icon="send"]')).find(visible);
            button = icon && (icon.closest('button,[role="button"]') || icon);
          }
          return button;
        };
        const normalize = value => String(value || '').replace(/\\s+/g, ' ').trim();
        const deadline = Date.now() + 60000;
        while (Date.now() < deadline) {
          const button = findSendButton();
          if (visible(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true') {
            button.click();
            // Jangan anggap kolom kosong sebagai bukti kirim. Pastikan pesan muncul
            // sebagai gelembung keluar di percakapan WhatsApp Web.
            const verifyDeadline = Date.now() + 10000;
            while (Date.now() < verifyDeadline) {
              const outgoing = Array.from(document.querySelectorAll('.message-out')).some(node =>
                normalize(node.innerText || node.textContent).includes(normalize(caption))
              );
              if (outgoing) return { status: 'Terkirim', detail: 'Pesan terlihat pada percakapan WhatsApp sebagai pesan keluar.' };
              await wait(500);
            }
            const composer = document.querySelector('[contenteditable="true"][data-tab], footer [contenteditable="true"], [role="textbox"][contenteditable="true"]');
            const remainingText = composer ? (composer.innerText || composer.textContent || '').trim() : '';
            if (!remainingText) {
              return { status: 'Terkirim', detail: '' };
            }
            return { status: 'Tidak Terkonfirmasi', detail: 'Tombol kirim sudah ditekan, tetapi teks masih berada di kolom pesan dan pesan keluar belum terlihat.' };
          }
          await wait(1000);
        }
        return { ok: false, detail: 'Kolom pesan atau tombol Kirim tidak ditemukan setelah menunggu 60 detik.' };
      }
    });
    const result = results && results[0] && results[0].result;
    const finalStatus = result && result.status ? result.status : 'Gagal';
    const finalDetail = finalStatus === 'Terkirim'
      ? ''
      : (result && result.detail ? result.detail : 'WhatsApp Web tidak mengembalikan hasil pengiriman.');
    await finishContact(state, contact, finalStatus, finalDetail);
  } catch (error) {
    await finishContact(state, contact, mediaInjectionStarted ? 'Tidak Terkonfirmasi' : 'Gagal', 'Gagal menjalankan proses pada WhatsApp Web: ' + error.message);
  }
}

async function finishContact(state, contact, status, detail) {
  await recordLog(contact, status, detail);
  const latest = await getState();
  if (!latest || latest.campaignId !== state.campaignId || latest.index !== state.index) return;
  // Do not overwrite a Stop/Pause command issued while this contact was processing.
  latest.waiting = false;
  latest.processing = false;
  delete latest.mediaMarker;
  delete latest.mediaNavigationIssued;
  latest.index = Math.max(latest.index, state.index + 1);
  await chrome.storage.local.set({ [STATE_KEY]: latest });
  const message = (status === 'Terkirim' ? 'Pesan terkirim: ' : status === 'Tidak Terkonfirmasi' ? 'Pengiriman belum terkonfirmasi: ' : 'Gagal: ') + (contact.name || contact.phone_number) + (status === 'Terkirim' || !detail ? '' : '. ' + detail);
  notify(message, status === 'Terkirim' ? 'success' : status === 'Tidak Terkonfirmasi' ? 'warning' : 'error');
  await scheduleNext();
}

async function scheduleNext() {
  const state = await getState();
  if (!state || !state.running || state.paused || state.waiting) return;
  if (state.index >= state.contacts.length) return processNext();
  const min = Math.max(5, Math.min(60, Number(state.minDelay) || 5));
  const max = Math.max(min, Math.min(60, Number(state.maxDelay) || 60));
  const delaySeconds = Math.floor(Math.random() * (max - min + 1)) + min;
  notify('Menunggu ' + delaySeconds + ' detik sebelum kontak berikutnya.', 'success');
  await chrome.alarms.create(ALARM_NAME, { when: Date.now() + delaySeconds * 1000 });
}

async function recordLog(contact, status, detail) {
  const data = await chrome.storage.local.get({ [LOG_KEY]: [] });
  const logs = Array.isArray(data[LOG_KEY]) ? data[LOG_KEY] : [];
  // Successful sends must never carry diagnostic fallback text in saved history.
  const savedDetail = status === 'Terkirim' ? '' : (detail || '');
  logs.unshift({ time: new Date().toISOString(), name: contact.name || '', company: contact.company_name || '',
    phone: contact.phone_number || '', status, detail: savedDetail });
  await chrome.storage.local.set({ [LOG_KEY]: logs.slice(0, 5000) });
}

function renderContactTemplate(template, contact) {
  const normalizeKey = value => String(value || '').trim().toLowerCase().replace(/[\s_.-]/g, '');
  const values = new Map();
  const add = (key, value) => values.set(normalizeKey(key), String(value == null ? '' : value));
  add('Nama', contact.name);
  add('Name', contact.name);
  add('WA', contact.phone_number);
  add('WhatsApp', contact.phone_number);
  add('Nomor WA', contact.phone_number);
  add('No WA', contact.phone_number);
  add('Company', contact.company_name);
  add('Perusahaan', contact.company_name);
  const fields = contact.custom_fields && typeof contact.custom_fields === 'object' ? contact.custom_fields : {};
  for (const [key, value] of Object.entries(fields)) add(key, value);
  return String(template || '').replace(/\[([^\]]+)\]/g, (token, key) => {
    const normalized = normalizeKey(key);
    return values.has(normalized) ? values.get(normalized) : token;
  });
}

function notify(text, status, extra = {}) {
  chrome.runtime.sendMessage({ type: 'WA_BLAST_STATUS', text, status, ...extra }).catch(() => {});
}

