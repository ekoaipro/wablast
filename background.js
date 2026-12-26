importScripts('license-core.js');

const STATE_KEY = 'waBlastQueueState';
const LOG_KEY = 'waBlastLogs';
const ALARM_NAME = 'waBlastNext';
const SCHEDULE_KEY = 'waBlastScheduledCampaign';
const SCHEDULE_ALARM = 'waBlastScheduledStart';
const SCHEDULE_WATCHDOG = 'waBlastScheduleWatchdog';
const WA_URL = 'https://web.whatsapp.com/';
const WAIT_LIMIT = 90000;
let tail = Promise.resolve();

// A single worker owns all queue/schedule mutations, including alarm and tab events.
function serial(fn) {
  const result = tail.then(fn);
  tail = result.catch(error => console.error('WABLAST:', error));
  return result;
}
function event(fn) { serial(fn).catch(error => notify(error.message || String(error), 'error')); }
function notify(text, status = 'info', extra = {}) {
  chrome.runtime.sendMessage({ type: 'WA_BLAST_STATUS', text, status, ...extra }).catch(() => {});
}
function notifySchedule(text, status = 'info', extra = {}) {
  chrome.runtime.sendMessage({ type: 'WA_BLAST_SCHEDULE_STATUS', text, status, ...extra }).catch(() => {});
}
async function getState() { return (await chrome.storage.local.get({ [STATE_KEY]: null }))[STATE_KEY]; }
async function saveState(state) { await chrome.storage.local.set({ [STATE_KEY]: state }); }
async function getSchedule() { return (await chrome.storage.local.get({ [SCHEDULE_KEY]: null }))[SCHEDULE_KEY]; }
async function saveSchedule(schedule) { await chrome.storage.local.set({ [SCHEDULE_KEY]: schedule }); }
async function arm(when) { await chrome.alarms.create(ALARM_NAME, { when: Math.max(Date.now() + 1000, when) }); }
function digits(value) { return String(value || '').replace(/\D/g, ''); }
function inputCampaign(message) {
  const minDelay = Number(message.minDelay), maxDelay = Number(message.maxDelay);
  if (!Number.isInteger(minDelay) || !Number.isInteger(maxDelay) || minDelay < 5 || maxDelay > 60 || minDelay > maxDelay)
    throw new Error('Jeda harus 5–60 detik, minimum tidak melebihi maksimum.');
  const template = String(message.message || '');
  if (!template.trim()) throw new Error('Template pesan kosong.');
  const seen = new Set(), contacts = [];
  for (const c of Array.isArray(message.contacts) ? message.contacts : []) {
    const rawPhone = String(c?.phone_number || '').trim();
    const phone = digits(rawPhone);
    if (!/^\+?[\d ()-]+$/.test(rawPhone) || !/^[1-9]\d{9,14}$/.test(phone)) throw new Error('Nomor WA harus dalam format internasional (10–15 digit).');
    if (seen.has(phone)) continue;
    seen.add(phone);
    contacts.push({ name: String(c.name || ''), company_name: String(c.company_name || ''), phone_number: phone });
  }
  if (!contacts.length) throw new Error('Tidak ada kontak valid.');
  return { contacts, message: template, minDelay, maxDelay };
}
function renderMessage(state, contact) {
  return state.message.replaceAll('[Name]', contact.name).replaceAll('[Company]', contact.company_name);
}
async function startQueue(message, scheduleId = null) {
  await WABlastLicense.requireActive();
  const previous = await getState();
  if (previous?.running) throw new Error('Masih ada campaign aktif. Hentikan dahulu.');
  const input = inputCampaign(message);
  const state = { ...input, campaignId: crypto.randomUUID(), scheduleId, index: 0, running: true, paused: false,
    phase: 'ready', tabId: null, nextAt: Date.now(), attemptId: null };
  await saveState(state);
  try { await arm(state.nextAt); } catch (error) { state.paused = true; await saveState(state); throw error; }
  notify('Antrean dimulai. ' + state.contacts.length + ' kontak.', 'info');
  return { started: true, state };
}
async function pauseQueue() {
  const state = await getState();
  if (!state?.running) throw new Error('Tidak ada campaign aktif.');
  state.paused = true;
  await saveState(state);
  await chrome.alarms.clear(ALARM_NAME);
  notify('Pengiriman dijeda. Pesan yang sudah ditekan Kirim tidak bisa ditarik kembali.', 'info');
  return { state };
}
async function resumeQueue() {
  await WABlastLicense.requireActive();
  const state = await getState();
  if (!state?.running || !state.paused) throw new Error('Tidak ada campaign yang dijeda.');
  // Never resend an interrupted/uncertain click.
  if (state.phase === 'clicking' || state.phase === 'verify') {
    await finishContact(state, 'Tidak Terkonfirmasi', 'Proses kirim terputus; tidak dikirim ulang otomatis.');
    const updated = await getState();
    if (!updated?.running) return { state: updated };
    updated.paused = false;
    await saveState(updated);
    await arm(updated.nextAt);
    return { state: updated };
  }
  state.paused = false;
  if (state.phase === 'waiting') { state.phase = 'ready'; state.attemptId = null; }
  state.nextAt = Date.now();
  await saveState(state);
  await arm(state.nextAt);
  notify('Pengiriman dilanjutkan.', 'info');
  return { state };
}
async function stopQueue() {
  const state = await getState();
  if (!state?.running) throw new Error('Tidak ada campaign aktif.');
  if (state.phase === 'clicking' || state.phase === 'verify')
    await recordLog(state, 'Tidak Terkonfirmasi', 'Campaign dihentikan setelah percobaan kirim; tidak dikirim ulang.');
  state.running = false; state.paused = false; state.phase = 'stopped';
  await saveState(state);
  await chrome.alarms.clear(ALARM_NAME);
  await updateSchedule(state, 'stopped');
  notify('Pengiriman dihentikan.', 'info', { stopped: true });
  return { state };
}
async function updateSchedule(state, status) {
  if (!state.scheduleId) return;
  const schedule = await getSchedule();
  if (!schedule || schedule.id !== state.scheduleId) return;
  schedule.status = status;
  schedule.statusLabel = status === 'completed' ? 'Selesai' : 'Dihentikan';
  await saveSchedule(schedule);
  notifySchedule(schedule.statusLabel, status === 'completed' ? 'success' : 'warning', { done: true });
}
async function finishContact(snapshot, status, detail, pause = false) {
  const state = await getState();
  if (!state?.running || state.campaignId !== snapshot.campaignId ||
      state.attemptId !== snapshot.attemptId || state.index !== snapshot.index) return false;
  await recordLog(state, status, detail);
  state.index++;
  state.attemptId = null; state.phase = 'ready';
  state.baseline = []; state.paused = state.paused || pause;
  if (state.index >= state.contacts.length) {
    state.running = false; state.paused = false; state.phase = 'completed';
    await saveState(state);
    await chrome.alarms.clear(ALARM_NAME);
    await updateSchedule(state, 'completed');
    notify('Selesai memproses ' + state.contacts.length + ' kontak.', 'info', { done: true });
    return true;
  }
  state.nextAt = Date.now() + (Math.floor(Math.random() * (state.maxDelay - state.minDelay + 1)) + state.minDelay) * 1000;
  await saveState(state);
  if (!state.paused) await arm(state.nextAt);
  notify(status + ': ' + detail + (pause ? ' Campaign dijeda untuk pemeriksaan.' : ''), status === 'Terkirim' ? 'success' : 'warning');
  return true;
}
async function recordLog(state, status, detail) {
  const contact = state.contacts[state.index];
  if (!contact) return;
  const data = await chrome.storage.local.get({ [LOG_KEY]: [] });
  const logs = Array.isArray(data[LOG_KEY]) ? data[LOG_KEY] : [];
  const id = state.campaignId + ':' + state.index;
  if (logs.some(log => log.id === id)) return;
  logs.unshift({ id, campaignId: state.campaignId, time: new Date().toISOString(), name: contact.name,
    company: contact.company_name, phone: contact.phone_number, status, detail: status === 'Terkirim' ? '' : detail });
  await chrome.storage.local.set({ [LOG_KEY]: logs.slice(0, 5000) });
}

