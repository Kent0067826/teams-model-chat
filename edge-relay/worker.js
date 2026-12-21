// No permanent process is required. Persist only routing state for this
// browser session. Each event finishes quickly, including long model calls.
const hosts = { school: ['https://teams.cloud.microsoft', 'https://teams.microsoft.com'],
  personal: ['https://teams.live.com'], gemini: ['https://gemini.google.com'] };
const configModes = ['neon-first', 'page', 'auto', 'fast', 'deep', 'code'];
const get = async () => (await chrome.storage.session.get('relay')).relay || { stage: 'off' };
async function put(state) {
  await chrome.storage.session.set({ relay: state });
  const badge = state.sleeping ? 'Zz' :
    { ready: 'ON', waiting: '...', posting: '...', error: '!' }[state.stage] || '';
  await chrome.action.setBadgeText({ text: badge });
  await chrome.action.setBadgeBackgroundColor({ color: state.stage === 'error' ? '#A43728' : '#116355' });
}
// These messages only request a short acknowledgement. A frozen renderer
// must not hold the worker queue (including the Stop button) indefinitely.
async function bounded(promise, ms = 6000) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('unresponsive')), ms);
    })]);
  } finally { clearTimeout(timer); }
}
const tell = (peer, data) => bounded(chrome.tabs.sendMessage(peer.tab, data,
  { documentId: peer.doc }), data.type === 'stop' ? 1200 : 6000);
const peers = s => [s.teams, s.gemini];
const bound = (s, tab) => s.id && peers(s).some(p => p.tab === tab);
async function tabInfo(p) {
  let tab;
  try { tab = await chrome.tabs.get(p.tab); } catch { throw Error('closed'); }
  if (tab.discarded) throw Error('discarded');
  return tab;
}
async function protect(p) {
  const tab = await tabInfo(p);
  if (tab.frozen) throw Error('sleep');
  if (tab.autoDiscardable === true) {
    try {
      await chrome.tabs.update(p.tab, { autoDiscardable: false });
      p.restoreDiscard = true;
    } catch { /* Edge may not allow this on managed devices. Report actual state below. */ }
  }
}
async function release(p) {
  if (p.restoreDiscard) await chrome.tabs.update(p.tab, { autoDiscardable: true });
}
// Only on explicit request. Keep the original document, account and tab ID.
// Do not pull pinned/grouped tabs out of a user's layout or refocus a window.
async function separate(p) {
  const tab = await tabInfo(p);
  if (tab.pinned || tab.groupId >= 0 || !chrome.windows?.create) return;
  const existing = await chrome.tabs.query({ windowId: tab.windowId });
  if (existing.length > 1) await chrome.windows.create({ tabId: p.tab, focused: false });
}
function flags(tabs) {
  return {
    protectedTabs: tabs.filter(tab => tab.autoDiscardable === false).length,
    separateWindows: tabs[0].windowId !== tabs[1].windowId && tabs.every(tab => tab.active),
    sleeping: tabs.some(tab => tab.frozen === true),
  };
}
const summary = s => ({ stage: s.stage, code: s.code, allMessages: s.allMessages, lastMode: s.lastMode,
  lastImages: s.lastImages, lastParts: s.lastParts, protectedTabs: s.protectedTabs,
  separateWindows: s.separateWindows, sleeping: s.sleeping });
const failure = error => ['teams', 'gemini', 'closed', 'discarded', 'unresponsive', 'sleep',
  'format', 'rate', 'size', 'image', 'bind', 'changed', 'timeout'].includes(error?.message)
  ? error.message : 'session';
