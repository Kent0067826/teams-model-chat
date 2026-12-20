(() => {
  const { one, all, text, empty, blocked, demand, wait, press, write, identifyMode, fail } = Relay;
  const editor = () => one('rich-textarea [contenteditable="true"][role="textbox"]');
  const questions = () => [...document.querySelectorAll('user-query')];
  const answers = () => [...document.querySelectorAll('model-response')];
  const isApp = () => location.origin === 'https://gemini.google.com' &&
    /^\/(?:u\/\d+\/)?app(?:\/|$)/.test(location.pathname);
  const sendSelector = 'input-area-v2 button[aria-label="发送"],input-area-v2 button[aria-label="发送提示"],' +
    'input-area-v2 button[aria-label="Send"],input-area-v2 button[aria-label="Send message"]';
  const copying = 'button[aria-label="复制"],button[aria-label="Copy"],button[aria-label="Copy response"],button[aria-label="复制回答"]';
  const generating = 'button[aria-label="停止回答"],button[aria-label="停止生成"],button[aria-label="Stop response"],button[aria-label="Stop generating"]';
  const account = () => location.pathname.match(/^\/u\/(\d+)\//)?.[1] || '默认';
  const normal = s => current === s && isApp() && s.account === account() && !blocked();
  const modeButton = () => one('button[data-test-id="bard-mode-menu-button"]');
  function selectedMode() {
    const button = modeButton();
    const label = button?.getAttribute('aria-label') || '';
    if (/\bNeon\b|更深入的分析/i.test(label)) return 'deep';
    if (/\bAuto(?:matic)?\b|自动/i.test(label)) return 'auto';
    if (/\b(?:Helium|Fast)\b|氦|日常帮助/i.test(label)) return 'fast';
    if (/\bCarbon\b|代码和复杂工作/i.test(label)) return 'code';
    return identifyMode(text(button));
  }
  function pageLabel() {
    const mode = { deep: 'Neon', auto: '自动', fast: '日常', code: 'Carbon' }[selectedMode()] || '网页模式';
    const temp = one('button[aria-label="关闭临时对话"],button[aria-label="Turn off temporary chat"]');
    return '账号 ' + account() + ' · ' + mode + (temp ? ' · 临时对话' : '');
  }
  const previews = () => all('input-area-v2 img.gem-attachment-style-img,input-area-v2 img.preview-image');
  const removers = () => all('input-area-v2 button[aria-label="移除附件"],input-area-v2 button[aria-label="Remove attachment"],' +
    'input-area-v2 button[aria-label="Remove file"],input-area-v2 button[aria-label="移除文件"]');
  const clearInput = () => empty(editor()) && !previews().length && !removers().length;
  const fresh = () => isApp() && clearInput() && !blocked() && !questions().length && !answers().length;
  let current;
  function same(s) {
    return normal(s) && location.href === s.href && questions().length === s.turns && answers().length === s.turns &&
      (!s.turns || answers().at(-1) === s.last);
  }
  function halt(s, error) {
    if (current !== s) return;
    current = undefined;
    fail(s.id, error);
  }
  async function choose(s, mode) {
    if (mode === 'page') return selectedMode();
    const prefer = mode === 'neon-first';
    if (prefer) mode = 'deep';
    const button = modeButton();
    demand(same(s) && button && button.getAttribute('aria-expanded') !== 'true', 'mode');
    if (selectedMode() === mode && !button.disabled && button.getAttribute('aria-disabled') !== 'true') return mode;
    press(button);
    await wait(500);
    demand(same(s));
    const available = all('[role="menuitemradio"][data-test-id^="bard-mode-option-"]');
    const options = type => available.filter(el => identifyMode(text(el)) === type);
    const locked = el => el.disabled || el.getAttribute('aria-disabled') === 'true' ||
      /upsell|upgrade|locked|unavailable/i.test(el.getAttribute('data-test-id'));
    // Only a known and explicitly unavailable Neon option permits a fallback.
    // A changed menu, quota notice after submission or timeout never causes a replay.
    if (prefer && options('deep').length === 1 && locked(options('deep')[0])) {
      mode = ['auto', 'fast'].find(m => options(m).length === 1 && !locked(options(m)[0]));
      if (!mode) {
        if (button.getAttribute('aria-expanded') === 'true') press(button);
        throw Error('upgrade');
      }
    }
    const choices = options(mode);
    const choice = choices[0];
    if (choices.length !== 1 || locked(choice)) {
      if (button.getAttribute('aria-expanded') === 'true') press(button);
      throw Error(choices.length === 1 ? 'upgrade' : 'mode');
    }
    // Click the option label, never a nested "set default" button.
    if (choice.getAttribute('aria-checked') === 'true') press(button);
    else {
      const labels = text(choice).split('\n').filter(Boolean);
      const label = labels[0];
      const target = [...choice.querySelectorAll('span,div')].find(el => text(el) === label && !el.closest('button'));
      demand(target, 'mode');
      press(target);
      await wait(500);
      demand(same(s));
    }
    await wait(300);
    demand(same(s) && selectedMode() === mode &&
      !all('[role="menuitemradio"][data-test-id^="bard-mode-option-"]').length, 'mode');
    return mode;
  }
  async function guard(s, mid) {
    const state = await chrome.runtime.sendMessage({ type: 'guard', id: s.id, mid });
    demand(state?.ok && same(s));
  }
  function verifyAttachments(count) {
    const photos = previews();
    return photos.length === count && removers().length === count &&
      photos.every(img => img.complete && img.naturalWidth > 0) &&
      !all('input-area-v2 [role="progressbar"],input-area-v2 [aria-busy="true"]').length;
  }
  async function attach(s, files, input) {
    const transfer = new DataTransfer();
    for (const [index, data] of files.entries()) {
      const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(data) :
        Uint8Array.from(atob(data), c => c.charCodeAt(0));
      transfer.items.add(new File([bytes], 'image-' + (index + 1) + '.png', { type: 'image/png' }));
    }
    input.focus();
    demand(same(s) && clearInput() && document.activeElement === input, 'draft');
    input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }));
    for (let i = 0; i < 60; i++) {
      await wait(500);
      demand(same(s) && input === editor() && empty(input), 'draft');
      demand(previews().length <= files.length && removers().length <= files.length, 'upload');
      if (verifyAttachments(files.length) && one(sendSelector) && !one(sendSelector).disabled) {
        await wait(500);
        if (verifyAttachments(files.length)) return;
      }
    }
    throw Error('upload');
  }
  async function ask(s, msg) {
    demand(!s.busy && same(s) && clearInput(), 'busy');
    s.busy = true;
    const mode = await choose(s, msg.mode);
    await guard(s, msg.mid);
    const input = editor();
    const files = msg.files || [];
    if (files.length) {
      await attach(s, files, input);
      await guard(s, msg.mid);
    }
    demand(verifyAttachments(files.length), 'upload');
    await write(input, msg.prompt, () => same(s) && editor() === input, false);
    await guard(s, msg.mid);
    demand(editor() === input && text(input).replace(/\s+/g, ' ') === msg.prompt.replace(/\s+/g, ' ') && same(s));
    demand(selectedMode() === mode, 'mode');
    demand(verifyAttachments(files.length), 'upload');
    press(one(sendSelector));
    const deadline = Date.now() + 300000;
    let prior = '';
    while (Date.now() < deadline) {
      await wait(850);
      demand(normal(s));
      if (s.turns) demand(location.href === s.href);
      const q = questions(), a = answers();
      demand(q.length <= s.turns + 1 && a.length <= s.turns + 1);
      if (q.length !== s.turns + 1 || a.length !== s.turns + 1) continue;
      // Gemini renders the question twice: an accessible heading prefixed
      // with "You said", and the actual lines. Only compare the latter.
      const query = q.at(-1).querySelector('.query-text');
      const lines = [...(query?.querySelectorAll('.query-text-line') || [])];
      const question = lines.length ? lines.map(text).join('\n').trim() : text(query);
      if (!question) continue;
      demand(question.replace(/\s+/g, ' ') === msg.prompt.replace(/\s+/g, ' '));
      const last = a.at(-1);
      if (!one(copying, last) || all(generating).length) { prior = ''; continue; }
      demand(q.at(-1).querySelectorAll('img.preview-image').length === files.length, 'upload');
      const parts = RelayFormat.extract(one('message-content', last));
      const result = JSON.stringify(parts);
      if (!parts.length || result !== prior) { prior = result; continue; }
      demand(empty(editor()) && last !== s.last);
      s.turns++;
      s.href = location.href;
      s.last = last;
      s.busy = false;
      const sent = await chrome.runtime.sendMessage({ type: 'answer', id: s.id, mid: msg.mid, parts, mode });
      demand(sent?.ok, 'session');
      return;
    }
    throw Error('timeout');
  }
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (msg.type === 'probe') {
      if (!fresh()) { respond({ ok: false }); return; }
      chrome.runtime.sendMessage({ type: 'identify' }).then(info =>
        respond({ ok: !!info?.doc, doc: info?.doc, label: pageLabel() }));
      return true;
    }
    if (msg.type === 'arm') {
      if (!fresh()) { respond({ ok: false }); return; }
      current = { id: msg.id, account: account(), href: location.href, turns: 0, busy: false };
      respond({ ok: true });
      return;
    }
    const s = current;
    if (!s || msg.id !== s.id) { respond({ ok: false }); return; }
    if (msg.type === 'stop') { current = undefined; respond({ ok: true }); return; }
    if (msg.type === 'health') { respond({ ok: s.busy ? normal(s) : same(s) }); return; }
    if (msg.type === 'ask' && !s.busy && same(s)) {
      respond({ ok: true });
      ask(s, msg).catch(error => halt(s, error));
    } else respond({ ok: false });
  });
  addEventListener('pagehide', () => { if (current) halt(current, Error('session')); });
})();
