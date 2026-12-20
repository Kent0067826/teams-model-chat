// No permanent process is required. Persist only routing state for this
// browser session. Each event finishes quickly, including long model calls.
const hosts = { school: ['https://teams.cloud.microsoft', 'https://teams.microsoft.com'],
  personal: ['https://teams.live.com'], gemini: ['https://gemini.google.com'] };
const configModes = ['neon-first', 'page', 'auto', 'fast', 'deep', 'code'];
const get = async () => (await chrome.storage.session.get('relay')).relay || { stage: 'off' };
async function put(state) {
  await chrome.storage.session.set({ relay: state });
  const badge = { ready: 'ON', waiting: '...', posting: '...', error: '!' }[state.stage] || '';
  await chrome.action.setBadgeText({ text: badge });
  await chrome.action.setBadgeBackgroundColor({ color: state.stage === 'error' ? '#A43728' : '#116355' });
}
const tell = (peer, data) => chrome.tabs.sendMessage(peer.tab, data, { documentId: peer.doc });
async function stop(s, code = '') {
  await put({ stage: code ? 'error' : 'off', code });
  if (s.id) await Promise.allSettled([s.teams, s.gemini].map(p => tell(p, { type: 'stop', id: s.id })));
}
async function candidates(site) {
  const tabs = (await Promise.all(hosts[site].map(origin => chrome.tabs.query({ url: origin + '/*' })))).flat();
  const eligible = tabs.filter(tab => !tab.discarded && !tab.incognito);
  const found = await Promise.all(eligible.map(async tab => {
    try {
      const info = await chrome.tabs.sendMessage(tab.id, { type: 'probe' }, { frameId: 0 });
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
  try {
    const site = req.site === 'personal' ? 'personal' : 'school';
    const teams = await peer(site);
    const gemini = await peer('gemini', req.geminiDoc);
    const allMessages = req.allMessages === true;
    const prefs = { site, mode: req.mode, follow: !allMessages && req.follow === true };
    // Broad forwarding scopes last for this binding only. Never silently
    // transfer them to another account or enable them on browser restart.
    const next = { id: crypto.randomUUID(), teams, gemini, ...prefs, allMessages,
      photosOnly: allMessages || req.photosOnly === true,
      stage: 'ready', used: [] };
    await put(next);
    await chrome.storage.local.set({ prefs });
    for (const p of [gemini, teams]) {
      const ack = await tell(p, { type: 'arm', id: next.id, follow: next.follow,
        photosOnly: next.photosOnly, allMessages });
      if (!ack?.ok || (p === teams && allMessages && ack.allMessages !== true)) throw Error('bind');
    }
    return { stage: 'ready', allMessages };
  } catch (error) {
    const code = ['teams', 'gemini'].includes(error.message) ? error.message : 'bind';
    await stop(await get(), code);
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
  if (popup && msg.type === 'status') {
    if (s.id) {
      try {
        const status = await Promise.all([s.teams, s.gemini].map(p => tell(p, { type: 'health', id: s.id })));
        if (status.some(r => !r?.ok) || (s.since && Date.now() - s.since > 480000)) throw Error();
      } catch { await stop(s, 'session'); return { stage: 'error', code: 'session' }; }
    }
    return { stage: s.stage, code: s.code, allMessages: s.allMessages, lastMode: s.lastMode,
      lastImages: s.lastImages, lastParts: s.lastParts };
  }
  if (!s.id || msg.id !== s.id || (!from(s.teams, sender) && !from(s.gemini, sender))) return { ok: false };
  if (msg.type === 'stopFromChat' && from(s.teams, sender) && s.allMessages) {
    await stop(s);
    return { ok: true };
  }
  if (msg.type === 'fail') { await stop(s, msg.code || 'session'); return { ok: false }; }
  try {
    if (msg.type === 'ask' && from(s.teams, sender) && s.stage === 'ready') {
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
    await stop(s, ['format', 'rate', 'size', 'image'].includes(error.message) ? error.message : 'session');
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
const disconnect = tab => queue(async () => {
  const s = await get();
  if (s.id && [s.teams.tab, s.gemini.tab].includes(tab)) await stop(s, 'session');
});
chrome.tabs.onRemoved.addListener(disconnect);
chrome.tabs.onUpdated.addListener((id, change) => {
  if (change.discarded) disconnect(id);
});
chrome.runtime.onInstalled?.addListener(event => {
  if (['install', 'update'].includes(event.reason)) chrome.runtime.openOptionsPage();
});
