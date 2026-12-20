import test from 'node:test';
import assert from 'node:assert/strict';
import { createChat } from '../src/chat.mjs';
import { ProviderError } from '../src/providers.mjs';

const both = { ANTHROPIC_API_KEY: 'fake-claude', GEMINI_API_KEY: 'fake-gemini' };

function fixture({ env = both, generate, now } = {}) {
  const requests = [];
  const replies = [];
  const handle = createChat({
    env, now,
    async generate(request) {
      requests.push(request);
      return generate ? generate(request) : 'reply ' + requests.length;
    },
  });
  const ask = (text, overrides = {}) => handle({
    key: 'tenant/chat/user', userId: 'user', text,
    send: async reply => { replies.push(reply); },
    ...overrides,
  });
  return { ask, requests, replies };
}

test('slash commands retain the selected provider and keep histories separate', async () => {
  const { ask, requests, replies } = fixture();
  await ask('/claude first');
  await ask('/Gemini second\nparagraph');
  await ask('follow up');
  await ask('Claude');
  await ask('another question');
  assert.deepEqual(requests.map(call => call.provider), ['claude', 'gemini', 'gemini', 'claude']);
  assert.deepEqual(requests[1].messages, [{ role: 'user', content: 'second\nparagraph' }]);
  assert.deepEqual(requests[2].messages.map(m => m.content), ['second\nparagraph', 'reply 2', 'follow up']);
  assert.deepEqual(requests[3].messages.map(m => m.content), ['first', 'reply 1', 'another question']);
  assert.match(replies[2], /^Gemini/);
  assert.match(replies[4], /^Claude/);
});

test('commands are local, bare aliases must match exactly, and unsupported commands show help', async () => {
  const { ask, requests, replies } = fixture();
  for (const text of ['help', '/help', '/typo secret', '  ', 'gemini', '/claude', '/gemini']) {
    await ask(text);
  }
  assert.equal(requests.length, 0);
  assert.equal(replies.length, 7);
  assert.doesNotMatch(replies.join(''), /secret|fake-claude|fake-gemini/);
  await ask('Claude is a name');
  assert.equal(requests[0].provider, 'gemini');
  assert.equal(requests[0].messages[0].content, 'Claude is a name');
});

test('a reset clears both providers, restoring the configured default', async () => {
  const { ask, requests } = fixture({ env: { ...both, DEFAULT_PROVIDER: 'gemini' } });
  await ask('private');
  await ask('/claude confidential');
  await ask('reset');
  await ask('new chat');
  await ask('/claude fresh');
  assert.equal(requests[2].provider, 'gemini');
  assert.equal(requests[2].messages.length, 1);
  assert.equal(requests[3].messages.length, 1);
});

test('only configured keys are used, with no fallback for explicit selections or defaults', async () => {
  const env = { GEMINI_API_KEY: 'fake-gemini' };
  const { ask, requests, replies } = fixture({ env });
  await ask('hello');
  await ask('/claude private');
  await ask('still private');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].provider, 'gemini');
  assert.match(replies[2], /Claude.*尚未配置/);
  await ask('/reset');
  await ask('start over');
  assert.equal(requests.length, 2);
  const unavailable = fixture({ env: { ...env, DEFAULT_PROVIDER: 'claude' } });
  await unavailable.ask('private');
  assert.equal(unavailable.requests.length, 0);
  assert.throws(() => createChat({ env: { DEFAULT_PROVIDER: 'unknown' } }), /DEFAULT_PROVIDER/);
});

test('isolates users, chats and tenants, and rejects missing identities', async () => {
  const { ask, requests } = fixture();
  await ask('/gemini private');
  await ask('other chat', { key: 'tenant/other/user' });
  await ask('other user', { key: 'tenant/chat/other', userId: 'other' });
  await ask('other tenant', { key: 'other/chat/user' });
  for (const request of requests.slice(1)) {
    assert.equal(request.provider, 'claude');
    assert.equal(request.messages.length, 1);
  }
  await assert.rejects(ask('test', { key: '' }), /identity/);
  await assert.rejects(ask('test', { userId: '' }), /identity/);
});

test('sends at most five completed turns with the current question', async () => {
  const { ask, requests } = fixture();
  for (let i = 0; i < 7; i++) await ask('question ' + i);
  const { messages } = requests.at(-1);
  assert.equal(messages.length, 11);
  assert.deepEqual(messages[0], { role: 'user', content: 'question 1' });
  assert.deepEqual(messages.at(-1), { role: 'user', content: 'question 6' });
});

test('idle sessions expire and least-recently-used sessions are evicted', async () => {
  let time = 0;
  const { ask, requests } = fixture({ now: () => time });
  await ask('/gemini original');
  time += 29 * 60_000;
  await ask('remember?');
  assert.equal(requests[1].messages.length, 3);
  time += 30 * 60_000;
  await ask('expired?');
  assert.equal(requests[2].provider, 'claude');
  assert.equal(requests[2].messages.length, 1);
  for (let i = 0; i < 256; i++) await ask('/help', { key: 'other-' + i });
  await ask('evicted?');
  assert.equal(requests.at(-1).messages.length, 1);
});

test('rolling rate limit is per user across chats, survives reset, and excludes commands', async () => {
  let time = 0;
  const { ask, requests, replies } = fixture({ now: () => time });
  await ask('/help');
  await ask('first call');
  time = 59_000;
  for (let i = 0; i < 9; i++) await ask('question', { key: 'other-' + i });
  await ask('/reset');
  await ask('/gemini over limit');
  assert.equal(requests.length, 10);
  assert.match(replies.at(-1), /频繁/);
  await ask('separate budget', { userId: 'u2', key: 'tenant/chat/u2' });
  time = 60_000;
  await ask('one free slot');
  await ask('over limit again');
  assert.equal(requests.length, 12);
  assert.match(replies.at(-1), /频繁/);
});

test('input limit counts Unicode code points and rejects excess without forwarding', async () => {
  const { ask, requests, replies } = fixture();
  await ask('😀'.repeat(6000));
  await ask('你'.repeat(6001));
  assert.equal(requests.length, 1);
  assert.match(replies.at(-1), /6000/);
});

test('provider and transport failures leave no phantom turns or raw diagnostics', async () => {
  let attempt = 0;
  const { ask, requests, replies } = fixture({
    generate() {
      attempt += 1;
      if (attempt === 1) throw new Error('private');
      if (attempt === 2) throw new ProviderError('RATE_LIMIT');
      return 'ok';
    },
  });
  await ask('first');
  await ask('second');
  assert.doesNotMatch(replies.join(''), /private/);
  assert.match(replies[1], /限流/);
  await assert.rejects(ask('third', { send: async () => { throw new Error('transport'); } }), /transport/);
  await ask('fourth');
  assert.deepEqual(requests.at(-1).messages, [{ role: 'user', content: 'fourth' }]);
});
