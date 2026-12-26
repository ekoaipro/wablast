/* Node-only regression for the initial media chat gate with mock browser DOM. */
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'media-send.js'), 'utf8');
const marker = 'WABLAST-MEDIA-new-test';
const media = { kind: 'document', name: 'info.pdf', type: 'application/pdf', base64: 'WA==' };

function fixture({ phoneQuery = '', draft = marker, stopAfterClear = false, stopImmediately = false } = {}) {
  let ticks = 0, checks = 0, sends = 0, deletes = 0;
  const composer = {
    isConnected: true, innerText: draft, textContent: draft,
    getBoundingClientRect: () => ({width:200,height:20}),
    closest: () => null, getAttribute: () => 'textbox',
    matches: () => false, focus() {},
    parentElement: null
  };
  const document = {
    querySelectorAll: selector => selector === '[contenteditable="true"],textarea' ? [composer] : [],
    addEventListener() {}, removeEventListener() {},
    createRange: () => ({selectNodeContents() {}}),
    execCommand(command) {
      assert.equal(command, 'delete');
      deletes++;
      composer.innerText = composer.textContent = '';
      return true;
    }
  };
  const ctx = vm.createContext({
    location: { hostname:'web.whatsapp.com', search:phoneQuery },
    URLSearchParams, document, getComputedStyle: () => ({visibility:'visible'}),
    window: {getSelection: () => ({removeAllRanges() {},addRange() {}})},
    Date: {now: () => (ticks += 1000)}, setTimeout: callback => callback(),
    atob, Uint8Array, File, DataTransfer: class {},
    chrome: { runtime: { sendMessage: async () => {
      checks++;
      return {ok:true, allowed: !stopImmediately && !(stopAfterClear && deletes > 0)};
    }}},
    console
  });
  vm.runInContext(source, ctx);
  const run = () => ctx.sendCampaignMedia(media, 'Halo', '6281234567890', marker);
  return {run, composer, counts: () => ({checks, sends, deletes})};
}
(async () => {
  // The URL is now "/", contact has no footer or numeric ID. The marker
  // still identifies the correct chat; it is cleared before any attachment.
  let f = fixture({stopAfterClear:true});
  let result = await f.run();
  assert.equal(result.status, 'Gagal');
  assert.match(result.detail, /dibatalkan/);
  assert.equal(f.counts().deletes, 1);
  assert.equal(f.composer.innerText, '');

  // A preexisting unrelated draft must never be erased.
  f = fixture({draft:'Draft lain'});
  result = await f.run();
  assert.equal(result.status, 'Gagal');
  assert.match(result.detail, /penanda tujuan belum muncul/);
  assert.equal(f.counts().deletes, 0);
  assert.equal(f.composer.innerText, 'Draft lain');

  // Wrong phone in the URL and cancelled campaign never touch the composer.
  f = fixture({phoneQuery:'?phone=6289999999999'});
  result = await f.run();
  assert.match(result.detail, /Nomor tujuan tidak sesuai/);
  assert.equal(f.counts().deletes, 0);
  f = fixture({stopImmediately:true});
  result = await f.run();
  assert.match(result.detail, /dihentikan/);
  assert.equal(f.counts().deletes, 0);
  console.log('PASS: stripped URL and no footer, unique marker removal, unrelated draft protection, wrong number, stopped queue');
})().catch(error => { console.error(error); process.exitCode = 1 });
