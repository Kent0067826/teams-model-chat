import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_MODELS, generateReply, ProviderError } from '../src/providers.mjs';

const messages = [
  { role: 'user', content: 'Hello', sender: 'must not be sent' },
  { role: 'assistant', content: 'Hi' },
  { role: 'user', content: '你好' },
];
const env = { ANTHROPIC_API_KEY: 'fake-claude', GEMINI_API_KEY: 'fake-gemini' };

test('Claude sends only role and content, and returns just visible text', async () => {
  let sent;
  const reply = await generateReply({
    provider: 'claude', messages, env,
    fetchImpl: async (url, options) => {
      sent = { url, ...options, body: JSON.parse(options.body) };
      return Response.json({
        content: [
          { type: 'thinking', thinking: 'private' },
          { type: 'text', text: '你好' },
          { type: 'text', text: '朋友' },
        ],
        stop_reason: 'end_turn',
      });
    },
  });
  assert.equal(reply, '你好\n朋友');
  assert.equal(sent.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(sent.method, 'POST');
  assert.equal(sent.redirect, 'error');
  assert.equal(sent.headers['x-api-key'], env.ANTHROPIC_API_KEY);
  assert.ok(sent.headers['anthropic-version']);
  assert.equal(sent.body.model, DEFAULT_MODELS.claude);
  assert.equal(sent.body.max_tokens, 2048);
  assert.deepEqual(sent.body.messages, messages.map(({ role, content }) => ({ role, content })));
  assert.ok(sent.signal instanceof AbortSignal);
  assert.doesNotMatch(JSON.stringify(sent), /fake-gemini/);
});

test('Gemini uses the configured model, model role and API key header', async () => {
  let sent;
  const reply = await generateReply({
    provider: 'gemini', messages, env: { ...env, GEMINI_MODEL: 'gemini-test' },
    fetchImpl: async (url, options) => {
      sent = { url, ...options, body: JSON.parse(options.body) };
      return Response.json({
        candidates: [{
          finishReason: 'STOP',
          content: { parts: [{ thought: true, text: 'hidden' }, { text: '你' }, { text: '好' }] },
        }],
      });
    },
  });
  assert.equal(reply, '你好');
  assert.equal(sent.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');
  assert.equal(sent.headers['x-goog-api-key'], env.GEMINI_API_KEY);
  assert.equal(sent.body.generationConfig.maxOutputTokens, 2048);
  assert.deepEqual(sent.body.contents, [
    { role: 'user', parts: [{ text: 'Hello' }] },
    { role: 'model', parts: [{ text: 'Hi' }] },
    { role: 'user', parts: [{ text: '你好' }] },
  ]);
  assert.doesNotMatch(JSON.stringify(sent), /fake-claude/);
});

test('invalid prompts and configuration fail before any network request', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; };
  for (const [overrides, code] of [
    [{ env: {} }, 'CONFIG'],
    [{ provider: 'unknown' }, 'CONFIG'],
    [{ env: { ...env, GEMINI_MODEL: 'wrong?key=secret' } }, 'CONFIG'],
    [{ messages: [] }, 'INPUT'],
    [{ messages: [null, ...messages] }, 'INPUT'],
    [{ messages: [{ role: 'user', content: ' ' }] }, 'INPUT'],
    [{ messages: messages.slice(0, 2) }, 'INPUT'],
    [{ signal: AbortSignal.abort(new Error('private')) }, 'TIMEOUT'],
  ]) {
    await assert.rejects(generateReply({ provider: 'gemini', env, messages, fetchImpl, ...overrides }), { code });
  }
  assert.equal(calls, 0);
});

test('responses blocked by either provider and empty replies are never relayed', async () => {
  for (const [provider, data, code] of [
    ['claude', { stop_reason: 'refusal', content: [{ type: 'text', text: 'private' }] }, 'BLOCKED'],
    ['gemini', { promptFeedback: { blockReason: 'SAFETY' } }, 'BLOCKED'],
    ['gemini', { candidates: [{ finishReason: 'SAFETY', content: { parts: [{ text: 'private' }] } }] }, 'BLOCKED'],
    ['claude', { content: [] }, 'EMPTY'],
    ['gemini', { candidates: [{ content: { parts: [{ text: 'private', thought: true }] } }] }, 'EMPTY'],
  ]) {
    const fetchImpl = async () => Response.json(data);
    await assert.rejects(generateReply({ provider, messages, env, fetchImpl }), { code });
  }
});

test('failed requests do not disclose provider bodies, parser errors, or credentials', async () => {
  for (const [fetchImpl, code] of [
    [async () => new Response('private', { status: 429 }), 'RATE_LIMIT'],
    [async () => new Response('private', { status: 401 }), 'CONFIG'],
    [async () => new Response('private', { status: 500 }), 'UPSTREAM'],
    [async () => new Response('private'), 'UPSTREAM'],
    [async () => { throw new Error('fake-claude'); }, 'UPSTREAM'],
  ]) {
    await assert.rejects(generateReply({ provider: 'claude', messages, env, fetchImpl }), error => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.code, code);
      assert.doesNotMatch(error.message, /private|fake-claude/);
      assert.equal(error.cause, undefined);
      return true;
    });
  }
});

test('a partial text answer includes a truncation notice', async () => {
  const fetchImpl = async () => Response.json({
    candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'A' }] } }],
  });
  const reply = await generateReply({ provider: 'gemini', env, messages, fetchImpl });
  assert.match(reply, /^A\s+.*上限/);
});
