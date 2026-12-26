// This function is serialized by chrome.scripting.executeScript: keep it self-contained.
async function sendCampaignMedia(media, caption, expectedPhone) {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const visible = el => Boolean(el && el.isConnected && el.getBoundingClientRect().width &&
    el.getBoundingClientRect().height && getComputedStyle(el).visibility !== 'hidden');
  const normalized = value => String(value || '').replace(/\s+/g, ' ').trim();
  const fail = detail => ({ status: 'Gagal', detail });
  const uncertain = detail => ({ status: 'Tidak Terkonfirmasi', detail });
  const find = (root, selector) => Array.from(root.querySelectorAll(selector)).filter(visible);
  const enabled = el => visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
  const sendSelector = '[data-testid="compose-btn-send"],[data-testid="send"],[data-icon="send"],[aria-label="Send"],[aria-label="Kirim"]';
  const asButton = el => el.closest('button,[role="button"]') || el;
  const sendButtons = () => [...new Set(find(document, sendSelector).map(asButton))].filter(enabled);
  const correctRoute = () => {
    if (location.hostname !== 'web.whatsapp.com') return false;
    const routePhone = new URLSearchParams(location.search).get('phone');
    if (routePhone && routePhone !== expectedPhone) return false;
    // Some WhatsApp Web builds remove the phone query after opening a chat.
    // In that case require a matching, visible chat identity, not a name match.
    const main = document.querySelector('#main');
    const chatIds = Array.from(main?.querySelectorAll('[data-id]') || [])
      .map(el => String(el.getAttribute('data-id')).match(/^(?:true|false)_([0-9]+)@(?:c\.us|s\.whatsapp\.net)_/))
      .filter(Boolean).map(match => match[1]);
    if (chatIds.length) return chatIds.every(phone => phone === expectedPhone);
    const header = main?.querySelector('header');
    const labels = header ? [header.innerText, ...Array.from(header.querySelectorAll('[title]'), el => el.title)] : [];
    if (labels.some(text => /^[+\d\s().-]+$/.test(String(text || '').trim()) &&
      String(text).replace(/\D/g, '') === expectedPhone)) return true;
    return routePhone === expectedPhone;
  };
  const until = async (fn, timeout) => {
    const end = Date.now() + timeout;
    do {
      const result = fn();
      if (result) return result;
      await wait(250);
    } while (Date.now() < end);
    return null;
  };
  if (location.hostname !== 'web.whatsapp.com' || (new URLSearchParams(location.search).get('phone') && new URLSearchParams(location.search).get('phone') !== expectedPhone)) return fail('Nomor tujuan tidak sesuai dengan URL WhatsApp Web.');
  if (!media || !['image', 'document'].includes(media.kind) || !media.base64) return fail('Data lampiran tidak valid.');

  // Wait for the target chat, not just the WhatsApp home screen.
  const footer = await until(() => correctRoute() && find(document, '#main footer').find(el =>
    find(el, '[contenteditable="true"]').length), 45000);
  if (!footer) return fail('Chat tujuan belum siap atau WhatsApp Web belum terhubung.');
  const chatComposer = find(footer, '[contenteditable="true"]')[0];
  if (normalized(chatComposer.innerText || chatComposer.textContent)) {
    return fail('Chat tujuan memiliki draft teks. Kosongkan draft sebelum mengirim lampiran.');
  }
  const preexisting = new Set(sendButtons());
  const existingDialogs = find(document, '[role="dialog"]');
  if (existingDialogs.length) return fail('Tutup dialog WhatsApp Web sebelum mengirim lampiran.');

  const attachSelector = '[data-icon="plus-rounded"],[data-icon="clip"],[data-icon="attach-menu-plus"],[data-testid="clip"],[title="Attach"],[title="Lampirkan"],[aria-label="Attach"],[aria-label="Lampirkan"]';
  const attach = find(footer, attachSelector).map(asButton).find(enabled);
  if (!attach) return fail('Tombol lampiran WhatsApp Web tidak ditemukan.');
  attach.click();

  // WhatsApp exposes separate picker inputs for images and documents. Never
  // fall back to an arbitrary input or click the normal chat Send button.
  const matchInput = input => {
    if (input.disabled) return false;
    const accept = String(input.accept || '').toLowerCase().split(',').map(x => x.trim());
    const imageAccept = accept.some(x => x === 'image/*' || x.startsWith('image/'));
    const extension = '.' + media.name.split('.').pop().toLowerCase();
    if (media.kind === 'image') return imageAccept && accept.some(x => x === 'image/*' || x === media.type || x === extension);
    return !imageAccept && (accept.includes('*') || accept.includes('*/*') ||
      accept.includes(media.type) || accept.includes(extension) ||
      (media.type.startsWith('application/') && accept.includes('application/*')));
  };
  const input = await until(() => {
    if (!correctRoute()) return null;
    const matches = Array.from(document.querySelectorAll('input[type="file"]')).filter(matchInput);
    return matches.length === 1 ? matches[0] : null;
  }, 8000);
  if (!input) return fail('Pemilih file WhatsApp tidak ditemukan atau tidak dapat dipastikan jenisnya.');

  const beforeOutgoing = new Set(document.querySelectorAll('.message-out'));
  const beforeIds = new Set(Array.from(beforeOutgoing, el => el.closest('[data-id]')?.getAttribute('data-id')).filter(Boolean));
  try {
    const binary = atob(media.base64);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const file = new File([bytes], media.name, { type: media.type });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  } catch (error) {
    return fail('Tidak dapat menyiapkan file: ' + error.message);
  }

  const captionSelector = '[contenteditable="true"][role="textbox"],[contenteditable="true"][data-tab],[contenteditable="true"][aria-label],textarea';
  const hasMedia = root => media.kind === 'image'
    ? find(root, 'img[src^="blob:"],img[src^="data:"],canvas,[data-testid*="media-preview"],[data-testid*="image-preview"]').length > 0
    : normalized(root.innerText || root.textContent).includes(media.name);
  const preview = await until(() => {
    if (!correctRoute()) return null;
    for (const button of sendButtons()) {
      if (preexisting.has(button) || footer.contains(button)) continue;
      // Search only a small, newly visible preview subtree. The chat timeline
      // and global page are never valid scopes for a media Send button.
      let root = button.parentElement;
      for (let i = 0; root && i < 9; i++, root = root.parentElement) {
        if (root === document.body || root === document.documentElement || root.id === 'app' || root.id === 'main' || root.contains(footer)) break;
        if (!hasMedia(root)) continue;
        const editors = find(root, captionSelector).filter(el => el !== chatComposer);
        if (caption && editors.length !== 1) continue;
        return { root, button, editor: editors.length === 1 ? editors[0] : null };
      }
    }
    return null;
  }, 20000);
  if (!preview) return fail('Pratinjau lampiran atau kolom caption yang sesuai tidak ditemukan. File belum dikirim.');

  if (caption) {
    const editor = preview.editor;
    editor.focus();
    if (editor.matches('textarea')) {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(editor, caption);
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
    if (normalized(editor.value ?? editor.innerText ?? editor.textContent) !== normalized(caption)) {
      return fail('Caption tidak dapat dimasukkan dengan benar. File belum dikirim.');
    }
  }
  if (!correctRoute() || !visible(preview.root) || !hasMedia(preview.root) ||
      !enabled(preview.button) || preexisting.has(preview.button) || footer.contains(preview.button)) {
    return fail('Pratinjau lampiran berubah. File belum dikirim.');
  }

  preview.button.click();
  // Never infer success merely because the preview closed. Look for a new
  // outgoing media bubble (not an existing message or a composer reset).
  const confirmed = await until(() => {
    if (!correctRoute()) return null;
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
}
