import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';

const code = file => readFileSync(new URL('../edge-relay/' + file, import.meta.url), 'utf8');
const shared = runInNewContext(code('shared.js') + '\nRelay');
const start = { type: 'start', site: 'personal', mode: 'page', follow: false, consent: true };

test('extension is restricted to Teams and Gemini web origins and packaged scripts', () => {
  const m = JSON.parse(code('manifest.json'));
  assert.equal(m.manifest_version, 3);
  assert.deepEqual(m.permissions, ['storage']);
  assert.deepEqual(m.host_permissions, ['https://teams.cloud.microsoft/*', 'https://teams.microsoft.com/*',
    'https://teams.live.com/*', 'https://gemini.google.com/*']);
  assert.deepEqual(m.content_scripts.flatMap(c => c.matches), m.host_permissions);
  for (const f of ['worker.js', 'shared.js', 'format.js', 'gemini.js', 'teams.js', 'popup.js']) {
    assert.doesNotMatch(code(f), /fetch\(|XMLHttpRequest|document\.cookie|navigator\.clipboard|localStorage/);
  }
});

test('prefix, follow-up, opt-out, other providers and answer loop prevention', () => {
  assert.equal(shared.parse('普通消息', false), null);
  assert.equal(shared.parse('继续说', true).prompt, '继续说');
  assert.equal(shared.parse('【Gemini 网页】Gemini，问题', true), null);
  for (const msg of ['【Gemini】 Neon\nanswer', '【Gemini 网页】Neon old']) {
    assert.equal(shared.parse(msg, true, true), null);
  }
  for (const msg of ['直接发问', 'Gemini 和其他模型有什么区别？', 'Claude 是什么？', '/path', '【作业】说明']) {
    assert.equal(shared.parse(msg, false, true).prompt, msg);
  }
  assert.equal(shared.parse('Claude 请回答', true), null);
  assert.equal(shared.parse('结束问答', true).stop, true);
  assert.equal(shared.parse('Gemini，问题', false).prompt, '问题');
  for (const [word, option, choice] of [
    ['自动', '自动', 'auto'], ['日常', '日常帮助\n氦', 'fast'],
    ['深入', '更深入的分析\nNeon', 'deep'], ['代码', '代码和复杂工作\nCarbon', 'code'],
  ]) {
    const req = shared.parse('Gemini ' + word + '，例子', false);
    assert.equal(req.mode, choice);
    assert.equal(req.prompt, '例子');
    assert.equal(shared.identifyMode(option), choice);
  }
  assert.equal(shared.identifyMode('Something new'), '');
});

async function panel(version = JSON.parse(code('manifest.json')).version) {
  const { document } = parseHTML(code('popup.html'));
  const get = id => document.getElementById(id);
  const actions = [];
  const hooks = {};
  let status = { stage: 'off' };
  const chrome = {
    storage: { local: { get: async () => ({}) }, session: { get: async () => ({}) },
      onChanged: { addListener() {} } },
    runtime: {
      getManifest: () => ({ version }),
      reload: () => actions.push('reload'),
      sendMessage: async data => {
        actions.push(data);
        if (data.type === 'candidates') return [{ label: 'Demo', tab: 2, doc: 'testdoc' }];
        if (data.type === 'start') status = { stage: 'ready', allMessages: data.allMessages,
          protectedTabs: 2, separateWindows: data.dedicated === true };
        return status;
      },
    },
  };
  for (const el of document.querySelectorAll('select')) {
    Object.defineProperty(el, 'value', { writable: true, value: '' });
    el.add = option => { el.value = option.value; };
  }
  runInNewContext(code('popup.js'), { document, chrome,
    addEventListener: (event, fn) => { hooks[event] = fn; },
    setInterval: fn => { hooks.tick = fn; }, Option: class {
    constructor(label, value) { this.value = value; }
  } });
  await delay(12);
  return { get, actions, hooks, update: s => { status = s; } };
}

test('the direct scope is explicit, consent resets on scope change and the panel shows the active mode', async () => {
  const { get, actions } = await panel();
  assert.equal(get('setup').hidden, false);
  assert.equal(get('allMessages').checked, false);
  get('consent').checked = true;
  get('consent').onchange();
  assert.equal(get('toggle').disabled, false);
  get('allMessages').checked = true;
  get('allMessages').onchange();
  assert.equal(get('limited').hidden, true);
  assert.equal(get('toggle').disabled, true);
  assert.equal(get('consent').checked, false);
  get('consent').checked = true;
  get('consent').onchange();
  await get('toggle').onclick();
  assert.equal(actions.at(-1).allMessages, true);
  assert.equal(actions.at(-1).site, 'school');
  assert.equal(actions.at(-1).mode, 'neon-first');
  assert.match(get('state').textContent, /已就绪 · 全部新消息/);
});

test('an unpacked panel with mismatched scripts cannot start or reload without an explicit update click', async () => {
  const { get, actions } = await panel('0.2.0');
  assert.equal(get('setup').hidden, true);
  assert.equal(get('applyUpdate').hidden, false);
  assert.deepEqual(actions, []);
  await get('applyUpdate').onclick();
  assert.deepEqual(actions.map(item => item.type || item), ['status', 'stop', 'reload']);
});

test('a refocused or visible dashboard checks live pages and forgets an expired target', async () => {
  const { get, actions, hooks, update } = await panel();
  get('dedicated').checked = true;
  get('allMessages').checked = true;
  get('consent').checked = true;
  await get('toggle').onclick();
  assert.equal(actions.at(-1).dedicated, true);
  assert.match(get('health').textContent, /2\/2.*两个窗口/);
  update({ stage: 'ready', sleeping: true, allMessages: true });
  await hooks.tick();
  assert.match(get('state').textContent, /休眠/);
  update({ stage: 'error', code: 'discarded' });
  await hooks.focus();
  assert.equal(get('state').textContent, '已暂停');
  assert.match(get('detail').textContent, /丢弃/);
  assert.equal(get('target').value, '');
  assert.equal(get('allMessages').checked, false);
  assert.equal(get('toggle').disabled, true);
});

// Drive the actual worker and both actual content scripts in three isolated
// JavaScript contexts. All pages, events and text here are synthetic.
function harness(origin = 'https://teams.live.com') {
  const id = 'fixture';
  const session = {}, local = {}, tabs = [];
  const storage = data => ({
    get: async () => structuredClone(data), set: async patch => Object.assign(data, structuredClone(patch)),
  });
  const noop = () => {};
  const send = (fn, msg, sender) => new Promise(resolve => {
    if (!fn(structuredClone(msg), sender, resolve)) resolve(undefined);
  });
  const events = {}, moves = [], updates = [];
  const byTab = n => tabs.find(t => t.tab.id === n);
  let worker;
  function reboot() {
    const chrome = {
      action: { setBadgeBackgroundColor: noop, setBadgeText: noop },
      storage: { local: storage(local), session: storage(session) },
      runtime: { id, onMessage: { addListener: fn => { worker = fn; } }, getURL: p => 'test://' + p },
      windows: { create: async properties => {
        moves.push(properties);
        const tab = byTab(properties.tabId).tab;
        Object.assign(tab, { active: true, windowId: tab.id + 1 });
      } },
      tabs: {
        onUpdated: { addListener: fn => { events.updated = fn; } },
        onRemoved: { addListener: fn => { events.removed = fn; } },
        onReplaced: { addListener: fn => { events.replaced = fn; } },
        query: async ({ url, windowId }) => tabs.filter(t => windowId !== undefined
          ? t.tab.windowId === windowId : url === t.origin + '/*').map(t => structuredClone(t.tab)),
        get: async n => {
          if (!byTab(n)) throw Error('Tab missing');
          return structuredClone(byTab(n).tab);
        },
        update: async (n, patch) => {
          const entry = byTab(n);
          if (!entry || entry.managed) throw Error('not permitted');
          updates.push([n, structuredClone(patch)]);
          Object.assign(entry.tab, patch);
          return structuredClone(entry.tab);
        },
        sendMessage: async (n, msg, options) => {
          const tab = tabs.find(t => t.tab.id === n);
          if (!tab || tab.tab.discarded || tab.tab.frozen) throw Error('unavailable');
          assert.ok(!options.documentId || options.documentId === tab.documentId);
          return send(tab.listener, msg, { id });
        },
      },
    };
    runInNewContext(code('worker.js'), { chrome, crypto, setTimeout, clearTimeout });
  }
  reboot();
  const baseTime = Date.now();
  let clock = baseTime;
  const advance = n => { clock += n; };
  function page(file, origin, html) {
    const { document: d, window } = parseHTML('<html><head></head><body>' + html + '</body></html>');
    const entry = { id, origin, frameId: 0, tab: { id: tabs.length + 1, autoDiscardable: true,
      groupId: -1, windowId: 1, active: tabs.length === 1 }, documentId: file };
    tabs.push(entry);
    const chrome = { runtime: { id, onMessage: { addListener: fn => { entry.listener = fn; } },
      sendMessage: msg => send(worker, msg, entry) } };
    function layout() {
      [...d.querySelectorAll('*')].forEach((el, i) => {
        el.getClientRects = () => [el.getBoundingClientRect()];
        el.getBoundingClientRect = () => ({ x: 10 * i, y: 0, width: 10, height: 10 });
        el.focus = () => { d.activeElement = el; };
      });
    }
    layout();
    d.elementFromPoint = x => [...d.querySelectorAll('*')][Math.floor(x / 10)];
    d.execCommand = (type, _, value) => { assert.equal(type, 'insertText'); d.activeElement.textContent = value; };
    runInNewContext(code('shared.js') + '\n' + code('format.js') + '\n' + code(file), {
      document: d, chrome, File, atob, TextEncoder, location: { origin, href: origin + '/app', pathname: '/app' },
      Date: { now: () => clock }, MutationObserver: window.MutationObserver,
      getComputedStyle: () => ({ visibility: 'visible' }), addEventListener: noop,
      setTimeout: (fn, ms) => setTimeout(fn, Math.min(4, ms)), clearTimeout,
      DataTransfer: class {
        files = [];
        items = { add: f => this.files.push(f) };
        setData(name, value) { this[name] = value; }
      },
      ClipboardEvent: class extends window.Event {
        constructor(type, init) { super(type, init); this.clipboardData = init.clipboardData; }
      },
    });
    return { d, layout };
  }
  const t = page('teams.js', origin,
    '<div id="chat-header-48:notes"><h2 data-tid="chat-title">Demo (You)</h2></div><main data-tid="message-pane-list-viewport"></main>' +
    '<div data-tid="ckeditor" role="textbox" contenteditable="true"></div><button data-tid="sendMessageCommands-send">Send</button>');
  const g = page('gemini.js', 'https://gemini.google.com',
    '<input-area-v2><rich-textarea><div role="textbox" contenteditable="true"></div></rich-textarea>' +
    '<button aria-label="发送">Send</button><button data-test-id="bard-mode-menu-button">Mode</button></input-area-v2>');
  t.d.title = 'Chat | Demo (You) | Microsoft Teams';
  const list = t.d.querySelector('main');
  Object.assign(list, { scrollHeight: 100, scrollTop: 0, clientHeight: 100 });
  const composer = t.d.querySelector('[role=textbox]');
  const answers = [], questions = [];
  const controls = { echo: true, pause: false, uploads: [], rich: [] };
  const originalCreate = t.d.createElement.bind(t.d);
  t.d.createElement = tag => tag !== 'canvas' ? originalCreate(tag) : {
    getContext() { return { drawImage: img => {
      if (img.invalid) throw Error('tainted');
      this.png = img.fixturePng || 'iVBORw0KGgoAAAANSUhEUg==';
    } }; },
    toDataURL() { return 'data:image/png;base64,' + this.png; },
  };
  g.d.querySelector('[role=textbox]').addEventListener('paste', e => {
    for (const file of e.clipboardData.files) {
      controls.uploads.push(file);
      if (controls.ignoreUpload) continue;
      const img = g.d.createElement('img');
      img.className = 'gem-attachment-style-img';
      Object.assign(img, { complete: true, naturalWidth: 384 });
      const remove = g.d.createElement('button');
      remove.setAttribute('aria-label', '移除附件');
      g.d.querySelector('input-area-v2').append(img, remove);
    }
    g.layout();
  });
  function add(value) {
    advance(10);
    const row = t.d.createElement('div');
    row.setAttribute('data-tid', 'chat-pane-message');
    row.setAttribute('data-mid', String(clock));
    row.innerHTML = '<div id="content-' + clock + '"><p></p></div>';
    row.querySelector('p').textContent = value;
    list.append(row);
    t.layout();
    return row;
  }
  add('Gemini，old content');
  composer.addEventListener('paste', event => {
    const html = event.clipboardData['text/html'];
    if (html) {
      controls.rich.push(html);
      composer.innerHTML = html;
    } else composer.textContent = event.clipboardData['text/plain'];
    if (controls.truncate) composer.textContent = composer.textContent.slice(0, 10);
    if (controls.onPaste) controls.onPaste(list);
    t.layout();
  });
  t.d.querySelector('button').onclick = () => {
    const value = composer.textContent;
    answers.push(value);
    composer.textContent = '';
    if (controls.echo) add(value);
  };
  function complete() {
    const a = g.d.createElement('model-response');
    a.innerHTML = '<message-content>answer ' + questions.length + '</message-content><button aria-label="复制">Copy</button>';
    if (controls.richAnswer) a.querySelector('message-content').innerHTML = controls.richAnswer;
    g.d.body.append(a);
    g.layout();
  }
  g.d.querySelector('[aria-label="发送"]').onclick = () => {
    const editor = g.d.querySelector('[role=textbox]');
    const q = g.d.createElement('user-query');
    q.innerHTML = '<div class="query-text"><h5 class="cdk-visually-hidden screen-reader-user-query-label"></h5><p class="query-text-line" aria-hidden="true"></p></div>';
    q.querySelector('h5').textContent = '你说 ' + editor.textContent;
    q.querySelector('.query-text-line').textContent = editor.textContent;
    for (const img of g.d.querySelectorAll('input-area-v2 img')) {
      img.className = 'preview-image';
      if (controls.lostUpload) img.remove();
      else q.append(img);
    }
    for (const remove of g.d.querySelectorAll('[aria-label="移除附件"]')) remove.remove();
    questions.push(editor.textContent);
    editor.textContent = '';
    g.d.body.append(q);
    if (!controls.pause) complete();
  };
  const popup = request => send(worker, request, { id, url: 'test://popup.html' });
  return { t, g, composer, controls, reboot, session, local, questions, answers, advance, popup, add,
    complete, tabs, events, moves, updates };
}
async function until(fn) {
  for (let i = 0; i < 160; i++) {
    if (fn()) return;
    await delay(5);
  }
  assert.fail('expected extension state was not reached');
}

test('two web turns, fresh service worker, no duplicate replies or persisted content', async () => {
  const h = harness();
  assert.equal((await h.popup({ ...start, follow: true })).stage, 'ready');
  h.add('a personal note');
  await delay(25);
  assert.equal(h.questions.length, 0);
  h.add('Gemini，example prompt');
  await until(() => h.answers.length === 1 && h.session.relay.stage === 'ready');
  h.reboot();
  h.add('what next?');
  await until(() => h.answers.length === 2 && h.session.relay.stage === 'ready');
  assert.deepEqual(h.questions, ['example prompt', 'what next?']);
  assert.deepEqual(h.answers, ['【Gemini】 answer 1', '【Gemini】 answer 2']);
  assert.doesNotMatch(JSON.stringify([h.session, h.local]), /example prompt|what next|answer 1|personal note/);
  h.advance(600001);
  h.add('unrelated');
  await delay(30);
  assert.equal(h.questions.length, 2);
  assert.equal((await h.popup({ type: 'stop' })).stage, 'off');
  h.add('Gemini，after stop');
  await delay(25);
  assert.equal(h.questions.length, 2);
});

test('only bound tabs are protected, previous exemptions survive stop and worker restarts', async () => {
  const h = harness();
  h.tabs[0].tab.autoDiscardable = false;
  h.tabs.push({ origin: 'https://example.invalid', tab: { id: 3, windowId: 1, autoDiscardable: true } });
  const result = await h.popup({ ...start, dedicated: true });
  assert.equal(result.protectedTabs, 2);
  assert.equal(result.separateWindows, true);
  assert.deepEqual(h.moves.map(m => [m.tabId, m.focused]), [[1, false], [2, false]]);
  assert.deepEqual(h.updates, [[2, { autoDiscardable: false }]]);
  assert.equal(h.local.prefs.dedicated, undefined);
  h.reboot();
  await h.popup({ type: 'stop' });
  assert.deepEqual(h.tabs.map(t => t.tab.autoDiscardable), [false, true, true]);
  assert.deepEqual(h.updates.at(-1), [2, { autoDiscardable: true }]);
  assert.equal((await h.popup(start)).stage, 'ready');
  assert.equal(h.moves.length, 2);
});

test('a managed, pinned or grouped tab is not moved or falsely reported as protected', async () => {
  const h = harness();
  h.tabs[0].managed = true;
  h.tabs[0].tab.pinned = true;
  h.tabs[1].tab.groupId = 0;
  const s = await h.popup({ ...start, dedicated: true });
  assert.equal(s.stage, 'ready');
  assert.equal(s.protectedTabs, 1);
  assert.equal(s.separateWindows, false);
  assert.deepEqual(h.moves, []);
  await h.popup({ type: 'stop' });
  assert.ok(h.tabs.every(t => t.tab.autoDiscardable));
});

test('idle sleeping pages are not ready and can thaw only on the same two documents', async () => {
  const h = harness();
  await h.popup(start);
  h.tabs[1].tab.frozen = true;
  await h.events.updated(2, { frozen: true });
  assert.equal((await h.popup({ type: 'status' })).sleeping, true);
  h.reboot();
  h.tabs[1].tab.frozen = false;
  await h.events.updated(2, { frozen: false });
  assert.equal(h.session.relay.sleeping, false);
  h.add('Gemini，after idle');
  await until(() => h.answers.length === 1 && h.session.relay.stage === 'ready');
  assert.deepEqual(h.questions, ['after idle']);
  h.tabs[0].tab.frozen = true;
  await h.events.updated(1, { frozen: true });
  h.tabs[0].documentId = 'reloaded';
  h.tabs[0].tab.frozen = false;
  await h.events.updated(1, { frozen: false });
  assert.equal(h.session.relay.stage, 'error');
  assert.equal(h.session.relay.id, undefined);
  assert.ok(h.tabs.every(t => t.tab.autoDiscardable));
});

test('discard, replacement, closed tab and missed notifications cannot leave a stale ON session', async () => {
  for (const cause of ['discarded', 'replaced', 'closed', 'missed', 'missing']) {
    const h = harness();
    await h.popup({ ...start, allMessages: true });
    await h.events.updated(3, { discarded: true });
    assert.equal(h.session.relay.stage, 'ready');
    h.reboot();
    if (cause === 'discarded') await h.events.updated(1, { discarded: true });
    if (cause === 'replaced') await h.events.replaced(3, 1);
    if (cause === 'closed') await h.events.removed(2);
    if (cause === 'missed') h.tabs[0].tab.discarded = true;
    if (cause === 'missing') h.tabs.pop();
    const status = await h.popup({ type: 'status' });
    assert.equal(status.stage, 'error');
    assert.equal(status.code, ({ missed: 'discarded', missing: 'closed' })[cause] ?? cause);
    assert.equal(h.session.relay.allMessages, undefined);
    assert.ok(h.tabs.every(t => t.tab.autoDiscardable));
    h.add('old question');
    await delay(15);
    assert.equal(h.questions.length, 0);
  }
});

test('sleep during generation releases both tabs and never replays the pending question', async () => {
  const h = harness();
  h.controls.pause = true;
  await h.popup(start);
  h.add('Gemini，once');
  await until(() => h.questions.length === 1);
  h.tabs[0].tab.frozen = true;
  await h.events.updated(1, { frozen: true });
  assert.equal(h.session.relay.code, 'sleep');
  assert.ok(h.tabs.every(t => t.tab.autoDiscardable));
  h.complete();
  h.tabs[0].tab.frozen = false;
  await h.events.updated(1, { frozen: false });
  await delay(30);
  assert.equal(h.answers.length, 0);
  assert.deepEqual(h.questions, ['once']);
});

test('wrong chat, missing consent, existing conversation and drafts cannot arm', async () => {
  const a = harness();
  assert.equal((await a.popup({ ...start, consent: false })).stage, 'off');
  a.t.d.querySelector('h2').textContent = 'someone else';
  assert.equal((await a.popup(start)).code, 'teams');
  const b = harness();
  b.composer.textContent = 'draft';
  assert.equal((await b.popup(start)).code, 'teams');
  const c = harness();
  c.complete();
  assert.equal((await c.popup(start)).code, 'gemini');
  const d = harness();
  d.t.d.querySelector('h2').parentElement.id = 'chat-header-someone-else';
  assert.equal((await d.popup(start)).code, 'teams');
  const e = harness();
  e.g.d.querySelector('input-area-v2').insertAdjacentHTML('afterbegin', '<button aria-label="移除附件"></button>');
  e.g.layout();
  assert.equal((await e.popup(start)).code, 'gemini');
});

function photo(h, prompt, count = 1) {
  const row = h.add(prompt);
  for (let i = 0; i < count; i++) {
    const img = h.t.d.createElement('img');
    Object.assign(img, { complete: true, naturalWidth: 384, naturalHeight: 164,
      src: 'blob:https://teams.cloud.microsoft/private-fixture-' + i });
    row.querySelector('p').append(img);
  }
  h.t.layout();
  return row;
}
test('rendered pictures become PNG files, without URLs, filenames or persisted image data', async () => {
  const h = harness('https://teams.cloud.microsoft');
  await h.popup({ ...start, site: 'school', follow: true });
  photo(h, 'Gemini，请读图', 2);
  await until(() => h.answers.length === 1 && h.session.relay.stage === 'ready');
  assert.deepEqual(h.controls.uploads.map(f => f.name), ['image-1.png', 'image-2.png']);
  assert.equal(h.controls.uploads[0].type, 'image/png');
  assert.equal(h.controls.uploads[0].size, 16);
  assert.deepEqual(h.questions, ['请读图']);
  assert.doesNotMatch(JSON.stringify([h.local, h.session]), /private-fixture|iVBOR|请读图/);
  photo(h, 'a private note');
  await delay(50);
  assert.equal(h.controls.uploads.length, 2);
  photo(h, 'Gemini');
  await until(() => h.answers.length === 2);
  assert.match(h.questions[1], /图片/);
});
test('no partial sends after unreadable, rejected, excessive or missing images', async () => {
  for (const kind of ['invalid', 'tooMany', 'ignoreUpload', 'lostUpload']) {
    const h = harness();
    await h.popup(start);
    h.controls[kind] = true;
    const row = photo(h, 'Gemini，image', kind === 'tooMany' ? 4 : 1);
    if (kind === 'invalid') row.querySelector('img').invalid = true;
    await until(() => h.session.relay.stage === 'error');
    assert.equal(h.session.relay.code, ['invalid', 'tooMany'].includes(kind) ? 'image' : 'upload');
    assert.equal(h.questions.length, kind === 'lostUpload' ? 1 : 0);
    assert.equal(h.answers.length, 0);
  }
});

test('school photo refresh accepts only identical re-encoded pixels on the same message', async () => {
  for (const change of ['url', 'remount', 'altered', 'unreadable', 'newer']) {
    const h = harness('https://teams.cloud.microsoft');
    h.controls.pause = true;
    await h.popup({ ...start, site: 'school', photosOnly: true });
    const row = photo(h, '');
    await until(() => h.questions.length === 1);
    const original = row.querySelector('img');
    const image = change === 'remount' ? h.t.d.createElement('img') : original;
    if (image !== original) {
      Object.assign(image, { complete: true, naturalWidth: 384, naturalHeight: 164 });
      original.replaceWith(image);
      h.t.layout();
    }
    image.src = 'blob:https://teams.cloud.microsoft/new-preview';
    if (change === 'altered') image.fixturePng = 'iVBORw0KGgoAAAAA';
    if (change === 'unreadable') image.invalid = true;
    if (change === 'newer') photo(h, '');
    h.complete();
    await until(() => ['ready', 'error'].includes(h.session.relay.stage));
    assert.equal(h.answers.length, ['url', 'remount'].includes(change) ? 1 : 0, change);
    assert.equal(h.questions.length, 1);
    assert.doesNotMatch(JSON.stringify([h.session, h.local]), /new-preview|iVBOR/);
  }
});

test('a paste can resize Teams temporarily, but scrolling away still prevents send', async () => {
  for (const recover of [true, false]) {
    const h = harness();
    h.controls.onPaste = list => {
      list.scrollHeight += 220;
      if (recover) setTimeout(() => { list.scrollTop = 220; }, 14);
    };
    await h.popup(start);
    h.add('Gemini，write a long message');
    await until(() => h.session.relay.stage === 'error' || h.answers.length && h.session.relay.stage === 'ready');
    assert.equal(h.answers.length, recover ? 1 : 0);
    if (!recover) assert.equal(h.session.relay.code, 'changed');
  }
});

test('standalone images only work after an explicit session opt-in and the receipt omits content', async () => {
  const h = harness('https://teams.cloud.microsoft');
  const config = { ...start, site: 'school', mode: 'neon-first' };
  modeMenu(h);
  await h.popup(config);
  photo(h, '');
  await delay(40);
  assert.equal(h.questions.length, 0);
  await h.popup({ ...config, photosOnly: true });
  photo(h, '');
  await until(() => h.answers.length === 1 && h.session.relay.stage === 'ready');
  const receipt = await h.popup({ type: 'status' });
  assert.equal(receipt.lastImages, 1);
  assert.equal(receipt.lastParts, 1);
  assert.equal(receipt.lastMode, 'deep');
  assert.equal(h.local.prefs.photosOnly, undefined);
  assert.doesNotMatch(JSON.stringify(receipt), /识别|iVBOR|answer/);
  await h.popup({ type: 'stop' });
  assert.equal(h.session.relay.photosOnly, undefined);
});

const direct = { ...start, site: 'school', allMessages: true, mode: 'neon-first' };
test('wait for the final school image before upload, including a replaced message id', async () => {
  for (const change of ['preview', 'id', 'failure']) {
    const h = harness('https://teams.cloud.microsoft');
    modeMenu(h);
    await h.popup(direct);
    const r = photo(h, 'which colours?');
    const status = h.t.d.createElement('span');
    status.id = 'read-status-icon-' + r.getAttribute('data-mid');
    status.setAttribute('aria-label', 'Sending');
    r.append(status);
    h.t.layout();
    await delay(55);
    assert.equal(h.controls.uploads.length, 0);
    if (change === 'id') {
      r.remove();
      photo(h, 'which colours?');
    } else {
      r.querySelector('img').src = 'blob:https://teams.cloud.microsoft/server-preview';
      r.querySelector('img').fixturePng = 'iVBORw0KGgoAAAANSUhEUgAB';
      status.setAttribute('aria-label', change === 'failure' ? 'Failed' : 'Sent');
    }
    await until(() => h.session.relay.stage === 'error' || h.answers.length && h.session.relay.stage === 'ready');
    if (change === 'failure') {
      assert.equal(h.questions.length, 0);
      assert.equal(h.controls.uploads.length, 0);
    } else {
      assert.deepEqual(h.questions, ['which colours?']);
      assert.equal(h.controls.uploads.length, 1);
      assert.equal(h.controls.uploads[0].size, change === 'preview' ? 18 : 16);
      assert.equal(h.answers.length, 1);
    }
  }
});

test('all new self messages work immediately and after idle periods, with no opt-in leak or echo loop', async () => {
  const h = harness('https://teams.cloud.microsoft');
  modeMenu(h);
  h.add('private history');
  photo(h, '');
  assert.equal((await h.popup(direct)).stage, 'ready');
  assert.equal((await h.popup({ type: 'status' })).allMessages, true);
  assert.equal(h.local.prefs.allMessages, undefined);
  h.add('算一下七乘八');
  await until(() => h.answers.length === 1 && h.session.relay.stage === 'ready');
  h.advance(3600000);
  h.reboot();
  photo(h, '这里面的色块是什么颜色？');
  await until(() => h.answers.length === 2 && h.session.relay.stage === 'ready');
  photo(h, '');
  await until(() => h.answers.length === 3 && h.session.relay.stage === 'ready');
  h.add('【Gemini 网页】old answer');
  h.add('【Gemini】 Neon\nassistant reply');
  await delay(65);
  assert.deepEqual(h.questions.slice(0, 2), ['算一下七乘八', '这里面的色块是什么颜色？']);
  assert.equal(h.questions.length, 3);
  assert.match(h.questions[2], /图片/);
  assert.equal(h.controls.uploads.length, 2);
  assert.ok(h.answers.every(v => v.startsWith('【Gemini】 Neon')));
  assert.doesNotMatch(JSON.stringify([h.session, h.local]), /private history|色块|算一下|iVBOR/);
  h.add('停止转发');
  await until(() => h.session.relay.stage === 'off');
  h.add('new private note');
  await delay(40);
  assert.equal(h.questions.length, 3);
  assert.equal(h.session.relay.allMessages, undefined);
});

test('a burst of direct questions is processed in order, including arrivals during generation and paste', async () => {
  const h = harness('https://teams.cloud.microsoft');
  modeMenu(h);
  h.controls.pause = true;
  await h.popup(direct);
  h.add('first');
  h.add('second');
  await until(() => h.questions.length === 1);
  photo(h, 'third');
  await delay(35);
  h.controls.onPaste = () => {
    h.controls.onPaste = null;
    h.add('fourth');
  };
  h.controls.pause = false;
  h.complete();
  await until(() => h.answers.length === 4 && h.session.relay.stage === 'ready');
  await delay(45);
  assert.deepEqual(h.questions, ['first', 'second', 'third', 'fourth']);
  assert.equal(h.controls.uploads.length, 1);
  assert.equal(h.answers.length, 4);
});

test('direct forwarding still stops for a chat change, source edit, a draft, or a stop command in flight', async () => {
  for (const event of ['switch', 'edit', 'draft', 'stop']) {
    const h = harness('https://teams.cloud.microsoft');
    modeMenu(h);
    h.controls.pause = true;
    await h.popup(direct);
    const row = h.add('first');
    await until(() => h.questions.length === 1);
    if (event === 'switch') h.t.d.querySelector('h2').textContent = 'Not self';
    if (event === 'edit') row.querySelector('p').textContent = 'modified';
    if (event === 'draft') h.composer.textContent = 'unfinished';
    if (event === 'stop') {
      h.add('停止转发');
      await until(() => h.session.relay.stage === 'off');
    }
    h.complete();
    await until(() => ['error', 'off'].includes(h.session.relay.stage));
    assert.deepEqual(h.questions, ['first']);
    assert.equal(h.answers.length, 0);
  }
});

test('a different chat, new message or user stopping during generation prevents posting', async () => {
  for (const change of [
    h => { h.t.d.querySelector('h2').textContent = 'Other person'; },
    h => h.add('new question'),
    h => h.popup({ type: 'stop' }),
    h => { h.composer.textContent = 'private draft'; },
  ]) {
    const h = harness();
    h.controls.pause = true;
    await h.popup(start);
    h.add('Gemini，question');
    await until(() => h.questions.length > 0);
    await change(h);
    h.complete();
    await until(() => ['error', 'off'].includes(h.session.relay.stage));
    assert.deepEqual(h.answers, []);
  }
});

test('upgrade options never get clicked and queries are not silently sent in a different mode', async () => {
  const h = harness();
  const btn = h.g.d.querySelector('[data-test-id]');
  let clicks = 0;
  btn.onclick = () => {
    const offer = h.g.d.createElement('div');
    offer.setAttribute('role', 'menuitemradio');
    offer.setAttribute('data-test-id', 'bard-mode-option-upsell_MODE_CATEGORY_PRO');
    offer.textContent = '更深入的分析';
    offer.onclick = () => { clicks++; };
    h.g.d.body.append(offer);
    h.g.layout();
  };
  await h.popup(start);
  h.add('Gemini 深入，question');
  await until(() => h.session.relay.stage === 'error');
  assert.equal(h.session.relay.code, 'upgrade');
  assert.equal(clicks, 0);
  assert.deepEqual(h.questions, []);
});

test('missing delivery echo stops after one click, without retry', async () => {
  const h = harness();
  h.controls.echo = false;
  await h.popup(start);
  h.add('Gemini，question');
  await until(() => h.session.relay.stage === 'error');
  assert.equal(h.session.relay.code, 'uncertain');
  assert.equal(h.answers.length, 1);
});

test('rich text survives a long round trip and strips controls, attributes and executable markup', async () => {
  const h = harness();
  h.controls.richAnswer = '<div class="markdown"><h2>Overview</h2><p><b>Bold</b> <i>斜体</i>' +
    '长文'.repeat(3500) + '</p><ul><li>one</li></ul><ol><li>two</li></ol>' +
    '<response-element>Language<button>Copy code</button><pre><code>x &lt; 3 &amp;&amp; y</code></pre></response-element>' +
    '<table><tr><td>day</td><td>week</td></tr></table><p>last <a href="https://invalid.example/">site</a>' +
    '<img src="https://test.invalid/img"><script>bad()</script><i onclick="bad()">safe</i>' +
    '<sources-carousel-inline>private.png</sources-carousel-inline></p></div>';
  await h.popup(start);
  h.add('Gemini，' + '长问题'.repeat(3000));
  await until(() => h.session.relay.stage === 'error' || (h.answers.length && h.session.relay.stage === 'ready'));
  assert.equal(h.session.relay.stage, 'ready');
  assert.equal(h.questions[0].length, 9000);
  assert.equal(h.answers.length, 1);
  assert.equal(h.answers[0].match(/长文/g).length, 3500);
  const [html] = h.controls.rich;
  for (const tag of ['h2', 'b', 'i', 'ol', 'ul', 'pre', 'code', 'table']) assert.ok(html.includes('<' + tag + '>'));
  assert.match(html, /x &lt; 3 &amp;&amp; y/);
  assert.doesNotMatch(html, /button|Copy code|Language|private.png|script|https:|bad\(|href|onclick|<img/);
  assert.doesNotMatch(JSON.stringify([h.session, h.local]), /Overview|长文|长问题/);
});
test('long answers are segmented between complete blocks with verified echoes and no replay', async () => {
  const h = harness();
  h.controls.richAnswer = '<div class="markdown">' + ['first', 'second', 'last'].map(x =>
    '<p>' + x + '好'.repeat(11000) + '</p>').join('') + '</div>';
  await h.popup(start);
  h.add('Gemini，three chapters');
  await until(() => h.session.relay.stage === 'error' || (h.answers.length && h.session.relay.stage === 'ready'));
  assert.equal(h.answers.length, 3);
  for (const [i, word] of ['first', 'second', 'last'].entries()) {
    assert.ok(h.answers[i].includes('(' + (i + 1) + '/3)'));
    assert.ok(h.answers[i].includes(word));
    assert.equal(h.answers[i].match(/好/g).length, 11000);
  }
  assert.equal(h.questions.length, 1);
});
test('if one block is oversized or a draft is truncated, never send a partial answer', async () => {
  for (const truncate of [false, true]) {
    const h = harness();
    h.controls.truncate = truncate;
    h.controls.richAnswer = '<p>intro</p><pre>' + 'a'.repeat(truncate ? 5000 : 50000) + '</pre>';
    await h.popup(start);
    h.add('Gemini，one huge block');
    await until(() => h.session.relay.stage === 'error');
    assert.equal(h.session.relay.code, truncate ? 'input' : 'size');
    assert.equal(h.answers.length, 0);
  }
});

function modeMenu(h, status = 'ready') {
  const button = h.g.d.querySelector('[data-test-id]');
  button.setAttribute('aria-label', '打开模式选择器，当前模式为“自动”');
  const clicks = [];
  const close = () => {
    for (const option of h.g.d.querySelectorAll('[role="menuitemradio"]')) option.remove();
    button.setAttribute('aria-expanded', 'false');
    h.g.layout();
  };
  button.onclick = () => {
    if (button.getAttribute('aria-expanded') === 'true') return close();
    button.setAttribute('aria-expanded', 'true');
    for (const label of ['自动', status === 'unknown' ? 'Unknown' : 'Neon']) {
      const el = h.g.d.createElement('gem-menu-item');
      el.setAttribute('role', 'menuitemradio');
      el.setAttribute('data-test-id', 'bard-mode-option-' + (label === 'Neon' && status === 'upsell' ? 'upsell' : 'ok'));
      el.setAttribute('aria-checked', String(label === '自动'));
      el.setAttribute('aria-disabled', String(label === 'Neon' && status === 'disabled'));
      const span = h.g.d.createElement('span');
      span.textContent = label;
      span.onclick = () => {
        clicks.push(label);
        button.setAttribute('aria-label', '打开模式选择器，当前模式为“' + label + ' 高”');
        close();
      };
      el.append(span);
      h.g.d.body.append(el);
    }
    h.g.layout();
  };
  return clicks;
}
test('school routes are isolated, accept both Teams hosts and never use an unselected document', async () => {
  for (const origin of ['https://teams.cloud.microsoft', 'https://teams.microsoft.com']) {
    const h = harness(origin);
    assert.equal((await h.popup(start)).code, 'teams');
    const school = { ...start, site: 'school', mode: 'neon-first' };
    const [g] = await h.popup({ type: 'candidates' });
    assert.ok(g.doc);
    assert.equal((await h.popup({ ...school, geminiDoc: 'stale' })).code, 'gemini');
    const clicks = modeMenu(h);
    assert.equal((await h.popup({ ...school, geminiDoc: g.doc })).stage, 'ready');
    h.add('Gemini 日常，first');
    await until(() => h.answers.length === 1 && h.session.relay.stage === 'ready');
    h.add('Gemini，second');
    await until(() => h.answers.length === 2 && h.session.relay.stage === 'ready');
    assert.deepEqual(clicks, ['Neon']);
    assert.equal(h.session.relay.lastMode, 'deep');
    assert.match(h.answers[0], /Neon/);
  }
});
test('Neon first falls back only on an explicitly locked option, and checks again next turn', async () => {
  for (const status of ['disabled', 'upsell', 'unknown']) {
    const h = harness();
    const clicks = modeMenu(h, status);
    await h.popup({ ...start, mode: 'neon-first' });
    h.add('Gemini，question');
    await until(() => h.session.relay.stage === 'error' || h.answers.length && h.session.relay.stage === 'ready');
    assert.deepEqual(clicks, []);
    if (status === 'unknown') {
      assert.equal(h.session.relay.code, 'mode');
      assert.equal(h.questions.length, 0);
    } else {
      assert.match(h.answers[0], /Neon 不可用，已选自动/);
      const recovered = modeMenu(h);
      h.add('Gemini，try again');
      await until(() => h.answers.length === 2);
      assert.deepEqual(recovered, ['Neon']);
      assert.equal(h.questions.length, 2);
    }
  }
});
