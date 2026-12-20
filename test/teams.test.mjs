import assert from 'node:assert/strict';
import test from 'node:test';
import { createBot } from '../src/bot.mjs';
import { createDispatcher, sendText, teamsConfig } from '../src/teams.mjs';

const tenantId = '11111111-1111-1111-1111-111111111111';
const userId = '22222222-2222-2222-2222-222222222222';
const clientId = '33333333-3333-3333-3333-333333333333';
const env = {
  CLIENT_ID: clientId, CLIENT_SECRET: 'fixture', TENANT_ID: tenantId,
  ALLOWED_USER_IDS: userId, ANTHROPIC_API_KEY: 'offline',
};
const activity = {
  id: '1', channelId: 'msteams', type: 'message', text: 'first',
  from: { id: '29:alice', aadObjectId: userId },
  recipient: { id: '28:' + clientId },
  conversation: { id: 'private-chat', conversationType: 'personal', tenantId },
};
const group = {
  conversation: { id: 'group-chat', conversationType: 'groupChat', tenantId },
  text: '<at>Model Chat</at>  hello',
  entities: [{ type: 'mention', text: '<at>Model Chat</at>', mentioned: activity.recipient }],
};

function setup(overrides = {}) {
  const calls = [];
  const sent = [];
  const errors = [];
  const config = teamsConfig({ ...env, ...overrides });
  const dispatcher = createDispatcher({
    config, env,
    generate: async ({ messages }) => {
      calls.push(messages);
      return 'ok';
    },
    onError: e => errors.push(e),
  });
  function receive(changes = {}, send = async msg => sent.push(msg.text)) {
    return dispatcher.enqueue({ activity: { ...activity, ...changes }, send });
  }
  return { receive, drain: dispatcher.drain, calls, sent, errors };
}

test('rejects malformed or conflicting credentials and open-ended allowlists', () => {
  assert.throws(() => teamsConfig({}), /CLIENT_ID/);
  assert.throws(() => teamsConfig({ ...env, ALLOWED_USER_IDS: '*' }), /ALLOWED_USER_IDS/);
  assert.throws(() => teamsConfig({ ...env, BOT_APP_ID: userId }), /BOT_APP_ID/);
  assert.throws(() => teamsConfig({ ...env, TEAMS_TRANSPORT: 'unknown' }), /TEAMS_TRANSPORT/);
});

test('Teams SDK verifies incoming authentication before dispatch', async () => {
  const { app } = createBot({ env });
  await app.initialize();
  assert.equal(app.server.messagingEndpoint, '/api/messages');
  const response = await app.server.handleRequest({ headers: {}, body: activity });
  assert.equal(response.status, 401);
});

test('the actual SDK route sends a delayed answer back to the source chat', async t => {
  const answer = Promise.withResolvers();
  const { app, drain } = createBot({ env, generate: () => answer.promise });
  await app.initialize();
  const deliveries = [];
  // Each activity gets a fresh client for its own Teams service URL.
  const conversations = Object.getPrototypeOf(app.api.conversations);
  t.mock.method(conversations, 'createActivity', async (id, message) => {
    deliveries.push({ id, message });
    return { id: 'reply' };
  });
  const serviceUrl = 'https://example.invalid/teams';
  const response = await app.process({ body: { ...activity, serviceUrl }, token: { serviceUrl } });
  assert.equal(response.status, 200);
  assert.equal(deliveries.length, 0);
  answer.resolve('pong');
  await drain();
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].id, activity.conversation.id);
  assert.equal(deliveries[0].message.text, 'Claude\n\npong');
});

test('wrong tenant, bot senders, channels and missing user identity cannot reach a model', async () => {
  const { receive, drain, calls, sent } = setup();
  receive({ conversation: { ...activity.conversation, tenantId: userId } });
  receive({ channelData: { tenant: { id: userId } } });
  receive({ from: { ...activity.from, role: 'bot' } });
  receive({ from: { id: '29:alice' } });
  receive({ conversation: { ...activity.conversation, conversationType: 'channel' } });
  receive({ channelId: 'emulator' });
  receive(group);
  await drain();
  assert.deepEqual([calls, sent], [[], []]);
});

test('empty allowlist permits only private identity discovery and access notice', async () => {
  const { receive, drain, calls, sent } = setup({ ALLOWED_USER_IDS: '', ENABLE_GROUP_CHAT: 'true' });
  receive();
  receive({ id: '2', text: '/whoami' });
  receive({ ...group, text: '<at>Model Chat</at> /whoami' });
  await drain();
  assert.equal(calls.length, 0);
  assert.equal(sent.filter(text => text.includes(userId)).length, 1);
  assert.ok(sent.some(text => text.includes('私聊')));
});

test('group turns require a real mention, strip the bot name and isolate private context', async () => {
  const { receive, drain, calls } = setup({ ENABLE_GROUP_CHAT: 'true' });
  receive();
  await drain();
  receive({ ...group, entities: [] });
  receive({ ...group, entities: [{ type: 'mention', mentioned: { id: 'someone-else' } }] });
  receive(group);
  await drain();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], [{ role: 'user', content: 'hello' }]);
});

test('acknowledges immediately, deduplicates retries and orders rapid follow-ups', async () => {
  const { receive, drain, calls } = setup();
  const hold = Promise.withResolvers();
  assert.equal(receive({}, () => hold.promise), undefined);
  receive();
  receive({ id: '2', text: 'second' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, 1);
  hold.resolve();
  await drain();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].map(m => m.content), ['first', 'ok', 'second']);
});

test('a failed delivery leaves the next request usable and its history clean', async () => {
  const { receive, drain, calls, errors } = setup();
  receive({}, async () => { throw new Error('delivery failed'); });
  receive({ id: '2', text: 'retry' });
  await drain();
  assert.equal(errors.length, 1);
  assert.deepEqual(calls[1], [{ role: 'user', content: 'retry' }]);
});

test('long replies are split into plain-text messages without splitting surrogate pairs', async () => {
  const parts = [];
  const text = 'a'.repeat(3999) + '📎'.repeat(4002);
  await sendText(async message => parts.push(message), text);
  assert.equal(parts.length, 3);
  assert.ok(parts.every(m => m.text.isWellFormed() && m.textFormat === 'plain'));
  assert.equal(parts.map(m => m.text).join(''), text);
});
