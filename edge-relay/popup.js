const byId = name => document.getElementById(name);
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
  mode: '网页没有可安全确认的这个模式。请在网页手动选择后，使用「沿用网页当前模式」。',
  upgrade: '网页将此档位标为升级选项，未切换、未付费。请改用可用的模式。',
  rate: '短时间提问过多。请稍后再试。',
  size: '问题限 2 万字符。回答最多分 8 条，单个段落、表格或代码块不能超过 48 KiB。请查看 Gemini 完整回答。',
  timeout: '5 分钟内未确认完整回复。请查看 Gemini 页面，不会自动重复提交。',
  uncertain: '没有确认 Teams 发送结果，未重试。请核对聊天。',
  format: '消息格式或编号不符合要求。请使用新消息，避免引用、转发卡片与文件链接。',
};
let running = false;
function render(s) {
  running = ['ready', 'waiting', 'posting'].includes(s?.stage);
  byId('state').textContent = stages[s?.stage] || '暂不可用';
  byId('detail').className = s?.stage === 'error' ? 'error' : '';
  byId('detail').textContent = reasons[s?.code] || (running ?
    '请保留两个专用标签页。切换聊天、编辑草稿或登录失效可能使转发暂停。' :
    '打开本人自聊和空白 Gemini 对话。首次安装后请刷新两页。账号编号对应 Gemini 网址中的 /u/数字/。');
  byId('controls').disabled = running;
  const label = { deep: 'Neon', fast: '日常', auto: '自动', code: 'Carbon' }[s?.lastMode] || '网页模式';
  byId('receipt').textContent = s?.stage === 'ready' && s.lastParts ?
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
async function init() {
  byId('refresh').onclick = () => location.reload();
  const { prefs } = await chrome.storage.local.get('prefs');
  byId('mode').value = prefs?.site ? prefs.mode : 'neon-first';
  byId('site').value = prefs?.site || 'school';
  byId('site').onchange = () => {
    byId('teamsLink').href = byId('site').value === 'school' ? 'https://teams.cloud.microsoft/' : 'https://teams.live.com/';
  };
  byId('site').onchange();
  byId('follow').checked = !!prefs?.follow;
  const options = await chrome.runtime.sendMessage({ type: 'candidates' });
  const { relay } = await chrome.storage.session.get('relay');
  byId('photosOnly').checked = relay?.photosOnly === true;
  const target = byId('target');
  if (relay?.id) target.add(new Option('已绑定 · 标签页 ' + relay.gemini.tab, relay.gemini.doc));
  else {
    if (options.length !== 1) target.add(new Option(options.length ? '请选择一个空白对话' : '未找到空白对话', ''));
    for (const p of options) target.add(new Option(p.label + ' · 标签页 ' + p.tab, p.doc));
  }
  byId('consent').onchange = target.onchange = () => {
    byId('toggle').disabled = !byId('consent').checked || !target.value;
  };
  byId('toggle').onclick = async () => {
    const data = running ? { type: 'stop' } : {
      type: 'start', mode: byId('mode').value, site: byId('site').value, geminiDoc: target.value,
      photosOnly: byId('photosOnly').checked, follow: byId('follow').checked, consent: byId('consent').checked,
    };
    byId('consent').checked = false;
    await request(data);
    if (data.type === 'stop') location.reload();
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && changes.relay?.newValue) render(changes.relay.newValue);
  });
  await request({ type: 'status' });
}
init();
