const byId = name => document.getElementById(name);
const stages = { off: '未启用', ready: '已就绪', waiting: '等待 Gemini', posting: '正在回发', error: '已暂停' };
const reasons = {
  teams: '仅保留一个个人 Teams 网页，打开标有「你」的自聊，滚到底部并清空草稿。',
  gemini: '仅保留一个已登录的 Gemini 网页，打开空白新对话。不要使用有聊天历史的页面。',
  bind: '未能绑定。请刷新两页，打开个人自聊和一个空白 Gemini 对话，再试一次。',
  button: '按钮无法确认。检查网页遮挡、窗口大小及未发送草稿。',
  draft: '检测到已有草稿或附件。请先检查两边输入框。',
  changed: '页面、最新问题或对话发生变化。请检查草稿并重新绑定。',
  input: '输入结果与原文不符，已停止。请检查草稿，未继续发送。',
  session: '标签页已关闭、刷新或不再可用。请重新绑定。',
  mode: '网页没有可安全确认的这个模式。请在网页手动选择后，使用「沿用网页当前模式」。',
  upgrade: '网页将此档位标为升级选项，未切换、未付费。请改用可用的模式。',
  rate: '短时间提问过多。请稍后再试。',
  size: '文字过长。问题限 4000 字符，答案限 3400 字符，完整回答请查看 Gemini 页面。',
  timeout: '3 分钟内未确认完整回复。请查看 Gemini 页面，不会自动重复提交。',
  uncertain: '没有确认 Teams 发送结果，未重试。请核对聊天。',
  format: '消息格式或编号不符合要求，请使用一条新的纯文字短消息。',
};
let running = false;
function render(s) {
  running = ['ready', 'waiting', 'posting'].includes(s?.stage);
  byId('state').textContent = stages[s?.stage] || '暂不可用';
  byId('detail').className = s?.stage === 'error' ? 'error' : '';
  byId('detail').textContent = reasons[s?.code] || (running ?
    '请保留两个专用标签页。切换聊天、编辑草稿或登录失效可能使转发暂停。' :
    '各保留一个标签页。打开个人 Teams 自聊和空白 Gemini 对话。首次安装后请先刷新两页。');
  byId('controls').disabled = running;
  byId('toggle').textContent = running ? '停止转发' : '启动';
  byId('toggle').className = running ? 'stop' : '';
  byId('toggle').disabled = !running && !byId('consent').checked;
}
async function request(data) {
  byId('toggle').disabled = true;
  try { render(await chrome.runtime.sendMessage(data)); }
  catch { render({ stage: 'error', code: 'session' }); }
}
async function init() {
  const { prefs } = await chrome.storage.local.get('prefs');
  byId('mode').value = prefs?.mode || 'page';
  byId('follow').checked = !!prefs?.follow;
  byId('consent').onchange = () => { byId('toggle').disabled = !byId('consent').checked; };
  byId('toggle').onclick = async () => {
    const data = running ? { type: 'stop' } : {
      type: 'start', mode: byId('mode').value, follow: byId('follow').checked, consent: byId('consent').checked,
    };
    byId('consent').checked = false;
    await request(data);
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && changes.relay?.newValue) render(changes.relay.newValue);
  });
  await request({ type: 'status' });
}
init();
