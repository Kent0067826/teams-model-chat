import { createChat } from './chat.mjs';

const GUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const DEDUP_MS = 5 * 60_000;
const MAX_RECENT = 4096;
const MAX_PENDING = 64;
const MAX_QUEUED_PER_CHAT = 4;

export function teamsConfig(env) {
  const clientId = env.CLIENT_ID?.trim() || env.BOT_APP_ID?.trim();
  const tenantId = env.TENANT_ID?.trim().toLowerCase();
  const clientSecret = env.CLIENT_SECRET?.trim();
  if (!GUID.test(clientId) || !GUID.test(tenantId) || !clientSecret) {
    throw new Error('Set CLIENT_ID, CLIENT_SECRET and TENANT_ID in the service environment.');
  }
  if (env.BOT_APP_ID?.trim() && clientId.toLowerCase() !== env.BOT_APP_ID.trim().toLowerCase()) {
    throw new Error('BOT_APP_ID and CLIENT_ID must identify the same bot.');
  }
  const allowed = new Set((env.ALLOWED_USER_IDS || '').toLowerCase()
    .split(',').map(id => id.trim()).filter(Boolean));
  if ([...allowed].some(id => !GUID.test(id))) {
    throw new Error('ALLOWED_USER_IDS expects comma-separated Entra user object IDs.');
  }
  const transport = env.TEAMS_TRANSPORT?.trim() || 'http';
  if (!['http', 'socket'].includes(transport)) {
    throw new Error('TEAMS_TRANSPORT must be http or socket.');
  }
  return { clientId, tenantId, clientSecret, allowed, transport, groups: env.ENABLE_GROUP_CHAT === 'true' };
}

// The SDK has already verified the incoming service token. Only the current
// tenant's personal chats and explicit mentions in opted-in groups are eligible.
function readTurn(activity, config) {
  if (activity?.type !== 'message' || activity.channelId !== 'msteams' || !activity.id) return;
  const { conversation, from, recipient } = activity;
  const userId = from?.aadObjectId?.toLowerCase();
  if (!conversation?.id || !GUID.test(userId) || from.role === 'bot' || from.id === recipient?.id) return;
  const tenants = [conversation.tenantId, activity.channelData?.tenant?.id].filter(Boolean);
  if (!tenants.length || tenants.some(id => id.toLowerCase() !== config.tenantId)) return;
  const scope = conversation.conversationType?.toLowerCase();
  const personal = scope === 'personal';
  const entities = Array.isArray(activity.entities) ? activity.entities : [];
  const mention = entities.find(entity =>
    entity.type === 'mention' && recipient?.id && entity.mentioned?.id === recipient.id);
  if (!personal && !(config.groups && scope === 'groupchat' && mention)) return;

  let text = typeof activity.text === 'string' ? activity.text : '';
  if (mention?.text) text = text.replace(mention.text, '');
  text = text.replace(/<at(?:\s[^>]*)?>[^<]*<\/at>/gi, '').trim();
  const key = JSON.stringify([config.tenantId, conversation.id, userId]);
  return { key, userId, personal, text, eventId: JSON.stringify([key, activity.id]) };
}

export async function sendText(send, text) {
  // Allow plenty of room for the Teams activity envelope, including UTF-8.
  const points = Array.from(text);
  for (let i = 0; i < points.length; i += 4000) {
    await send({ type: 'message', textFormat: 'plain', text: points.slice(i, i + 4000).join('') });
  }
}

export function createDispatcher({ config, env, generate, now = Date.now, onError }) {
  const chat = createChat({ env, generate, now });
  const recent = new Map();
  const queues = new Map();
  let pending = 0;

  function duplicate(eventId) {
    const time = now();
    for (const [id, expiry] of recent) {
      if (expiry > time) break;
      recent.delete(id);
    }
    if (recent.has(eventId)) return true;
    if (recent.size >= MAX_RECENT) recent.delete(recent.keys().next().value);
    recent.set(eventId, time + DEDUP_MS);
    return false;
  }

  function processTurn(turn, send) {
    const { userId, personal, text } = turn;
    if (/^\/?whoami$/i.test(text)) {
      if (personal) return send('你的 Entra 用户对象 ID 为 ' + userId + '。');
      return send('请在与机器人的私聊中发送 /whoami。');
    }
    if (!config.allowed.has(userId)) {
      if (personal) return send('此账号尚未获准使用模型。发送 /whoami 可查看自己的用户对象 ID。');
      return;
    }
    return chat({ key: turn.key, userId, text, send });
  }

  // Acknowledge the incoming activity immediately. Slow API calls finish on the
  // running Node process. A single user's follow-ups are processed in order.
  function enqueue({ activity, send }) {
    const turn = readTurn(activity, config);
    if (!turn || duplicate(turn.eventId)) return;
    const queue = queues.get(turn.key) ?? { count: 0, tail: Promise.resolve() };
    const respond = text => sendText(send, text);
    if (pending >= MAX_PENDING || queue.count >= MAX_QUEUED_PER_CHAT) {
      void respond('仍有提问在处理中，请稍后再发。').catch(onError);
      return;
    }
    pending++;
    queue.count++;
    queue.tail = queue.tail
      .then(() => processTurn(turn, respond))
      .catch(onError)
      .finally(() => {
        pending--;
        if (--queue.count === 0) queues.delete(turn.key);
      });
    queues.set(turn.key, queue);
  }

  async function drain() {
    await Promise.all([...queues.values()].map(queue => queue.tail));
  }
  return { enqueue, drain };
}
