// Content scripts run in the extension's isolated world. Never read cookies,
// local storage, authorization headers, OS clipboard or background requests.
const Relay = (() => {
  const visible = el => !!el?.isConnected && !!el.getClientRects().length &&
    !el.closest('[hidden],[inert],[aria-hidden="true"]') && getComputedStyle(el).visibility === 'visible';
  const all = (sel, scope = document) => [...scope.querySelectorAll(sel)].filter(visible);
  const one = (sel, scope) => {
    const found = all(sel, scope);
    return found.length === 1 ? found[0] : null;
  };
  const clean = text => (text || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ')
    .replace(/[\u200B\u2060\uFEFF]/g, '').trim();
  const text = el => clean(el?.innerText);
  const empty = el => visible(el) && !text(el) && !el.querySelector('img,svg,video,a,[contenteditable="false"]');
  const blocked = () => all('[role="dialog"][aria-modal="true"],dialog[open]').length > 0;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function demand(test, code = 'changed') { if (!test) throw Error(code); }
  function press(el) {
    demand(visible(el) && !blocked() && !el.disabled && el.getAttribute('aria-disabled') !== 'true', 'button');
    const r = el.getBoundingClientRect();
    demand(el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)), 'button');
    el.click();
  }
  async function write(editor, value, valid, paste, html = '') {
    demand(valid() && !blocked() && empty(editor), 'draft');
    editor.focus();
    demand(document.activeElement === editor && valid() && !blocked() && empty(editor), 'draft');
    if (paste) {
      const data = new DataTransfer();
      data.setData('text/plain', value);
      if (html) data.setData('text/html', html);
      editor.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    } else {
      document.execCommand('insertText', false, value);
    }
    await wait(420);
    demand(valid(), 'changed');
    demand(paste ? RelayFormat.matches(editor, value) :
      text(editor).replace(/\s+/g, ' ') === value.replace(/\s+/g, ' '), 'input');
  }
  function parse(value, open, allMessages = false) {
    const message = clean(value);
    if (!message || /^【Gemini(?: 网页)?】/i.test(message)) return null;
    if (message === '结束问答' || (allMessages && message === '停止转发')) return { stop: true };
    // In the full self-chat mode even questions about Gemini or other
    // assistants, slash-prefixed code and headings belong to the question.
    if (allMessages) return { prompt: message, mode: '' };
    const match = /^gemini(?:\s*(自动|日常|深入|代码|neon))?[\s，,:：]+([\s\S]+)$/i.exec(message);
    if (!match && (!open || /^(?:claude|gemini|\/|【)/i.test(message))) return null;
    const prompt = (match ? match[2] : message).trim();
    if (!prompt) return null;
    const modes = { 自动: 'auto', 日常: 'fast', 深入: 'deep', 代码: 'code' };
    return { prompt, mode: /^neon$/i.test(match?.[1]) ? 'deep' : modes[match?.[1]] || '' };
  }
  function identifyMode(label) {
    const title = clean(label).split('\n')[0];
    if (/^(自动|Auto|Automatic)$/i.test(title)) return 'auto';
    if (/^(日常帮助|氦|Helium|Fast|Everyday help)$/i.test(title)) return 'fast';
    if (/^(更深入的分析|Neon|Deeper analysis)$/i.test(title)) return 'deep';
    if (/^(代码和复杂工作|Carbon|Code and complex work|Coding and complex work)$/i.test(title)) return 'code';
    return '';
  }
  function fail(id, error) {
    // No text, user names, URLs or browser errors in diagnostics.
    const code = /^(draft|button|changed|timeout|upgrade|mode|busy|input|size|uncertain|session|rate|format|model|image|upload)$/.test(error?.message)
      ? error.message : 'changed';
    chrome.runtime.sendMessage({ type: 'fail', id, code }).catch(() => {});
  }
  return { one, all, clean, text, empty, blocked, wait, demand, press, write, parse, identifyMode, fail };
})();
