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
    WA_BLAST_SCHEDULE: () => createScheduledCampaign(message),
    WA_BLAST_CANCEL_SCHEDULE: () => cancelScheduledCampaign(),
    WA_BLAST_GET_SCHEDULE: () => getScheduledCampaign()
  };
  const action = actions[message.type];
  if (!action) return;
  Promise.resolve().then(action).then(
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
      await chrome.storage.local.set({ [SCHEDULE_KEY]: current.schedule });
      await chrome.alarms.clear(SCHEDULE_ALARM);
    } else {
      throw new Error('Masih ada jadwal aktif. Batalkan jadwal lama terlebih dahulu.');
    }
  }
  const schedule = { status: 'scheduled', statusLabel: 'Menunggu', scheduleAt, contacts,
    message: String(message.message || ''), imageDataUrl: String(message.imageDataUrl || ''), imageName: String(message.imageName || ''), minDelay, maxDelay, createdAt: Date.now() };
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
  await chrome.storage.local.set({ [SCHEDULE_KEY]: current.schedule });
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
    await chrome.storage.local.set({ [SCHEDULE_KEY]: schedule });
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
    await chrome.storage.local.set({ [SCHEDULE_KEY]: schedule });
    notifySchedule('Jadwal gagal memulai pengiriman: ' + (error.message || String(error)), 'error');
  }
}

function notifySchedule(text, status, extra = {}) {
  chrome.runtime.sendMessage({ type: 'WA_BLAST_SCHEDULE_STATUS', text, status, ...extra }).catch(() => {});
}

