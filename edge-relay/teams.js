(() => {
  const { one, text, empty, blocked, wait, demand, press, write, parse, fail } = Relay;
  const titleSelector = '[data-tid="chat-title"]';
  const listSelector = '[data-tid="message-pane-list-viewport"]';
  const editorSelector = '[data-tid="ckeditor"][contenteditable="true"][role="textbox"]';
  const rowSelector = '[data-tid="chat-pane-message"][data-mid]';
  const sendSelector = 'button[data-tid="sendMessageCommands-send"],button[data-tid="newMessageCommands-send"]';
  const last = list => [...list.querySelectorAll(rowSelector)].at(-1);
  const mid = row => row?.getAttribute('data-mid') || '';
  const body = row => row?.querySelector('[id="content-' + mid(row) + '"]');
  const nearEnd = list => list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  const onlyMe = title => !!title?.closest('[id="chat-header-48:notes"]') &&
    /[(（]\s*(?:You|你|我自己|您)\s*[)）]$/i.test(text(title)) &&
    document.title.includes(text(title)) && ['https://teams.cloud.microsoft', 'https://teams.microsoft.com',
      'https://teams.live.com'].includes(location.origin);
  const extras = () => Relay.all('[data-tid="attachment-preview"],[data-tid="file-preview"],[data-tid="quote-reply"]').length > 0;
  function locate() {
    const title = one(titleSelector), list = one(listSelector), editor = one(editorSelector);
    if (!onlyMe(title) || !list || !nearEnd(list) || !empty(editor) || blocked() || extras()) return;
    const newest = last(list);
    if (newest && (!/^\d{13}$/.test(mid(newest)) || !body(newest))) return;
    return { title, list, editor, name: text(title), href: location.href, since: Date.now(),
      high: Number(mid(newest)) || 0, until: 0, job: null };
  }
  let current;
  function valid(s) {
    return current === s && s.href === location.href && onlyMe(s.title) && text(s.title) === s.name &&
      one(titleSelector) === s.title && one(listSelector) === s.list && one(editorSelector) === s.editor &&
      !blocked();
  }
  function clear() {
    current?.observer?.disconnect();
    clearTimeout(current?.timer);
    current = undefined;
  }
  function halt(s, error) {
    if (current !== s) return;
    clear();
    fail(s.id, error);
  }
  function read(row, photosOnly) {
    const node = body(row);
    const wrapper = row.closest('[data-testid="message-wrapper"]') || row;
    if (!node || !node.getClientRects().length || wrapper.querySelector(
      'blockquote,[data-tid*="quoted"],[data-tid*="reply-preview"],[data-tid*="forwarded"],' +
      '[data-tid*="file-card"],[data-tid*="message-edited"],[data-tid*="link-preview"]'
    )) return;
    const images = [...node.querySelectorAll('img')];
    const value = text(node);
    const explicit = /^gemini(?:[\s，,:：]|$)/i.test(value);
    // Images must be inside this exact new message. No avatars, files, quotes,
    // link previews, ambient notes or images from surrounding messages.
    if (images.length && !explicit && !(photosOnly && !value)) return;
    if (!images.length && wrapper.querySelector('[data-tid*="attachment"]')) {
      demand(!explicit, 'image');
      return;
    }
    for (const el of node.querySelectorAll('*')) {
      const visual = images.length && (el.tagName === 'IMG' || el.querySelector('img'));
      if (visual && /^(IMG|P|DIV|SPAN|FIGURE|PICTURE|BUTTON)$/.test(el.tagName)) continue;
      if (!/^(P|DIV|SPAN|BR|B|STRONG|EM|I|U|UL|OL|LI|H[1-6]|PRE|CODE)$/.test(el.tagName) ||
          el.matches('[hidden],[aria-hidden="true"],[contenteditable="false"]')) return;
    }
    return { value, images };
  }
  function source(img) { return img.currentSrc || img.src; }
  function renderPixels(img) {
    // Re-encode only already-rendered pixels. Never pass URLs, cookies, EXIF,
    // original names or file handles across the two sites.
    try {
      const w = img.naturalWidth, h = img.naturalHeight;
      demand(img.complete && img.getClientRects().length && w >= 32 && h >= 32 &&
        !img.closest('[hidden],[data-tid*="emoji"],[data-tid*="avatar"]') &&
        /^(blob:https:\/\/teams\.|data:image\/(?:png|jpeg|webp);base64,|https:\/\/)/i.test(source(img)), 'image');
      const factor = Math.min(1, 3072 / Math.max(w, h), Math.sqrt(5000000 / (w * h)));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(w * factor);
      canvas.height = Math.round(h * factor);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL('image/png');
      demand(png.startsWith('data:image/png;base64,'), 'image');
      return png.slice(22);
    } catch { throw Error('image'); }
  }
  async function pixels(img) {
    if (!img.complete) {
      try { await Promise.race([img.decode(), wait(7000)]); } catch { throw Error('image'); }
    }
    return renderPixels(img);
  }
  function same(s, requireEnd = true) {
    const j = s.job;
    if (!j || !valid(s) || (requireEnd && !nearEnd(s.list)) || extras()) return false;
    if (j.echo) {
      const latest = last(s.list);
      return mid(latest) === j.echo.key && RelayFormat.matches(body(latest), j.echo.plain);
    }
    const row = last(s.list);
    if (mid(row) !== j.mid || (row !== j.row && !j.images.length)) return false;
    const now = read(row, s.photosOnly);
    if (now?.value !== j.value || now.images.length !== j.images.length) return false;
    // Teams replaces local previews with server-backed blobs. A refreshed URL
    // or remounted image is safe only if it renders the exact PNG we submitted.
    for (const [i, img] of now.images.entries()) {
      if (img === j.images[i] && source(img) === j.sources[i]) continue;
      try {
        if (renderPixels(img) !== j.files[i]) return false;
      } catch { return false; }
      j.images[i] = img;
      j.sources[i] = source(img);
    }
    j.row = row;
    return true;
  }
  async function scan(s) {
    if (current !== s) return;
    demand(valid(s));
    if (s.job || !nearEnd(s.list)) return;
    const row = last(s.list);
    const key = mid(row);
    if (!row || !/^\d{13}$/.test(key) || Number(key) <= s.high) return;
    const now = Date.now();
    if (Number(key) <= s.since || now - Number(key) > 90000 || Number(key) - now > 20000) return;
    const message = read(row, s.photosOnly);
    if (!message || (!message.value && !message.images.length)) return;
    const { value, images } = message;
    s.high = Number(key);
    const req = images.length && (!value || /^gemini[\s，,:：]*$/i.test(value))
      ? { prompt: '请看所附图片。如果图里有题目，按题目要求直接作答；否则简要描述可见内容。按原方向仔细核对数字和文字，看不清的地方请明确指出，不要猜测。', mode: '' }
      : parse(value, s.follow && now < s.until && !images.length);
    if (!req) return;
    if (req.stop) { s.until = 0; return; }
    demand(empty(s.editor) && !extras(), 'draft');
    demand([...req.prompt].length <= 20000, 'size');
    demand(images.length <= 3, 'image');
    const files = [];
    s.job = { mid: key, row, value, sent: false, images, sources: images.map(source), files };
    for (const img of images) {
      files.push(await pixels(img));
      demand(files.reduce((n, file) => n + file.length, 0) <= 16 * 1024 * 1024, 'image');
    }
    demand(same(s) && empty(s.editor), 'changed');
    const result = await chrome.runtime.sendMessage({ type: 'ask', id: s.id, mid: key, ...req, files });
    demand(result?.ok, 'session');
  }
  function schedule(s) {
    if (current !== s) return;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      s.timer = 0;
      scan(s).catch(error => halt(s, error));
    }, 800);
  }
  async function deliver(s, post) {
    demand(same(s) && empty(s.editor), 'draft');
    await write(s.editor, post.plain, () => same(s, false), true, post.html);
    // A growing CKEditor can shrink the viewport before Teams anchors it
    // back to the bottom. Do not scroll for the user or send while scrolled up.
    for (let i = 0; !nearEnd(s.list) && i < 10; i++) {
      demand(same(s, false) && RelayFormat.matches(s.editor, post.plain));
      await wait(150);
    }
    demand(same(s) && RelayFormat.matches(s.editor, post.plain));
    press(one(sendSelector));
    for (let i = 0; i < 24; i++) {
      await wait(500);
      demand(valid(s));
      const row = last(s.list);
      if (!/^\d{13}$/.test(mid(row)) || Number(mid(row)) <= s.high || !empty(s.editor) || !body(row)) continue;
      demand(RelayFormat.matches(body(row), post.plain) && !row.querySelector('[data-tid*="failed"]'), 'uncertain');
      s.high = Number(mid(row));
      s.job.echo = { key: mid(row), plain: post.plain };
      return;
    }
    throw Error('uncertain');
  }
  async function reply(s, msg) {
    demand(same(s) && !s.job.sent && msg.mid === s.job.mid);
    s.job.sent = true;
    const label = { deep: 'Neon', auto: '自动', fast: '日常', code: 'Carbon' }[msg.mode] || '';
    const title = (msg.fallback ? 'Neon 不可用，已选' : '') + label;
    const posts = msg.parts.map((p, i) => RelayFormat.post(p, title, i, msg.parts.length));
    for (const post of posts) await deliver(s, post);
    s.until = Date.now() + 600000;
    const ack = await chrome.runtime.sendMessage({ type: 'echo', id: s.id, mid: msg.mid });
    demand(ack?.ok, 'session');
    s.job = null;
    schedule(s);
  }
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (msg.type === 'probe') {
      if (!locate()) { respond({ ok: false }); return; }
      chrome.runtime.sendMessage({ type: 'identify' }).then(info => respond({ ok: !!info?.doc, doc: info?.doc }));
      return true;
    }
    if (msg.type === 'arm') {
      const found = locate();
      if (!found) { respond({ ok: false }); return; }
      clear();
      const s = current = { ...found, id: msg.id, follow: msg.follow, photosOnly: msg.photosOnly === true };
      s.observer = new MutationObserver(() => schedule(s));
      s.observer.observe(s.list, { childList: true, subtree: true, characterData: true });
      s.observer.observe(s.title, { childList: true, subtree: true, characterData: true });
      s.observer.observe(document.head, { childList: true, subtree: true, characterData: true });
      respond({ ok: true });
      return;
    }
    const s = current;
    if (!s || s.id !== msg.id) { respond({ ok: false }); return; }
    if (msg.type === 'stop') { clear(); respond({ ok: true }); return; }
    if (msg.type === 'health') { respond({ ok: valid(s) }); return; }
    if (msg.type === 'guard') { respond({ ok: same(s) && s.job.mid === msg.mid && empty(s.editor) }); return; }
    if (msg.type === 'answer' && same(s) && !s.job.sent && msg.mid === s.job.mid) {
      respond({ ok: true });
      reply(s, msg).catch(error => halt(s, error));
    } else respond({ ok: false });
  });
  addEventListener('pagehide', () => { if (current) halt(current, Error('session')); });
})();
