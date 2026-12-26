globalThis.WABLAST_MEDIA_BUILD = '1.8.5';
// Serialized by chrome.scripting.executeScript. All dependencies are local.
async function sendCampaignMedia(media, caption, expectedPhone, marker) {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const visible = el => Boolean(el && el.isConnected && el.getBoundingClientRect().width &&
    el.getBoundingClientRect().height && getComputedStyle(el).visibility !== 'hidden');
  const normalized = value => String(value || '').replace(/[\u200b\u200e\u200f\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  const valueOf = el => normalized(el?.value ?? el?.innerText ?? el?.textContent);
  let currentStage = 'init';
  const report = async stage => {
    currentStage = stage;
    try {
      await chrome.runtime.sendMessage({ type: 'WA_BLAST_MEDIA_STAGE', marker, build: '1.8.5', stage });
    } catch (_) { /* Progress is diagnostic only. The independent send guard remains mandatory. */ }
  };
  const fail = detail => ({ status: 'Gagal', detail: detail + ' [Media v1.8.5 · ' + currentStage + ']' });
  const uncertain = detail => ({ status: 'Tidak Terkonfirmasi', detail: detail + ' [Media v1.8.5 · ' + currentStage + ']' });
  const find = (root, selector) => Array.from(root.querySelectorAll(selector)).filter(visible);
  const enabled = el => visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
  const sendSelector = '[data-testid="compose-btn-send"],[data-testid="send"],[data-testid="media-send"],[data-icon="send"],[data-icon*="send-filled"],[aria-label="Send" i],[aria-label="Kirim" i]';
  const asButton = el => el.closest('button,[role="button"]') || el;
  const sendButtons = () => [...new Set(find(document, sendSelector).map(asButton))].filter(enabled);
  const compatibleRoute = () => {
    if (location.hostname !== 'web.whatsapp.com') return false;
    const phone = new URLSearchParams(location.search).get('phone');
    return !phone || phone === expectedPhone;
  };
  let interrupted = false;
  let cancelled = false;
  const touch = event => { if (event.isTrusted) interrupted = true; };
  const until = async (fn, timeout) => {
    const end = Date.now() + timeout;
    let nextCheck = 0;
    do {
      if (interrupted || !compatibleRoute()) return null;
      if (Date.now() >= nextCheck) {
        if (!(await stillAllowed())) { cancelled = !interrupted && compatibleRoute(); return null; }
        nextCheck = Date.now() + 2000;
      }
      const result = fn();
      if (result) return result;
      await wait(250);
    } while (Date.now() < end);
    return null;
  };
  const stillAllowed = async () => {
    if (interrupted || !compatibleRoute()) return false;
    try {
      const result = await chrome.runtime.sendMessage({ type: 'WA_BLAST_MEDIA_CHECK', marker });
      return result?.ok && result.allowed;
    } catch (_) { return false; }
  };

  if (!compatibleRoute()) return fail('Nomor tujuan tidak sesuai dengan URL WhatsApp Web.');
  if (!marker || !marker.startsWith('WABLAST-MEDIA-')) return fail('Penanda chat belum tersedia. Hentikan antrean lama lalu mulai kembali.');
  if (!media || !['image', 'document'].includes(media.kind) || !media.base64) return fail('Data lampiran tidak valid.');

  // Watch the exact unique draft populated by /send?phone=…&text=….
  // Saved contact names, @lid IDs and a stripped phone query are not failures
  // when this fresh marker is present in the intended chat composer.
  const composerSelector = '[contenteditable="true"],textarea';
  let composerSeen = false;
  const findMarker = () => {
    const candidates = find(document, composerSelector);
    composerSeen ||= candidates.some(el => el.closest('#main,footer') || el.getAttribute('role') === 'textbox');
    return candidates.find(el => valueOf(el) === marker) || null;
  };

  document.addEventListener('pointerdown', touch, true);
  document.addEventListener('keydown', touch, true);
  try {
    await report('wait-chat');
    const chatComposer = await until(findMarker, 45000);
    if (!chatComposer) return fail(cancelled ? 'Antrean dihentikan sebelum chat siap.' : interrupted
      ? 'Halaman WhatsApp dioperasikan saat chat dibuka. Mulai kembali dan jangan berpindah chat.'
      : composerSeen
        ? 'Kolom chat terlihat, tetapi penanda tujuan belum muncul. Periksa bahwa nomor aktif dan chat benar-benar terbuka.'
        : 'Kolom pesan WhatsApp belum ditemukan. Pastikan akun terhubung dan nomor valid.');
    if (!(await stillAllowed())) return fail('Antrean dibatalkan sebelum lampiran disiapkan.');
    await report('chat-ready');

    const chatRoot = chatComposer.closest('#main') || chatComposer.closest('[role="main"]');
    const footer = chatComposer.closest('footer,[data-testid="conversation-compose-box"],[data-testid="conversation-compose-box-wrapper"]');
    const headerIdentity = () => {
      const header = chatRoot?.querySelector('header');
      if (!header || !visible(header)) return '';
      const title = find(header, '[title]').map(el => el.title).find(Boolean);
      return title || normalized(header.innerText || header.textContent).split(' ')[0] || '';
    };
    const initialIdentity = headerIdentity();
    const sameChat = () => {
      if (interrupted || !compatibleRoute()) return false;
      if (chatRoot && !chatRoot.isConnected) return false;
      const currentIdentity = headerIdentity();
      return !initialIdentity || !currentIdentity || initialIdentity === currentIdentity;
    };

    // Remove ONLY the exact marker, not another draft. Never press Send in the
    // chat composer, even if a media picker fails.
    chatComposer.focus();
    if (chatComposer.matches('textarea')) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(chatComposer, '');
      chatComposer.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(chatComposer);
      selection.removeAllRanges();
      selection.addRange(range);
      document.execCommand('delete', false);
    }
    await wait(300);
    if (valueOf(chatComposer) || findMarker()) return fail('Penanda tujuan tidak berhasil dikosongkan. Lampiran belum dikirim; hapus teks sementara di chat.');
    if (!sameChat()) return fail('Chat berubah sebelum lampiran disiapkan.');
    await report('draft-cleared');

    let file;
    try {
      const binary = atob(media.base64);
      const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
      file = new File([bytes], media.name, { type: media.type });
    } catch (error) { return fail('Tidak dapat membaca lampiran: ' + error.message); }

    const beforeOutgoing = new Set(document.querySelectorAll('.message-out'));
    const beforeIds = new Set(Array.from(beforeOutgoing, el => el.closest('[data-id]')?.getAttribute('data-id')).filter(Boolean));
    const preexisting = new Set(Array.from(document.querySelectorAll(sendSelector)).map(asButton));
    const beforeInputs = new Set(document.querySelectorAll('input[type="file"]'));
    const attachSelector = '[data-icon="plus-rounded"],[data-icon="clip"],[data-icon="attach-menu-plus"],[data-icon*="attachment"],[data-icon*="attach"],[data-icon*="paperclip"],[data-testid="clip"],[title="Attach" i],[title="Lampirkan" i],[aria-label="Attach" i],[aria-label="Lampirkan" i],[aria-label="Lampiran" i],[aria-label="Attach file" i],[aria-label="Lampirkan file" i]';
    // Some WhatsApp layouts use a div instead of a footer. Search around the
    // marker-verified composer, then within the active chat if needed.
    let attach = null;
    let parent = chatComposer.parentElement;
    for (let i = 0; parent && i < 8; i++, parent = parent.parentElement) {
      if (parent === document.body || parent === document.documentElement || parent.id === 'app') break;
      const matches = [...new Set(find(parent, attachSelector).map(asButton))].filter(enabled);
      if (matches.length === 1) { attach = matches[0]; break; }
      if (matches.length > 1 || parent === chatRoot) break;
    }
    if (!attach && footer) {
      const matches = [...new Set(find(footer, attachSelector).map(asButton))].filter(enabled);
      if (matches.length === 1) attach = matches[0];
    }

    // Reject any already-open media dialog to avoid mixing attachments.
    if (find(document, '[role="dialog"]').length) return fail('Tutup dialog WhatsApp Web sebelum mengirim lampiran.');
    if (!(await stillAllowed())) return fail('Antrean dibatalkan sebelum membuka lampiran.');
    await report('attach-menu');
    if (attach && typeof attach.click === 'function') attach.click();
    else attach = null;

    const matchInput = input => {
      if (input.disabled) return false;
      const accept = String(input.accept || '').toLowerCase().split(',').map(x => x.trim());
      const imageAccept = accept.some(x => x === 'image/*' || x.startsWith('image/'));
      const extension = '.' + media.name.split('.').pop().toLowerCase();
      if (media.kind === 'image') return imageAccept && accept.some(x => x === 'image/*' || x === media.type || x === extension);
      return !imageAccept && (accept.includes('*') || accept.includes('*/*') ||
        accept.includes(media.type) || accept.includes(extension) ||
        (media.type.startsWith('application/') && accept.includes('application/*')) ||
        (!input.accept && !beforeInputs.has(input)));
    };
    let input = null;
    if (attach) input = await until(() => {
      if (!sameChat()) return null;
      const matches = Array.from(document.querySelectorAll('input[type="file"]')).filter(matchInput);
      const newlyOpened = matches.filter(el => !beforeInputs.has(el));
      return newlyOpened.length === 1 ? newlyOpened[0] : matches.length === 1 ? matches[0] : null;
    }, 6000);

    if (!sameChat() || !(await stillAllowed())) return fail('Proses dibatalkan sebelum file dimasukkan.');
    try {
      const transfer = new DataTransfer();
      transfer.items.add(file);
      if (input) {
        await report('file-picker');
        input.files = transfer.files;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (media.kind === 'image' && visible(chatComposer) && valueOf(chatComposer) === '') {
        // ClipboardEvent carries a local File without modifying the user's
        // system clipboard; WhatsApp may handle it like pasting an image.
        await report('image-paste');
        chatComposer.focus();
        chatComposer.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
      } else return fail(attach ? 'Pemilih dokumen WhatsApp tidak ditemukan.' : 'Tombol lampiran WhatsApp Web tidak ditemukan.');
    } catch (error) { return fail('Tidak dapat menyiapkan file: ' + error.message); }

    const captionSelector = '[contenteditable="true"],textarea';
    const hasMedia = root => media.kind === 'image'
      ? find(root, 'img[src^="blob:"],img[src^="data:"],canvas,[data-testid*="media-preview"],[data-testid*="image-preview"]').length > 0
      : normalized(root.innerText || root.textContent).includes(media.name);
    await report('wait-preview');
    const preview = await until(() => {
      if (!sameChat()) return null;
      for (const button of sendButtons()) {
        if (preexisting.has(button) || (footer && footer.contains(button))) continue;
        let root = button.parentElement;
        for (let i = 0; root && i < 11; i++, root = root.parentElement) {
          if (root === document.body || root === document.documentElement || root.id === 'app' || root === chatRoot || root.contains(chatComposer)) break;
          if (!hasMedia(root)) continue;
          const editors = find(root, captionSelector).filter(el => el !== chatComposer);
          if (caption && editors.length !== 1) continue;
          return { root, button, editor: editors.length === 1 ? editors[0] : null };
        }
      }
      return null;
    }, 20000);
    if (!preview) return fail(cancelled ? 'Antrean dihentikan sebelum file dikirim.' : interrupted ? 'Chat dioperasikan saat lampiran diproses; file belum dikirim.' :
      'File telah dimasukkan, tetapi pratinjau lampiran atau kolom caption WhatsApp belum ditemukan. File belum dikirim.');

    await report('preview-ready');
    if (caption) {
      const editor = preview.editor;
      editor.focus();
      if (editor.matches('textarea')) {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(editor, caption);
        editor.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(editor);
        selection.removeAllRanges();
        selection.addRange(range);
        document.execCommand('insertText', false, caption);
      }
      await wait(300);
      if (valueOf(editor) !== normalized(caption)) return fail('Caption tidak dapat dimasukkan dengan benar. File belum dikirim.');
    }
    await report('ready-send');
    if (!(await stillAllowed()) || !sameChat() || !visible(preview.root) || !hasMedia(preview.root) ||
        !enabled(preview.button) || preexisting.has(preview.button) || footer?.contains(preview.button)) {
      return fail('Pratinjau atau chat berubah, atau antrean dihentikan. File belum dikirim.');
    }

    preview.button.click();
    await report('verify-send');
    const confirmed = await until(() => {
      if (!sameChat()) return null;
      return Array.from(document.querySelectorAll('.message-out')).find(node => {
        if (beforeOutgoing.has(node)) return false;
        const id = node.closest('[data-id]')?.getAttribute('data-id');
        if (id && beforeIds.has(id)) return false;
        const text = normalized(node.innerText || node.textContent);
        if (caption && !text.includes(normalized(caption))) return false;
        if (media.kind === 'document') return text.includes(media.name);
        return Array.from(node.querySelectorAll('img[src^="blob:"],img[src^="data:"], [data-testid*="image-thumb"], [data-testid*="image-message"]'))
          .some(el => !el.matches('img') || (el.getBoundingClientRect().width >= 40 && el.getBoundingClientRect().height >= 40));
      });
    }, 15000);
    return confirmed ? { status: 'Terkirim', detail: '' } :
      uncertain('Tombol kirim lampiran telah ditekan, tetapi pesan keluar baru tidak dapat diverifikasi. Periksa chat sebelum mencoba ulang.');
  } finally {
    document.removeEventListener('pointerdown', touch, true);
    document.removeEventListener('keydown', touch, true);
  }
}
