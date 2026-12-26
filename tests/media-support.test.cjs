/* Run with Node.js + Playwright + Chromium. No real WhatsApp access or sending. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const code = file => fs.readFileSync(path.join(root, file), 'utf8');

(async () => {
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    headless: true, args: ['--no-sandbox']
  });
  try {
    const page = await browser.newPage();
    const phone = '6281234567890';
    const marker = 'WABLAST-MEDIA-test-marker';
    await page.route('**/*', route => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><main id="main"><header>Test</header><section id="messages"></section><footer><div role="textbox" contenteditable="true"></div><button aria-label="Attach">Attach</button></footer></main>'
    }));
    const prepare = async (stripRoute = false) => {
      await page.goto('https://web.whatsapp.com/send?phone=' + phone);
      await page.addScriptTag({ content: code('media-send.js') });
      await page.evaluate(({ marker, stripRoute }) => {
        window.chrome ??= {};
        window.chrome.runtime ??= {};
        window.chrome.runtime.sendMessage = async () => ({ok:true,allowed:true});
        document.querySelector('footer [contenteditable]').textContent = marker;
        if (stripRoute) {
          history.replaceState({}, '', '/');
          // Simulate the modern chat layout without a footer or numeric contact ID.
          const footer = document.querySelector('footer');
          const wrapper = document.createElement('div');
          wrapper.append(...footer.childNodes);
          footer.replaceWith(wrapper);
        }
        window.sent = 0;
        window.addEventListener('click', event => {
          if (event.target.getAttribute('aria-label') !== 'Attach') return;
          const image = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*,video/mp4' });
          const doc = Object.assign(document.createElement('input'), { type: 'file', accept: '*' });
          document.body.append(image, doc);
          for (const input of [image, doc]) input.addEventListener('change', () => {
            const file = input.files[0];
            window.chosen = { name: file.name, type: file.type };
            const dialog = document.createElement('div');
            dialog.setAttribute('role', 'dialog');
            const media = input === image ? document.createElement('img') : document.createElement('span');
            if (input === image) {
              media.src = URL.createObjectURL(file);
              media.style.cssText = 'width:90px;height:90px';
            } else media.textContent = file.name;
            const caption = document.createElement('div');
            caption.setAttribute('contenteditable', 'true');
            caption.setAttribute('role', 'textbox');
            caption.style.cssText = 'height:24px; min-width:120px';
            const send = document.createElement('button');
            send.setAttribute('aria-label', 'Send'); send.textContent = 'Send preview';
            dialog.append(media, caption, send);
            document.body.append(dialog);
            send.addEventListener('click', () => {
              window.sent++;
              window.sentCaption = caption.innerText;
              const bubble = document.createElement('div');
              bubble.className = 'message-out';
              bubble.append(media, document.createTextNode(caption.innerText));
              document.getElementById('messages').append(bubble);
              dialog.remove();
            });
          });
        });
      }, {marker, stripRoute});
    };
    const sample = { base64: 'aGVsbG8=', name: 'info.pdf', type: 'application/pdf', kind: 'document' };
    await prepare();
    let result = await page.evaluate(({ sample, phone, marker }) => sendCampaignMedia(sample, 'Halo Budi', phone, marker), { sample, phone, marker });
    assert.equal(result.status, 'Terkirim');
    assert.equal(await page.evaluate(() => window.sentCaption), 'Halo Budi');
    assert.equal(await page.evaluate(() => window.chosen.name), 'info.pdf');
    await prepare(true);
    const image = { ...sample, name: 'poster.png', type: 'image/png', kind: 'image' };
    result = await page.evaluate(({ image, phone, marker }) => sendCampaignMedia(image, '', phone, marker), { image, phone, marker });
    assert.equal(result.status, 'Terkirim');
    assert.equal(await page.evaluate(() => window.sent), 1);
    await prepare();
    result = await page.evaluate(({sample, marker}) => sendCampaignMedia(sample, 'Halo', '12345678901', marker), { sample, marker });
    assert.equal(result.status, 'Gagal');
    assert.equal(await page.evaluate(() => window.sent), 0);
    await prepare();
    await page.evaluate(() => { window.chrome.runtime.sendMessage = async () => ({ok:true,allowed:false}); });
    result = await page.evaluate(({ sample, phone, marker }) => sendCampaignMedia(sample, '', phone, marker), { sample, phone, marker });
    assert.equal(result.status, 'Gagal');
    assert.equal(await page.evaluate(() => window.sent), 0);
    console.log('PASS: image, document with caption, wrong destination, stopped queue');

    await page.addScriptTag({ content: code('media-store.js') });
    const metadata = await page.evaluate(async () => {
      const file = new File(['hello'], 'data.pdf', { type: 'application/pdf' });
      return WABlastMedia.save(file, 'document');
    });
    await page.reload();
    await page.addScriptTag({ content: code('media-store.js') });
    const payload = await page.evaluate(meta => WABlastMedia.payload(meta), metadata);
    assert.equal(payload.base64, 'aGVsbG8=');
    assert.equal(payload.name, 'data.pdf');
    const bad = await page.evaluate(() => {
      try { WABlastMedia.describe(new File(['x'], 'bad.exe'), 'document'); return false; } catch { return true; }
    });
    assert.equal(bad, true);
    const oversized = await page.evaluate(() => {
      try { WABlastMedia.describe({ name: 'poster.png', size: 11 * 1024 ** 2 }, 'image'); return false; } catch { return true; }
    });
    assert.equal(oversized, true);
    await page.evaluate(meta => WABlastMedia.remove(meta), metadata);
    assert.equal(await page.evaluate(async meta => {
      try { await WABlastMedia.get(meta); return false; } catch { return true; }
    }, metadata), true);
    console.log('PASS: IndexedDB persists across reload; invalid format, oversized file and cleanup');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
