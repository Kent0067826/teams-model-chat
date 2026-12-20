export const DEFAULT_MODELS = Object.freeze({
  claude: 'claude-haiku-5-5',
  gemini: 'gemini-3.5-flash-lite',
});

const MAX_OUTPUT_TOKENS = 2048;
const TIMEOUT_MS = 45_000;

const errorMessages = {
  CONFIG: '模型配置不可用，请联系机器人管理员检查模型名称、密钥和访问权限。',
  INPUT: '需要一条有效的文本消息。',
  TIMEOUT: '模型请求超时或已取消，请稍后重试。',
  RATE_LIMIT: '模型服务限流或额度已用完，请稍后重试。',
  BLOCKED: '模型未能回答这个问题，请换个问法。',
  UPSTREAM: '模型服务请求失败，请稍后重试。',
  EMPTY: '模型没有返回文字，请简化问题后重试。',
};

// Never forward provider diagnostics, request headers or prompt text to Teams.
export class ProviderError extends Error {
  constructor(code) {
    super(errorMessages[code]);
    this.name = 'ProviderError';
    this.code = code;
  }
}

function textOnly(messages) {
  if (!Array.isArray(messages) || messages.at(-1)?.role !== 'user') {
    throw new ProviderError('INPUT');
  }
  return messages.map(message => {
    const { role, content } = message ?? {};
    if (!['user', 'assistant'].includes(role) || typeof content !== 'string' || !content.trim()) {
      throw new ProviderError('INPUT');
    }
    return { role, content };
  });
}

function claudeText(data) {
  if (data?.stop_reason === 'refusal') throw new ProviderError('BLOCKED');
  if (!Array.isArray(data?.content)) throw new ProviderError('EMPTY');
  const text = data.content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n');
  return formatReply(text, data.stop_reason === 'max_tokens');
}

function geminiText(data) {
  const candidate = data?.candidates?.[0];
  const reason = candidate?.finishReason;
  if (data?.promptFeedback?.blockReason || (reason && !['STOP', 'MAX_TOKENS'].includes(reason))) {
    throw new ProviderError('BLOCKED');
  }
  const parts = candidate?.content?.parts;
  if (!Array.isArray(parts)) throw new ProviderError('EMPTY');
  const text = parts
    .filter(part => !part?.thought && typeof part?.text === 'string')
    .map(part => part.text)
    .join('');
  return formatReply(text, reason === 'MAX_TOKENS');
}

function formatReply(text, truncated) {
  if (!text.trim()) throw new ProviderError('EMPTY');
  return truncated ? text.trim() + '\n\n（已达到本次输出上限，可回复“继续”。）' : text.trim();
}

function buildRequest(provider, messages, env) {
  if (provider !== 'claude' && provider !== 'gemini') throw new ProviderError('CONFIG');
  const claude = provider === 'claude';
  const apiKey = (claude ? env.ANTHROPIC_API_KEY : env.GEMINI_API_KEY)?.trim();
  const model = (claude ? env.CLAUDE_MODEL : env.GEMINI_MODEL)?.trim() || DEFAULT_MODELS[provider];
  if (!apiKey || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(model)) throw new ProviderError('CONFIG');

  if (claude) {
    return {
      url: 'https://api.anthropic.com/v1/messages',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: { model, messages, max_tokens: MAX_OUTPUT_TOKENS },
      readText: claudeText,
    };
  }
  return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    headers: { 'x-goog-api-key': apiKey },
    body: {
      contents: messages.map(({ role, content }) => ({
        role: role === 'assistant' ? 'model' : 'user',
        parts: [{ text: content }],
      })),
      generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS },
    },
    readText: geminiText,
  };
}

export async function generateReply({
  provider, messages, env = process.env, signal, fetchImpl = globalThis.fetch,
}) {
  const request = buildRequest(provider, textOnly(messages), env);
  const deadline = AbortSignal.timeout(TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    combined.throwIfAborted();
    const response = await fetchImpl(request.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...request.headers },
      body: JSON.stringify(request.body),
      signal: combined,
      redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 429) throw new ProviderError('RATE_LIMIT');
      if ([401, 403, 404].includes(response.status)) throw new ProviderError('CONFIG');
      throw new ProviderError('UPSTREAM');
    }
    return request.readText(await response.json());
  } catch (error) {
    if (combined.aborted) throw new ProviderError('TIMEOUT');
    if (error instanceof ProviderError) throw error;
    throw new ProviderError('UPSTREAM');
  }
}
