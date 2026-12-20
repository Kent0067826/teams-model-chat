import { generateReply, ProviderError } from './providers.mjs';

const NAMES = { claude: 'Claude', gemini: 'Gemini' };
const IDLE_MS = 30 * 60_000;
const MAX_SESSIONS = 256;
const HISTORY_TURNS = 5;
const INPUT_LIMIT = 6000;
const RATE_WINDOW_MS = 60_000;
const CALLS_PER_WINDOW = 10;
const MAX_ACTIVE_USERS = 1024;

function parseMessage(text) {
  const exact = /^(?:\/)?(claude|gemini|reset|help)$/i.exec(text);
  if (exact) return { command: exact[1].toLowerCase(), question: '' };
  const prompt = /^\/(claude|gemini)\s+([\s\S]+)$/i.exec(text);
  if (prompt) return { command: prompt[1].toLowerCase(), question: prompt[2] };
  if (!text || text.startsWith('/')) return { command: 'help', question: '' };
  return { question: text };
}

function help(provider, available) {
  const choices = available.map(name => NAMES[name]).join('、') || '暂无';
  return [
    '当前选择 ' + NAMES[provider] + '，可用模型有 ' + choices + '。',
    '直接发文字即可提问。/claude 和 /gemini 可切换模型，也可以在命令后加问题。',
    '/reset 清除本对话中你的两份模型记忆，恢复默认选择。/help 查看帮助。',
    '提问会把正文及该模型最近 5 轮上下文发给对应服务商。请只发送允许外发的内容。',
  ].join('\n\n');
}

// One rolling window per user across all conversations. Resetting a chat
// cannot clear this budget, and an upstream failure still consumes a call.
function reserveCall(windows, userId, time) {
  const cutoff = time - RATE_WINDOW_MS;
  for (const [id, times] of windows) {
    if (times.at(-1) <= cutoff) windows.delete(id);
  }
  if (!windows.has(userId) && windows.size >= MAX_ACTIVE_USERS) return false;
  const recent = (windows.get(userId) ?? []).filter(timestamp => timestamp > cutoff);
  if (recent.length >= CALLS_PER_WINDOW) return false;
  recent.push(time);
  windows.set(userId, recent);
  return true;
}

// The Teams adapter authenticates and serializes requests with the same key.
export function createChat({ env = process.env, generate = generateReply, now = Date.now } = {}) {
  const available = [];
  if (env.ANTHROPIC_API_KEY?.trim()) available.push('claude');
  if (env.GEMINI_API_KEY?.trim()) available.push('gemini');
  const defaultProvider = env.DEFAULT_PROVIDER?.trim().toLowerCase() || available[0] || 'claude';
  if (!Object.hasOwn(NAMES, defaultProvider)) {
    throw new Error('DEFAULT_PROVIDER must be claude or gemini.');
  }

  const sessions = new Map();
  const windows = new Map();

  function removeSession(key) {
    clearTimeout(sessions.get(key)?.timer);
    sessions.delete(key);
  }

  function sessionFor(key, time) {
    const cached = sessions.get(key);
    // Reinsert on access so the oldest Map entry is the least recently used.
    removeSession(key);
    if (sessions.size >= MAX_SESSIONS) removeSession(sessions.keys().next().value);
    const session = cached && time - cached.lastUsed < IDLE_MS
      ? cached
      : { provider: defaultProvider, histories: {} };
    session.lastUsed = time;
    session.timer = setTimeout(() => sessions.delete(key), IDLE_MS).unref();
    sessions.set(key, session);
    return session;
  }

  return async function handle({ key, userId, text, send }) {
    if (!key || !userId) throw new Error('Missing conversation or user identity.');
    const input = text?.trim() ?? '';
    if (Array.from(input).length > INPUT_LIMIT) {
      return send('每条消息最多 6000 个字符，请缩短后再发送。');
    }
    const { command, question } = parseMessage(input);
    if (command === 'reset') {
      removeSession(key);
      return send('已清除本对话中你的两份模型记忆，恢复默认选择 ' + NAMES[defaultProvider] + '。');
    }

    const time = now();
    const session = sessionFor(key, time);
    if (command === 'help') return send(help(session.provider, available));
    if (command) session.provider = command;
    const provider = session.provider;
    const name = NAMES[provider];
    if (!available.includes(provider)) {
      return send(name + ' 尚未配置。消息未发送给任何模型。用 /help 查看可用模型。');
    }
    if (!question) return send('已切换到 ' + name + '，直接发消息即可提问。');
    if (!reserveCall(windows, userId, time)) return send('请求过于频繁，请稍后再试。');

    const history = session.histories[provider] ?? [];
    const messages = [...history, { role: 'user', content: question }];
    let answer;
    try {
      answer = await generate({ provider, messages, env });
    } catch (error) {
      const detail = error instanceof ProviderError ? error.message : '请求失败，请稍后重试。';
      return send(name + '\n\n' + detail);
    }

    // A reply that Teams failed to deliver must not influence the next turn.
    await send(name + '\n\n' + answer);
    session.histories[provider] = [...messages, { role: 'assistant', content: answer }]
      .slice(-2 * HISTORY_TURNS);
  };
}