async function stop(s, code = '') {
  await put({ stage: code ? 'error' : 'off', code });
  if (s.id) await Promise.allSettled(peers(s).flatMap(p => [release(p), tell(p, { type: 'stop', id: s.id })]));
}
async function check(s) {
  if (!s.id) return summary(s);
  try {
    const state = flags(await Promise.all(peers(s).map(tabInfo)));
    if (s.since && Date.now() - s.since > 480000) throw Error('timeout');
    if (state.sleeping) {
      // Never retry a partially completed exchange. Idle frozen documents
      // may resume, but only the original document IDs can pass health.
      if (s.stage !== 'ready') throw Error('sleep');
    } else {
      const status = await Promise.all(peers(s).map(p => tell(p, { type: 'health', id: s.id })));
      if (status.some(r => !r?.ok)) throw Error('changed');
    }
    if (Object.keys(state).some(k => s[k] !== state[k])) await put({ ...s, ...state });
    return summary({ ...s, ...state });
  } catch (error) {
    const code = failure(error);
    await stop(s, code);
    return { stage: 'error', code };
  }
}
async function candidates(site) {
  const tabs = (await Promise.all(hosts[site].map(origin => chrome.tabs.query({ url: origin + '/*' })))).flat();
  const eligible = tabs.filter(tab => !tab.discarded && !tab.frozen && !tab.incognito);
  const found = await Promise.all(eligible.map(async tab => {
    try {
      const info = await bounded(chrome.tabs.sendMessage(tab.id, { type: 'probe' }, { frameId: 0 }));
      if (info?.ok && info.doc) return { tab: tab.id, doc: info.doc, label: info.label };
    } catch { /* tab reloading or has no content script yet */ }
  }));
  return found.filter(Boolean);
}
async function peer(site, selection) {
  const found = await candidates(site);
  const matches = selection ? found.filter(p => p.doc === selection) : found;
  if (matches.length !== 1) throw Error(site === 'gemini' ? 'gemini' : 'teams');
  return { tab: matches[0].tab, doc: matches[0].doc };
}
async function start(s, req) {
  await stop(s);
  if (!configModes.includes(req.mode) || req.consent !== true) return { stage: 'off' };
  let next;
  try {
    const site = req.site === 'personal' ? 'personal' : 'school';
    const teams = await peer(site);
    const gemini = await peer('gemini', req.geminiDoc);
    const allMessages = req.allMessages === true;
    const prefs = { site, mode: req.mode, follow: !allMessages && req.follow === true };
    // Broad forwarding scopes last for this binding only. Never silently
    // transfer them to another account or enable them on browser restart.
    next = { id: crypto.randomUUID(), teams, gemini, ...prefs, allMessages,
      photosOnly: allMessages || req.photosOnly === true,
      stage: 'ready', used: [] };
    for (const p of peers(next)) {
      if (req.dedicated === true) {
        try { await separate(p); } catch { /* check the actual layout below */ }
      }
      await protect(p);
    }
    for (const p of [gemini, teams]) {
      const ack = await tell(p, { type: 'arm', id: next.id, follow: next.follow,
        photosOnly: next.photosOnly, allMessages });
      if (!ack?.ok || (p === teams && allMessages && ack.allMessages !== true)) throw Error('bind');
    }
    Object.assign(next, flags(await Promise.all(peers(next).map(tabInfo))));
    if (next.sleeping) throw Error('sleep');
    await chrome.storage.local.set({ prefs });
    await put(next);
    return summary(next);
  } catch (error) {
    const code = failure(error) === 'session' ? 'bind' : failure(error);
    await stop(next || {}, code);
    return { stage: 'error', code };
  }
}
function from(peer, sender) {
  return sender.tab?.id === peer.tab && sender.documentId === peer.doc && sender.frameId === 0;
}
async function handle(msg, sender) {
  if (sender.id !== chrome.runtime.id) return { ok: false };
  const s = await get();
  const popup = sender.url === chrome.runtime.getURL('popup.html');
  if (popup && msg.type === 'candidates') return candidates('gemini');
  if (popup && msg.type === 'start') return start(s, msg);
  if (popup && msg.type === 'stop') { await stop(s); return { stage: 'off' }; }
  if (popup && msg.type === 'status') return check(s);
  if (!s.id || msg.id !== s.id || (!from(s.teams, sender) && !from(s.gemini, sender))) return { ok: false };
  if (msg.type === 'stopFromChat' && from(s.teams, sender) && s.allMessages) {
    await stop(s);
    return { ok: true };
  }
  if (msg.type === 'fail') { await stop(s, msg.code || 'session'); return { ok: false }; }
  try {
    if (msg.type === 'ask' && from(s.teams, sender) && s.stage === 'ready') {
      const state = flags(await Promise.all(peers(s).map(tabInfo)));
      if (state.sleeping) throw Error('sleep');
      Object.assign(s, state);
      if (!/^\d{13}$/.test(msg.mid) || (s.last && Number(msg.mid) <= Number(s.last)) ||
          !msg.prompt || [...msg.prompt].length > 20000 || (msg.mode && !configModes.includes(msg.mode))) throw Error('format');
      const files = msg.files || [];
      if (!Array.isArray(files) || files.length > 3 ||
          files.some(f => typeof f !== 'string' || !f.startsWith('iVBORw0KGgo')) ||
          files.reduce((n, f) => n + f.length, 0) > 16 * 1024 * 1024) throw Error('image');
      const now = Date.now();
      const used = s.used.filter(t => now - t < 60000);
      if (used.length >= 6) throw Error('rate');
      await put({ ...s, stage: 'waiting', last: msg.mid, since: now, lastImages: files.length, used: [...used, now] });
      const result = await tell(s.gemini, {
        type: 'ask', id: s.id, mid: msg.mid, prompt: msg.prompt, files,
        mode: s.mode === 'neon-first' ? s.mode : msg.mode || s.mode,
      });
      if (!result?.ok) throw Error();
      return { ok: true };
    }
    if (msg.type === 'guard' && from(s.gemini, sender) && s.stage === 'waiting' && msg.mid === s.last) {
      return await tell(s.teams, { type: 'guard', id: s.id, mid: s.last });
    }
    if (msg.type === 'answer' && from(s.gemini, sender) && s.stage === 'waiting' && msg.mid === s.last) {
      if (!Array.isArray(msg.parts) || !msg.parts.length || msg.parts.length > 8 ||
          msg.parts.some(p => typeof p?.plain !== 'string' || p.plain.length > 98304 ||
            typeof p.html !== 'string' || p.html.length > 49152)) throw Error('size');
      const mode = ['deep', 'auto', 'fast', 'code'].includes(msg.mode) ? msg.mode : '';
      await put({ ...s, stage: 'posting', lastMode: mode, lastParts: msg.parts.length });
      const result = await tell(s.teams, { type: 'answer', id: s.id, mid: s.last, parts: msg.parts,
        mode, fallback: s.mode === 'neon-first' && mode !== 'deep' });
      if (!result?.ok) throw Error();
      return { ok: true };
    }
    if (msg.type === 'echo' && from(s.teams, sender) && s.stage === 'posting' && msg.mid === s.last) {
      await put({ ...s, stage: 'ready', since: 0 });
      return { ok: true };
    }
  } catch (error) {
    await stop(s, failure(error));
  }
  return { ok: false };
}