// Self-contained injection. Only a visible exact number in the active chat header
// is accepted. Saved names/group names and URL alone are not recipient proof.
// No click if recipient, composer, or scoped send button is ambiguous.
function inspectChat(phone, expected, mode, baseline = []) {
  const normalize = value => String(value || '').replace(/\r\n?/g, '\n').trim();
  const visible = node => !!node && node.getBoundingClientRect().width > 0 && node.getBoundingClientRect().height > 0;
  const main = document.querySelector('#main');
  const header = main?.querySelector('header');
  if (!visible(header)) return { kind: 'unverified' };
  const isNumber = value => /^\+?[\d ()-]+$/.test(String(value || '').trim()) && String(value).replace(/\D/g, '') === phone;
  const candidates = [...header.querySelectorAll('span[title], span[dir="auto"]')].filter(visible);
  // Check the primary chat title only, not a group participant/subtitle.
  const title = candidates[0];
  if (!title || !isNumber(title.getAttribute('title') || title.textContent)) return { kind: 'unverified' };
  // A numeric display name alone is not proof: a group/contact could use it.
  // Require corroborating recipient IDs in the rendered conversation. Unknown
  // formats (including opaque IDs) intentionally fail closed.
  const messageId = node => node.closest('[data-id]')?.getAttribute('data-id') || node.querySelector('[data-id]')?.getAttribute('data-id');
  const idsInChat = [...main.querySelectorAll('.message-in,.message-out')].map(messageId).filter(Boolean);
  const personalId = id => /^(?:true|false)_(\d+)@(?:c\.us|s\.whatsapp\.net)_/.exec(id)?.[1];
  if (!idsInChat.length || idsInChat.some(id => personalId(id) !== phone)) return { kind: 'unverified' };
  const outgoing = [...main.querySelectorAll('.message-out')].map(node => {
    const id = messageId(node);
    const body = node.querySelector('[data-pre-plain-text] .selectable-text') || node.querySelector('.selectable-text.copyable-text');
    return { id, text: normalize(body?.innerText || body?.textContent) };
  }).filter(item => item.id);
  if (mode === 'verify') return { kind: outgoing.some(item => !baseline.includes(item.id) && item.text === normalize(expected)) ? 'confirmed' : 'pending' };
  const footer = main.querySelector('footer');
  if (!visible(footer)) return { kind: 'pending' };
  const composers = [...footer.querySelectorAll('[contenteditable="true"][role="textbox"], [contenteditable="true"][data-tab]')].filter(visible);
  if (composers.length !== 1 || normalize(composers[0].innerText || composers[0].textContent) !== normalize(expected) || !normalize(expected))
    return { kind: 'mismatch' };
  const buttons = [...footer.querySelectorAll('button[aria-label="Send"],button[aria-label="Kirim"],[data-testid="compose-btn-send"],[data-icon="send"]')]
    .map(node => node.closest('button,[role="button"]')).filter(node => visible(node) && !node.disabled && node.getAttribute('aria-disabled') !== 'true');
  const unique = [...new Set(buttons)];
  if (unique.length !== 1) return { kind: 'pending' };
  const ids = outgoing.map(item => item.id);
  // Snapshot BEFORE click. If the worker dies after this click the persisted
  // clicking phase is treated as uncertain, never retried automatically.
  unique[0].click();
  return { kind: 'clicked', baseline: ids };
}
async function tick(tabEvent = null) {
  const state = await getState();
  if (!state?.running || state.paused) return;
  if (!(await WABlastLicense.getStatus()).valid) {
    state.paused = true; await saveState(state); await chrome.alarms.clear(ALARM_NAME);
    notify('Lisensi tidak aktif. Campaign dijeda.', 'error'); return;
  }
  if (tabEvent != null && (state.tabId !== tabEvent || state.phase === 'ready')) return;
  if (state.phase === 'clicking') {
    return finishContact(state, 'Tidak Terkonfirmasi', 'Proses terputus ketika Kirim ditekan.', true);
  }
  const contact = state.contacts[state.index];
  if (!contact) return stopQueue();
  const expected = renderMessage(state, contact);
  if (state.phase === 'ready') {
    if (Date.now() < state.nextAt) return arm(state.nextAt);
    state.attemptId = crypto.randomUUID();
    if (!expected.trim()) {
      await saveState(state); return finishContact(state, 'Gagal', 'Pesan personalisasi kosong.', true);
    }
    try {
      const tabs = await chrome.tabs.query({ url: WA_URL + '*' });
      const tab = tabs.find(t => t.id === state.tabId) || tabs.find(t => t.active) || tabs[0] ||
        await chrome.tabs.create({ url: WA_URL, active: true });
      state.tabId = tab.id; state.phase = 'waiting'; state.deadline = Date.now() + WAIT_LIMIT;
      await saveState(state);
      await chrome.tabs.update(tab.id, { url: WA_URL + 'send?phone=' + encodeURIComponent(contact.phone_number) + '&text=' + encodeURIComponent(expected), active: true });
      await arm(Date.now() + 3000);
      notify('Memeriksa chat tujuan ' + (state.index + 1) + '/' + state.contacts.length + '.', 'info');
    } catch (error) {
      await saveState(state);
      await finishContact(state, 'Gagal', 'Tidak dapat membuka chat.', true);
    }
    return;
  }
  if (state.phase !== 'waiting' && state.phase !== 'verify') return;
  if (Date.now() >= state.deadline) return finishContact(state, state.phase === 'verify' ? 'Tidak Terkonfirmasi' : 'Gagal',
    state.phase === 'verify' ? 'Pesan keluar baru belum terbukti.' : 'Identitas penerima atau isi pesan tidak dapat dipastikan.', true);
  const mode = state.phase === 'verify' ? 'verify' : 'send';
  try {
    const tab = await chrome.tabs.get(state.tabId);
    if (!tab.url?.startsWith(WA_URL)) return finishContact(state, mode === 'verify' ? 'Tidak Terkonfirmasi' : 'Gagal', 'Tab WhatsApp berubah.', true);
    if (tab.status === 'loading') return arm(Date.now() + 3000);
    if (mode === 'send') { state.phase = 'clicking'; await saveState(state); }
    const res = await chrome.scripting.executeScript({ target: { tabId: state.tabId }, func: inspectChat,
      args: [contact.phone_number, expected, mode, state.baseline || []] });
    const result = res?.[0]?.result;
    if (mode === 'send' && result?.kind === 'clicked') {
      state.phase = 'verify'; state.baseline = result.baseline; state.deadline = Date.now() + WAIT_LIMIT;
      await saveState(state); return arm(Date.now() + 3000);
    }
    if (mode === 'verify' && result?.kind === 'confirmed') return finishContact(state, 'Terkirim', '');
    if (mode === 'send' && !result) return finishContact(state, 'Tidak Terkonfirmasi', 'Tidak ada hasil dari halaman; tidak dicoba ulang.', true);
    if (mode === 'send') { state.phase = 'waiting'; await saveState(state); }
    await arm(Date.now() + 3000);
  } catch (error) {
    await finishContact(state, state.phase === 'clicking' || mode === 'verify' ? 'Tidak Terkonfirmasi' : 'Gagal',
      'Tab atau proses pemeriksaan terputus; tidak dicoba ulang.', true);
  }
}
async function createSchedule(message) {
  await WABlastLicense.requireActive();
  const input = inputCampaign(message);
  const scheduleAt = Number(message.scheduleAt);
  if (!Number.isFinite(scheduleAt) || scheduleAt < Date.now() + 60000) throw new Error('Jadwal minimal 1 menit dari sekarang.');
  if ((await getState())?.running) throw new Error('Masih ada campaign aktif.');
  if ((await getSchedule())?.status === 'scheduled') throw new Error('Batalkan jadwal lama terlebih dahulu.');
  const schedule = { ...input, id: crypto.randomUUID(), scheduleAt, status: 'scheduled', statusLabel: 'Menunggu', createdAt: Date.now() };
  await saveSchedule(schedule);
  try { await chrome.alarms.create(SCHEDULE_ALARM, { when: scheduleAt }); }
  catch (error) { schedule.status = 'failed'; await saveSchedule(schedule); throw error; }
  notifySchedule('Jadwal tersimpan untuk ' + new Date(scheduleAt).toLocaleString() + '.', 'success');
  return { schedule };
}
async function cancelSchedule() {
  const schedule = await getSchedule();
  if (!schedule || !['scheduled','missed','failed'].includes(schedule.status)) throw new Error('Tidak ada jadwal yang dapat dibatalkan.');
  schedule.status = 'cancelled'; schedule.statusLabel = 'Dibatalkan';
  await saveSchedule(schedule); await chrome.alarms.clear(SCHEDULE_ALARM);
  notifySchedule('Jadwal pengiriman dibatalkan.', 'info', { cancelled: true });
  return { schedule };
}
async function startScheduled() {
  const schedule = await getSchedule();
  if (!schedule || schedule.status !== 'scheduled' || schedule.scheduleAt > Date.now()) return;
  if (!schedule.id) {
    schedule.status = 'missed'; schedule.statusLabel = 'Jadwal versi lama perlu dibuat ulang';
    await saveSchedule(schedule); notifySchedule(schedule.statusLabel, 'warning'); return;
  }
  // Never unexpectedly send a stale campaign after browser downtime.
  if (Date.now() - schedule.scheduleAt > 120000) {
    schedule.status = 'missed'; schedule.statusLabel = 'Terlewat'; await saveSchedule(schedule);
    notifySchedule('Jadwal terlewat; buat jadwal baru jika masih diperlukan.', 'warning'); return;
  }
  try {
    schedule.status = 'started'; await saveSchedule(schedule);
    await startQueue(schedule, schedule.id);
    notifySchedule('Pengiriman terjadwal dimulai.', 'info', { started: true });
  } catch (error) {
    schedule.status = 'failed'; schedule.statusLabel = error.message; await saveSchedule(schedule);
    notifySchedule('Jadwal gagal: ' + error.message, 'error');
  }
}
async function recover() {
  const schedule = await getSchedule();
  if (schedule?.status === 'scheduled') {
    if (schedule.id && schedule.scheduleAt > Date.now()) await chrome.alarms.create(SCHEDULE_ALARM, { when: schedule.scheduleAt });
    else {
      schedule.status = 'missed'; schedule.statusLabel = 'Jadwal lama/terlewat; buat ulang';
      await saveSchedule(schedule); await chrome.alarms.clear(SCHEDULE_ALARM);
    }
  }
  const state = await getState();
  if (schedule?.status === 'started' && (!state?.running || state.scheduleId !== schedule.id)) {
    schedule.status = 'failed'; schedule.statusLabel = 'Campaign terjadwal terputus';
    await saveSchedule(schedule);
  }
  if (state?.running && !state.campaignId) {
    state.running = false; state.paused = false; state.phase = 'stopped'; await saveState(state);
    notify('Antrean versi lama dihentikan; periksa riwayat sebelum membuat campaign baru.', 'warning');
  } else if (state?.running && !state.paused) {
    state.paused = true; await saveState(state); await chrome.alarms.clear(ALARM_NAME);
    notify('Campaign dijeda setelah restart. Periksa riwayat sebelum melanjutkan.', 'warning');
  }
}
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  const actions = {
    WA_BLAST_START: () => startQueue(message), WA_BLAST_STOP: stopQueue, WA_BLAST_PAUSE: pauseQueue, WA_BLAST_RESUME: resumeQueue,
    WA_BLAST_GET_STATE: async () => ({ state: await getState() }), WA_BLAST_SCHEDULE: () => createSchedule(message),
    WA_BLAST_CANCEL_SCHEDULE: cancelSchedule, WA_BLAST_GET_SCHEDULE: async () => ({ schedule: await getSchedule() })
  };
  if (!Object.hasOwn(actions, message?.type)) return;
  serial(actions[message.type]).then(result => reply({ ok: true, ...result }), error => reply({ ok: false, error: error.message }));
  return true;
});
chrome.tabs.onUpdated.addListener((id, change) => { if (change.status === 'complete') event(() => tick(id)); });
chrome.tabs.onRemoved.addListener(id => event(async () => {
  const state = await getState();
  if (!state?.running || state.tabId !== id || state.phase === 'ready') return;
  await finishContact(state, ['clicking','verify'].includes(state.phase) ? 'Tidak Terkonfirmasi' : 'Gagal', 'Tab WhatsApp ditutup.', true);
}));
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === ALARM_NAME) event(() => tick());
  if ([SCHEDULE_ALARM, SCHEDULE_WATCHDOG].includes(alarm.name)) event(startScheduled);
  if (alarm.name === SCHEDULE_WATCHDOG) event(async () => {
    const state = await getState();
    if (state?.running && !state.paused && !(await chrome.alarms.get(ALARM_NAME))) await tick();
  });
});
chrome.runtime.onStartup.addListener(() => event(recover));
chrome.runtime.onInstalled.addListener(() => event(recover));
chrome.alarms.get(SCHEDULE_WATCHDOG).then(alarm => {
  if (!alarm) return chrome.alarms.create(SCHEDULE_WATCHDOG, { periodInMinutes: 1 });
}).catch(console.error);
