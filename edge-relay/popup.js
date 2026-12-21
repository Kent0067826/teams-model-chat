const byId = name => document.getElementById(name);
const panelVersion = '0.3.2';
const stages = { off: '未启用', ready: '已就绪', waiting: '等待 Gemini', posting: '正在回发', error: '已暂停' };
const reasons = {
  teams: '所选类型需要恰好一个标有「你」的 Teams 本人自聊。请滚到底部，清空草稿。',
  gemini: '请在正确账号打开空白的 Gemini 对话，再重新打开此面板选择。',
  bind: '未能绑定。请刷新两页，打开本人自聊和空白 Gemini 对话，再试一次。',
  button: '按钮无法确认。检查网页遮挡、窗口大小及未发送草稿。',
  draft: '检测到已有草稿或附件。请先检查两边输入框。',
  image: '没能读取消息中的图片。请把 1 到 3 张截图直接粘贴在提问的同一条消息里，不要发文件链接。',
  upload: 'Gemini 图片预览或数量未通过核对。已暂停，请先检查网页，不会自动重发。',
  changed: '页面、最新问题或对话发生变化。请检查草稿并重新绑定。',
  input: '输入结果与原文不符，已停止。请检查草稿，未继续发送。',
  session: '标签页已关闭、刷新或不再可用。请重新绑定。',
  discarded: 'Edge 已丢弃专用网页。打开两个网页，回到本人自聊和空白 Gemini 对话，再重新检测并绑定。',
  closed: '找不到原来的标签页。请重新打开本人自聊和空白 Gemini 对话，再重新检测并绑定。',
  replaced: '浏览器已替换专用标签页。请核对账号和聊天，重新检测并绑定。',
  sleep: '处理消息时网页休眠。请点开两个网页，核对发送结果后重新绑定，不会自动补发。',
  unresponsive: '专用网页没有响应。请点开两个网页检查登录和草稿，再重新绑定。',
  busy: 'Gemini 有草稿、附件或正在作答。请核对网页后重新绑定。',
  mode: '网页没有可安全确认的这个模式。请在网页手动选择后，使用「沿用网页当前模式」。',
  upgrade: '网页将此档位标为升级选项，未切换、未付费。请改用可用的模式。',
  rate: '短时间提问过多。请稍后再试。',
  size: '问题限 2 万字符。回答最多分 8 条，单个段落、表格或代码块不能超过 48 KiB。请查看 Gemini 完整回答。',
  timeout: '5 分钟内未确认完整回复。请查看 Gemini 页面，不会自动重复提交。',
  uncertain: '没有确认 Teams 发送结果，未重试。请核对聊天。',
  format: '消息格式或编号不符合要求。请使用新消息，避免引用、转发卡片与文件链接。',
};
let running = false, checking = false;
function describeScope() {
  const all = byId('allMessages').checked;
  byId('limited').hidden = all;
  byId('consentLabel').textContent = all ?
    '我同意把本人自聊的全部新文字和内嵌图片发给所选 Gemini，并以本人身份回发。' :
    '我同意把指定问题和同条消息内的图片发给所选 Gemini，并以本人身份回发。';
  byId('usage').textContent = all ? '直接发文字、图片或图文。回复以【Gemini】开头。' :
    '例如「Gemini，请读图」，截图粘贴在同一条消息里。';
  byId('stopHint').textContent = all ? '发「停止转发」或点「停止转发」即可关闭，旧消息不转发。' :
    '发「结束问答」结束文字追问。停用所有转发请点停止按钮。';
}
function resetConsent() {
  byId('consent').checked = false;
  byId('toggle').disabled = true;
}
function render(s) {
  const wasRunning = running;
  running = ['ready', 'waiting', 'posting'].includes(s?.stage);
  if (running) {
    byId('allMessages').checked = s.allMessages === true;
    byId('dedicated').checked = s.separateWindows === true;
  }
  if (wasRunning && !running) {
    byId('allMessages').checked = false;
    byId('photosOnly').checked = false;
    resetConsent();
    byId('target').replaceChildren();
    byId('target').add(new Option('请重新检测空白对话', ''));
  }
  describeScope();
  byId('state').textContent = (s?.sleeping ? '网页休眠' : stages[s?.stage] || '暂不可用') +
    (running && s.allMessages ? ' · 全部新消息' : '');
  byId('detail').className = s?.stage === 'error' ? 'error' : '';
  byId('detail').textContent = s?.sleeping ?
    '请点开两个专用网页唤醒。仅在原页面通过检查后继续，请核对休眠期间的消息。' :
    reasons[s?.code] || (running ?
    '请保持电脑开机、两个网页在线，勿切换聊天或编辑草稿。' :
    '打开本人自聊和空白 Gemini 对话。首次安装后请刷新两页。账号编号对应 Gemini 网址中的 /u/数字/。');
  const health = byId('health');
  health.hidden = !running;
  health.className = s?.protectedTabs === 2 && !s?.sleeping ? '' : 'warning';
  health.textContent = running ? '防自动丢弃 ' + (s.protectedTabs ?? 0) + '/2 · ' +
    (s.separateWindows ? '两个窗口均已选中专用页' : '建议让两个网页在各自窗口保持选中') : '';
  byId('controls').disabled = running;
  const label = { deep: 'Neon', fast: '日常', auto: '自动', code: 'Carbon' }[s?.lastMode] || '网页模式';
  byId('receipt').textContent = s?.sleeping ? '等待唤醒' : s?.stage === 'ready' && s.lastParts ?
    '上轮已回发 · ' + label + ' · ' + s.lastImages + ' 张图片 · ' + s.lastParts + ' 条回复' :
    s?.stage === 'waiting' ? '正在处理 · ' + s.lastImages + ' 张图片' : '在「你」的自聊中发送';
  byId('toggle').textContent = running ? '停止转发' : '启动';
  byId('toggle').className = running ? 'stop' : '';
  byId('toggle').disabled = !running && !(byId('consent').checked && byId('target').value);
}
async function request(data) {
  byId('toggle').disabled = true;
  try { render(await chrome.runtime.sendMessage(data)); }
  catch { render({ stage: 'error', code: 'session' }); }
}
// Revalidate the actual documents when an old options tab becomes visible.
// A cached ON badge or a stored tab ID is not proof that either page runs.
async function inspect() {
  if (!running || checking || document.hidden) return;
  checking = true;
  try { render(await chrome.runtime.sendMessage({ type: 'status' })); }
  catch { render({ stage: 'error', code: 'session' }); }
  finally { checking = false; }
}
async function init() {
  const installed = chrome.runtime.getManifest().version;
  byId('version').textContent = 'v' + installed;
  if (installed !== panelVersion) {
    // An unpacked extension can have new panel files while Edge is still
    // serving the previous worker and content scripts. Do not mix versions.
    byId('state').textContent = '本地更新可用';
    byId('setup').hidden = true;
    byId('detail').textContent = '本地文件已更新至 ' + panelVersion +
      '。请等当前回答完成后再应用。更新会停止旧会话，随后请刷新 Teams 与 Gemini 网页并重新绑定。';
    const apply = byId('applyUpdate');
    apply.hidden = false;
    apply.onclick = async () => {
      apply.disabled = true;
      try {
        const status = await chrome.runtime.sendMessage({ type: 'status' });
        if (['waiting', 'posting'].includes(status.stage)) {
          byId('detail').textContent = '正在处理消息。请等本轮回发后再应用更新。';
          apply.disabled = false;
          return;
        }
        await chrome.runtime.sendMessage({ type: 'stop' });
        chrome.runtime.reload();
      } catch {
        byId('detail').textContent = '请从浏览器扩展管理页重新加载自聊助手，然后刷新两个网页。';
        apply.disabled = false;
      }
    };
    return;
  }
  byId('refresh').onclick = () => location.reload();
  const { prefs } = await chrome.storage.local.get('prefs');
  byId('mode').value = prefs?.site ? prefs.mode : 'neon-first';
  byId('site').value = prefs?.site || 'school';
  byId('site').onchange = () => {
    byId('teamsLink').href = byId('site').value === 'school' ? 'https://teams.cloud.microsoft/' : 'https://teams.live.com/';
    byId('allMessages').checked = false;
    byId('photosOnly').checked = false;
    resetConsent();
    describeScope();
  };
  byId('site').onchange();
  byId('follow').checked = !!prefs?.follow;
  const status = await chrome.runtime.sendMessage({ type: 'status' });
  const { relay } = await chrome.storage.session.get('relay');
  byId('allMessages').checked = relay?.allMessages === true;
  byId('photosOnly').checked = relay?.photosOnly === true;
  describeScope();
  const target = byId('target');
  if (relay?.id) target.add(new Option('已绑定 · 标签页 ' + relay.gemini.tab, relay.gemini.doc));
  else {
    const options = await chrome.runtime.sendMessage({ type: 'candidates' });
    if (options.length !== 1) target.add(new Option(options.length ? '请选择一个空白对话' : '未找到空白对话', ''));
    for (const p of options) target.add(new Option(p.label + ' · 标签页 ' + p.tab, p.doc));
  }
  byId('allMessages').onchange = () => { resetConsent(); describeScope(); };
  byId('photosOnly').onchange = byId('follow').onchange = target.onchange = resetConsent;
  byId('consent').onchange = () => {
    byId('toggle').disabled = !byId('consent').checked || !target.value;
  };
  byId('toggle').onclick = async () => {
    const data = running ? { type: 'stop' } : {
      type: 'start', mode: byId('mode').value, site: byId('site').value, geminiDoc: target.value,
      dedicated: byId('dedicated').checked,
      allMessages: byId('allMessages').checked,
      photosOnly: byId('photosOnly').checked, follow: byId('follow').checked, consent: byId('consent').checked,
    };
    byId('consent').checked = false;
    await request(data);
    if (data.type === 'stop') location.reload();
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && changes.relay?.newValue) render(changes.relay.newValue);
  });
  render(status);
  document.addEventListener('visibilitychange', inspect);
  addEventListener('focus', inspect);
  setInterval(inspect, 45000);
}
init().catch(() => render({ stage: 'error', code: 'session' }));