async function startQueue(message) {
  const contacts = Array.isArray(message.contacts) ? message.contacts : [];
  if (!contacts.length) throw new Error('Tidak ada kontak dalam antrean.');
  const minDelay = Number(message.minDelay);
  const maxDelay = Number(message.maxDelay);
  if (!Number.isInteger(minDelay) || !Number.isInteger(maxDelay) || minDelay < 5 || maxDelay > 60 || minDelay > maxDelay) {
    throw new Error('Rentang jeda harus berupa angka bulat 5 sampai 60 detik, dan minimum tidak boleh melebihi maksimum.');
  }
  const state = {
    running: true, paused: false, waiting: false, processing: false, index: 0, contacts,
    message: String(message.message || ''), imageDataUrl: String(message.imageDataUrl || ''), imageName: String(message.imageName || ''), minDelay, maxDelay, tabId: null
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

async function getQueueSnapshot() {
  const state = await getState();
  return { state: state || null };
}

async function stopQueue() {
  await chrome.alarms.clear(ALARM_NAME);
  const state = await getState();
  if (state) {
    state.running = false; state.paused = false; state.waiting = false; state.processing = false;
    await chrome.storage.local.set({ [STATE_KEY]: state });
  }
  const scheduled = await getScheduledCampaign();
  if (scheduled.schedule && scheduled.schedule.status === 'started') {
    scheduled.schedule.status = 'stopped';
    scheduled.schedule.statusLabel = 'Dihentikan';
    scheduled.schedule.stoppedAt = Date.now();
    await chrome.storage.local.set({ [SCHEDULE_KEY]: scheduled.schedule });
    notifySchedule('Pengiriman terjadwal dihentikan.', 'success');
  }
  notify('Pengiriman dihentikan.', 'success', { stopped: true });
  return { stopped: true };
}

async function getState() {
  const data = await chrome.storage.local.get({ [STATE_KEY]: null });
  return data[STATE_KEY];
}

async function processNext() {
  let state = await getState();
  if (!state || !state.running || state.paused || state.waiting) return;
  if (state.index >= state.contacts.length) {
    state.running = false;
    await chrome.storage.local.set({ [STATE_KEY]: state });
    const scheduled = await getScheduledCampaign();
    if (scheduled.schedule && scheduled.schedule.status === 'started') {
      scheduled.schedule.status = 'completed';
      scheduled.schedule.statusLabel = 'Selesai';
      scheduled.schedule.completedAt = Date.now();
      await chrome.storage.local.set({ [SCHEDULE_KEY]: scheduled.schedule });
      notifySchedule('Pengiriman terjadwal selesai.', 'success', { done: true });
    }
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
    if (!latest || !latest.running || latest.paused || latest.index !== state.index || latest.waiting) return;
    state = latest;
    let tab = tabs[0];
    if (!tab) tab = await chrome.tabs.create({ url: 'https://web.whatsapp.com', active: true });
    // Jangan menimpa status Jeda/Stop dengan snapshot antrean yang sudah kedaluwarsa.
    latest = await getState();
    if (!latest || !latest.running || latest.paused || latest.index !== state.index || latest.waiting) return;
    state = latest;
    state.tabId = tab.id;
    state.waiting = true;
    state.processing = false;
    await chrome.storage.local.set({ [STATE_KEY]: state });
    const text = state.message.replaceAll('[Name]', contact.name || '').replaceAll('[Company]', contact.company_name || '');
    const url = 'https://web.whatsapp.com/send?phone=' + encodeURIComponent(digits) + (state.imageDataUrl ? '' : '&text=' + encodeURIComponent(text));
    await chrome.tabs.update(tab.id, { url, active: true });
    notify('Membuka chat ' + (contact.name || digits) + ' (' + (state.index + 1) + '/' + state.contacts.length + ').', 'success');
  } catch (error) {
    await recordLog(contact, 'Gagal', 'Gagal membuka WhatsApp Web: ' + error.message);
    const latest = await getState();
    if (!latest || !latest.running || latest.paused || latest.index !== state.index) return;
    latest.waiting = false;
    latest.index++;
    await chrome.storage.local.set({ [STATE_KEY]: latest });
    await scheduleNext();
  }
}

async function attemptSend(tabId) {
  const state = await getState();
  if (!state || !state.running || state.paused || !state.waiting || state.tabId !== tabId || state.processing) return;
  state.processing = true;
  await chrome.storage.local.set({ [STATE_KEY]: state });
  const contact = state.contacts[state.index];
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      args: [state.imageDataUrl || '', state.imageName || '', state.message.replaceAll('[Name]', contact.name || '').replaceAll('[Company]', contact.company_name || '')],
      func: async (imageDataUrl, imageName, caption) => {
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
        if (imageDataUrl) {
          try {
            const response = await fetch(imageDataUrl);
            if (!response.ok) throw new Error('Data foto tidak dapat dibaca.');
            const blob = await response.blob();
            const file = new File([blob], imageName || 'wa-blast-photo.jpg', { type: blob.type || 'image/jpeg' });
            const transfer = new DataTransfer();
            transfer.items.add(file);

            const imageInput = () => Array.from(document.querySelectorAll('input[type="file"]'))
              .find(el => !el.disabled && /image/i.test(el.accept || ''));
            let input = imageInput();

            // Pada WhatsApp Web, input foto kadang baru dibuat setelah menu Lampirkan dibuka.
            if (!input) {
              const attachSelectors = [
                '[data-testid="attach-menu-plus"]',
                '[data-testid="clip"]',
                'button[aria-label*="Attach"]',
                'button[aria-label*="Lampir"]',
                '[title*="Attach"]',
                '[title*="Lampir"]'
              ];
              const attach = attachSelectors.map(selector =>
                Array.from(document.querySelectorAll(selector)).find(visible)
              ).find(Boolean);
              if (attach) {
                (attach.closest('button,[role="button"]') || attach).click();
                await wait(700);
                const menuItems = Array.from(document.querySelectorAll('[role="menuitem"],[role="button"],button'))
                  .filter(visible);
                const photoOption = menuItems.find(el => /photos?\s*(and|&)\s*videos?|foto\s*(dan|&)\s*video/i.test(
                  (el.innerText || el.textContent || '') + ' ' + (el.getAttribute('aria-label') || '')
                ));
                if (photoOption) photoOption.click();
              }
            }

            const inputDeadline = Date.now() + 12000;
            while (Date.now() < inputDeadline && !input) {
              input = imageInput();
              if (!input) await wait(250);
            }
            if (!input) return { ok: false, detail: 'Input khusus foto WhatsApp tidak ditemukan. Buka ulang chat dan coba lagi.' };

            input.files = transfer.files;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));

            const mediaPreviewExists = () => {
              const media = Array.from(document.querySelectorAll('img,video,canvas'))
                .filter(visible);
              return media.some(el => {
                if (el.tagName === 'IMG') {
                  const src = el.currentSrc || el.src || '';
                  return el.naturalWidth > 0 && (src.startsWith('blob:') || src.startsWith('data:') || el.getBoundingClientRect().width > 180);
                }
                return el.tagName === 'VIDEO' || el.getBoundingClientRect().width > 180;
              });
            };
            const findMediaSendButton = () => {
              let button = findSendButton();
              if (visible(button)) return button;
              const candidates = Array.from(document.querySelectorAll('button,[role="button"]')).filter(visible);
              return candidates.find(el => {
                const rect = el.getBoundingClientRect();
                const label = (el.getAttribute('aria-label') || '') + ' ' +
                  (el.getAttribute('title') || '') + ' ' + (el.getAttribute('data-testid') || '');
                return /send|kirim/i.test(label) ||
                  (rect.left > window.innerWidth * 0.72 && rect.top > window.innerHeight * 0.72 &&
                   !!el.querySelector('svg,[data-icon]'));
              }) || null;
            };

            const previewDeadline = Date.now() + 30000;
            let send = null;
            while (Date.now() < previewDeadline) {
              send = findMediaSendButton();
              if (mediaPreviewExists() && visible(send)) break;
              await wait(350);
            }
            if (!mediaPreviewExists() || !visible(send)) {
              return { ok: false, detail: 'Foto sudah dipilih, tetapi editor foto atau tombol kirim WhatsApp belum terdeteksi. Foto tidak dikirim.' };
            }

            // Caption berada pada editor media, bukan kolom pesan chat di belakangnya.
            const captionCandidates = Array.from(document.querySelectorAll('[contenteditable="true"],[role="textbox"],textarea'))
              .filter(visible);
            const captionBox = captionCandidates.slice(-1)[0] || null;
            if (caption && captionBox) {
              captionBox.focus();
              if (captionBox.tagName === 'TEXTAREA') {
                const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
                if (setter) setter.call(captionBox, caption);
                captionBox.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: caption }));
              } else {
                document.execCommand('insertText', false, caption);
                captionBox.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: caption }));
              }
            }

            await wait(700);
            send = findMediaSendButton();
            if (!visible(send) || send.disabled || send.getAttribute('aria-disabled') === 'true') {
              return { ok: false, detail: 'Tombol kirim foto belum siap. Foto tidak dikirim.' };
            }
            send.click();

            const sentDeadline = Date.now() + 15000;
            while (Date.now() < sentDeadline) {
              await wait(500);
              if (!mediaPreviewExists()) {
                return { ok: true, detail: 'Pratinjau foto sudah tertutup setelah tombol kirim ditekan.' };
              }
            }
            return { ok: false, detail: 'Pratinjau foto masih terbuka setelah tombol kirim ditekan. Status pengiriman belum dapat dipastikan.' };
          } catch (error) {
            return { ok: false, detail: 'Gagal menyiapkan foto: ' + (error.message || String(error)) };
          }
        }
        const deadline = Date.now() + 60000;
        while (Date.now() < deadline) {
          const button = findSendButton();
          if (visible(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true') {
            button.click();
            await wait(1500);
            const composer = document.querySelector('[contenteditable="true"][data-tab], footer [contenteditable="true"], [role="textbox"][contenteditable="true"]');
            const remainingText = composer ? (composer.innerText || composer.textContent || '').trim() : '';
            if (!remainingText) return { ok: true, detail: 'Pesan terkirim; kolom pesan sudah kosong setelah tombol kirim ditekan.' };
            return { ok: false, detail: 'Pesan belum terkonfirmasi terkirim; teks masih ada di kolom pesan.' };
          }
          await wait(1000);
        }
        return { ok: false, detail: 'Kolom pesan atau tombol Kirim tidak ditemukan setelah menunggu 60 detik.' };
      }
    });
    const result = results && results[0] && results[0].result;
    await finishContact(state, contact, result && result.ok ? 'Terkirim' : 'Gagal',
      result && result.detail ? result.detail : 'WhatsApp Web tidak mengembalikan hasil pengiriman.');
  } catch (error) {
    await finishContact(state, contact, 'Gagal', 'Gagal menjalankan proses pada WhatsApp Web: ' + error.message);
  }
}

async function finishContact(state, contact, status, detail) {
  await recordLog(contact, status, detail);
  const latest = await getState();
  if (!latest) return;
  // Do not overwrite a Stop/Pause command issued while this contact was processing.
  latest.waiting = false;
  latest.processing = false;
  latest.index = Math.max(latest.index, state.index + 1);
  await chrome.storage.local.set({ [STATE_KEY]: latest });
  notify((status === 'Terkirim' ? 'Pesan terkirim: ' : 'Gagal: ') + (contact.name || contact.phone_number) + '. ' + detail, status === 'Terkirim' ? 'success' : 'error');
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
  logs.unshift({ time: new Date().toISOString(), name: contact.name || '', company: contact.company_name || '',
    phone: contact.phone_number || '', status, detail });
  await chrome.storage.local.set({ [LOG_KEY]: logs.slice(0, 5000) });
}

function notify(text, status, extra = {}) {
  chrome.runtime.sendMessage({ type: 'WA_BLAST_STATUS', text, status, ...extra }).catch(() => {});
}
