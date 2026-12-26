/* Run with Node.js 18+; mocks Chrome APIs, never makes a network request. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const data = {}, calls = { navigations: [], scripts: [], removed: [] };
const copy = structuredClone;
const event = { addListener() {} };
const chrome = {
  sidePanel: { setPanelBehavior: async () => {} },
  storage: {
    onChanged: event,
    local: {
      get: async keys => typeof keys === 'string' ? { [keys]: copy(data[keys]) } :
        Array.isArray(keys) ? Object.fromEntries(keys.map(key => [key, copy(data[key])])) :
          Object.fromEntries(Object.entries(keys).map(([key, fallback]) => [key, copy(data[key] ?? fallback)])),
      set: async values => Object.assign(data, copy(values))
    }
  },
  runtime: { onMessage: event, onStartup: event, onInstalled: event, getManifest: () => ({version:'1.8.5'}), sendMessage: async () => {} },
  alarms: { onAlarm: event, create: async () => {}, clear: async () => {} },
  tabs: { onUpdated: event, query: async () => [{ id: 7 }], get: async () => ({status:'loading'}), update: async (_, change) => calls.navigations.push(change.url) },
  scripting: { executeScript: async args => { calls.scripts.push(args); return [{ result: { status: 'Terkirim' } }]; } }
};
const ctx = vm.createContext({
  chrome, importScripts() {}, console, crypto: require('node:crypto').webcrypto,
  WABlastLicense: { getStatus: async () => ({ valid: true }), requireActive: async () => {} },
  WABlastMedia: {
    get: async meta => { if (!meta || meta.id !== 'media-1') throw new Error('File tidak tersedia'); return meta; },
    payload: async meta => ({ ...meta, base64: 'dGVzdA==' }),
    remove: async meta => calls.removed.push(meta.id)
  },
  WABLAST_MEDIA_BUILD: '1.8.5',
  sendCampaignMedia() {}
});
vm.runInContext(fs.readFileSync(path.join(root, 'background.js'), 'utf8'), ctx);
const run = source => vm.runInContext(source, ctx);
const info = {
  contacts: [{ name: 'Budi', phone_number: '6281234567890', custom_fields: { Kota: 'Banda Aceh' } }],
  minDelay: 5, maxDelay: 5, message: 'Halo [Nama] di [Kota]'
};
ctx.mediaCampaign = { ...info, media: { id: 'media-1', kind: 'document', name: 'offer.pdf', size: 4, type: 'application/pdf' } };
ctx.textCampaign = info;

(async () => {
  const build = run('getBuildInfo()');
  assert.equal(build.manifestVersion, '1.8.5');
  assert.equal(build.backgroundBuild, '1.8.5');
  assert.equal(build.mediaBuild, '1.8.5');
  ctx.WABLAST_MEDIA_BUILD = '1.8.3';
  await assert.rejects(run('startQueue(mediaCampaign)'), /Versi file extension tidak sama/);
  ctx.WABLAST_MEDIA_BUILD = '1.8.5';
  await run('startQueue(mediaCampaign)');
  const mediaURL = new URL(calls.navigations[0]);
  assert.equal(mediaURL.searchParams.get('phone'), '6281234567890');
  const marker = mediaURL.searchParams.get('text');
  assert.match(marker, /^WABLAST-MEDIA-/);
  assert.equal(marker, data.waBlastQueueState.mediaMarker);
  assert.equal(data.waBlastMediaProgress.stage, 'navigation');
  assert.equal((await run("checkMediaAttempt({marker:'wrong'}, {tab:{id:7}})")).allowed, false);
  await run('attemptSend(7)');
  assert.equal(calls.scripts[0].func, ctx.sendCampaignMedia);
  assert.equal(calls.scripts[0].args[1], 'Halo Budi di Banda Aceh');
  assert.equal(calls.scripts[0].args[2], '6281234567890');
  assert.equal(calls.scripts[0].args[3], marker);
  assert.equal(data.waBlastMediaProgress.stage, 'inject');
  assert.equal(data.waBlastQueueState.mediaMarker, undefined);
  assert.equal(calls.scripts[0].args[0].name, 'offer.pdf');
  assert.equal(data.waBlastLogs[0].status, 'Terkirim');
  assert.equal(data.waBlastQueueState.running, false);
  assert.deepEqual(calls.removed, ['media-1']);
  await run('startQueue(textCampaign)');
  assert.match(calls.navigations[1], /&text=Halo%20Budi%20di%20Banda%20Aceh$/);
  await run('attemptSend(7)');
  assert.equal(calls.scripts[1].args[0], 'Halo Budi di Banda Aceh');
  assert.equal(data.waBlastQueueState.running, false);
  ctx.scheduled = { ...ctx.mediaCampaign, scheduleAt: Date.now() + 120000, message: '' };
  await run('createScheduledCampaign(scheduled)');
  assert.equal(data.waBlastScheduledCampaign.media.id, 'media-1');
  assert.equal(data.waBlastScheduledCampaign.message, '');
  await run('cancelScheduledCampaign()');
  assert.equal(data.waBlastScheduledCampaign.status, 'cancelled');
  assert.equal(data.waBlastScheduledCampaign.media, undefined);
  assert.deepEqual(calls.removed, ['media-1', 'media-1']);
  // A scheduled file survives until the scheduled queue has finished.
  await run('createScheduledCampaign(scheduled)');
  data.waBlastScheduledCampaign.scheduleAt = Date.now() - 1000;
  await run('startScheduledCampaign()');
  assert.equal(data.waBlastQueueState.media.id, 'media-1');
  assert.equal(data.waBlastScheduledCampaign.status, 'started');
  await run('attemptSend(7)');
  assert.equal(data.waBlastScheduledCampaign.status, 'completed');
  assert.equal(data.waBlastQueueState.running, false);
  assert.equal(data.waBlastScheduledCampaign.media, undefined);
  assert.deepEqual(calls.removed, ['media-1', 'media-1', 'media-1']);
  await assert.rejects(run("startQueue({...mediaCampaign, media: {id: 'missing'}})"), /File tidak tersedia/);
  await assert.rejects(run("startQueue({...textCampaign, message: ''})"), /Isi template/);
  await run('startQueue(mediaCampaign)');
  data.waBlastQueueState.processing = true;
  ctx.marker = data.waBlastQueueState.mediaMarker;
  assert.equal((await run('checkMediaAttempt({marker}, {tab:{id:7}})')).allowed, true);
  assert.equal((await run('checkMediaAttempt({marker}, {tab:{id:8}})')).allowed, false);
  assert.equal((await run("reportMediaStage({marker,build:'1.8.5',stage:'wait-chat'}, {tab:{id:7}})")).accepted, true);
  assert.equal(data.waBlastMediaProgress.stage, 'wait-chat');
  assert.equal((await run("reportMediaStage({marker,build:'1.8.3',stage:'ready-send'}, {tab:{id:7}})")).accepted, false);
  assert.equal(data.waBlastMediaProgress.stage, 'wait-chat');
  await run('stopQueue()');
  assert.equal((await run('checkMediaAttempt({marker}, {tab:{id:7}})')).allowed, false);
  console.log('PASS: immediate media, unique draft marker, text regression, scheduled media, cancel, cleanup, missing file, stop guard, mismatched media build rejection, progress stages');
})().catch(error => { console.error(error); process.exitCode = 1; });
