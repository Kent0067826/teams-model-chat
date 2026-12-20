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
  const normal = s => current === s && isApp() && !blocked();
  const fresh = () => isApp() && empty(editor()) && !blocked() && !questions().length && !answers().length;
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
    if (mode === 'page') return;
    const button = one('button[data-test-id="bard-mode-menu-button"]');
    demand(same(s) && button && button.getAttribute('aria-expanded') !== 'true', 'mode');
    press(button);
    await wait(500);
    demand(same(s));
    const available = all('[role="menuitemradio"][data-test-id^="bard-mode-option-"]');
    const choices = available.filter(el => identifyMode(text(el)) === mode);
    const choice = choices[0];
    if (choices.length !== 1 || choice.getAttribute('aria-disabled') === 'true' ||
        /upsell|upgrade|locked/i.test(choice.getAttribute('data-test-id'))) {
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
      const after = one('button[data-test-id="bard-mode-menu-button"]');
      demand(after && labels.some(part =>
        (after.getAttribute('aria-label') || '').toLowerCase().includes(part.toLowerCase())), 'mode');
    }
    await wait(300);
    demand(!all('[role="menuitemradio"][data-test-id^="bard-mode-option-"]').length, 'mode');
  }
  async function guard(s, mid) {
    const state = await chrome.runtime.sendMessage({ type: 'guard', id: s.id, mid });
    demand(state?.ok && same(s));
  }
  async function ask(s, msg) {
    demand(!s.busy && same(s) && empty(editor()), 'busy');
    s.busy = true;
    await choose(s, msg.mode);
    await guard(s, msg.mid);
    const input = editor();
    await write(input, msg.prompt, () => same(s) && editor() === input, false);
    await guard(s, msg.mid);
    demand(editor() === input && text(input) === msg.prompt && same(s));
    press(one(sendSelector));
    const deadline = Date.now() + 180000;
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
      const result = text(one('message-content', last));
      if (!result || result !== prior) { prior = result; continue; }
      demand([...result].length <= 3400, 'size');
      demand(empty(editor()) && last !== s.last);
      s.turns++;
      s.href = location.href;
      s.last = last;
      s.busy = false;
      const sent = await chrome.runtime.sendMessage({ type: 'answer', id: s.id, mid: msg.mid, answer: result });
      demand(sent?.ok, 'session');
      return;
    }
    throw Error('timeout');
  }
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (msg.type === 'probe') {
      if (!fresh()) { respond({ ok: false }); return; }
      chrome.runtime.sendMessage({ type: 'identify' }).then(info => respond({ ok: !!info?.doc, doc: info?.doc }));
      return true;
    }
    if (msg.type === 'arm') {
      if (!fresh()) { respond({ ok: false }); return; }
      current = { id: msg.id, href: location.href, turns: 0, busy: false };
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
