import { createChat } from '../src/chat.mjs';

const handle = createChat({
  env: { ANTHROPIC_API_KEY: 'demo', GEMINI_API_KEY: 'demo' },
  async generate({ provider, messages }) {
    if (provider === 'gemini') return '建议用三段话说明目标、进展和下一步。';
    if (messages.length === 1) return '可以，先把议题和预期结果写清楚。';
    return '会议目标是确认试点范围，并选出一名项目负责人。';
  },
});

console.log('离线演示 · 回复使用预设文本，不连接 Teams 或模型服务。');
for (const text of [
  '/claude 帮我准备一份会议议程。',
  '/gemini 怎么写项目周报？',
  '/claude 继续之前的议程，给我一句会议目标。',
  '/reset',
]) {
  console.log('\n你发出 ' + text);
  await handle({
    key: 'demo-chat', userId: 'demo-user', text,
    send: async reply => console.log(reply),
  });
}
