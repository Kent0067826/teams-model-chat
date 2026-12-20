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
  const onlyMe = title => !!title && /[(（]\s*(?:You|你|我自己)\s*[)）]$/i.test(text(title)) &&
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
  function plain(row) {
    const node = body(row);
    const wrapper = row.closest('[data-testid="message-wrapper"]') || row;
    if (!node || !node.getClientRects().length || wrapper.querySelector(
      'blockquote,[data-tid*="quoted"],[data-tid*="reply-preview"],[data-tid*="forwarded"],' +
      '[data-tid*="attachment"],[data-tid*="file-card"],[data-tid*="message-edited"]'
    )) return '';
    for (const el of node.querySelectorAll('*')) {
      if (!/^(P|DIV|SPAN|BR)$/.test(el.tagName) || el.matches('[hidden],[aria-hidden="true"],[contenteditable="false"]')) return '';
    }
    return text(node);
  }
  function same(s) {
    const j = s.job;
    return !!j && valid(s) && nearEnd(s.list) && !extras() && last(s.list) === j.row &&
      mid(j.row) === j.mid && plain(j.row) === j.value;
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
    const value = plain(row);
    if (!value) return;
    s.high = Number(key);
    const req = parse(value, s.follow && now < s.until);
    if (!req) return;
    if (req.stop) { s.until = 0; return; }
    demand(empty(s.editor) && !extras(), 'draft');
    demand([...req.prompt].length <= 4000, 'size');
    s.job = { mid: key, row, value, sent: false };
    const result = await chrome.runtime.sendMessage({ type: 'ask', id: s.id, mid: key, ...req });
    demand(result?.ok, 'session');
  }
  function schedule(s) {
    if (current !== s || s.timer) return;
    s.timer = setTimeout(() => {
      s.timer = 0;
      scan(s).catch(error => halt(s, error));
    }, 450);
  }
  async function reply(s, msg) {
    demand(same(s) && !s.job.sent && msg.mid === s.job.mid);
    s.job.sent = true;
    const label = { deep: 'Neon', auto: '自动', fast: '日常', code: 'Carbon' }[msg.mode];
    const value = '【Gemini 网页】' + (label ? (msg.fallback ? 'Neon 不可用，已选' : '') + label + ' · ' : '') + msg.answer;
    await write(s.editor, value, () => same(s), true);
    demand(same(s) && text(s.editor) === value);
    press(one(sendSelector));
    for (let i = 0; i < 24; i++) {
      await wait(500);
      demand(valid(s));
      const row = last(s.list);
      if (Number(mid(row)) <= Number(msg.mid) || !empty(s.editor)) continue;
      demand(text(body(row)) === value && !row.querySelector('[data-tid*="failed"]'), 'uncertain');
      s.high = Number(mid(row));
      s.until = Date.now() + 600000;
      const ack = await chrome.runtime.sendMessage({ type: 'echo', id: s.id, mid: msg.mid });
      demand(ack?.ok, 'session');
      s.job = null;
      schedule(s);
      return;
    }
    throw Error('uncertain');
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
      const s = current = { ...found, id: msg.id, follow: msg.follow };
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