// Serialize state transitions, not generation. Tab handlers acknowledge before
// doing asynchronous work so the worker can sleep between events.
let events = Promise.resolve();
const queue = task => {
  const result = events.then(task);
  events = result.catch(() => {});
  return result;
};
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (msg.type === 'identify') {
    if (sender.id === chrome.runtime.id && sender.tab && sender.frameId === 0 &&
        Object.values(hosts).flat().includes(sender.origin)) respond({ doc: sender.documentId });
    return false;
  }
  queue(() => handle(msg, sender)).then(respond, () => respond({ ok: false, stage: 'error', code: 'session' }));
  return true;
});
const disconnect = (tab, code) => queue(async () => {
  const s = await get();
  if (bound(s, tab)) await stop(s, code);
});
chrome.tabs.onRemoved.addListener(id => disconnect(id, 'closed'));
chrome.tabs.onReplaced?.addListener((added, removed) => disconnect(removed, 'replaced'));
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.discarded) return disconnect(id, 'discarded');
  if ('frozen' in change || 'autoDiscardable' in change) return queue(async () => {
    const s = await get();
    if (bound(s, id)) await check(s);
  });
});
chrome.runtime.onInstalled?.addListener(event => {
  if (['install', 'update'].includes(event.reason)) chrome.runtime.openOptionsPage();
});
