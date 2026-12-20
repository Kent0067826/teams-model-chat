# 用 Teams Workflows 向 Claude 或 Gemini 提问

这两种流程都只发送本次问题，适合单轮问答。**优先选消息、私下收答案**，这样可以自己决定把哪一句交给哪个模型。想在一个固定群聊里按发送键就触发，可用关键词方案。需要连续追问时，参见[私聊机器人](../README.md)。

## 先确认能调用模型

从 Teams 的 **Workflows → Build from scratch（从头开始）** 查看 Teams 触发器。如果精简动作列表里找不到通用 `HTTP`，从更多操作进入完整 Power Automate 设计器，或由有权限的流程作者配置。Teams 连接器中的 Graph 请求动作只能访问指定的 Microsoft Graph 路径。要调用下面的外部 API，需要组织允许的通用 HTTP 动作或相应的受管连接器。[创建流程](https://learn.microsoft.com/en-us/power-automate/teams/teams-app-create) · [Teams 连接器限制](https://learn.microsoft.com/en-us/connectors/teams/)

- **许可与费用**。通用 HTTP 通常需要 Premium 权益。使用高级连接器时，即时流程通常要求每位运行者有合适的许可，自动流程通常看所有者，也可由流程级许可覆盖。另需确认服务商 API 的模型权限、余额、配额和费用。先用固定文本做回信测试，确认收件人后再接 API。[许可说明](https://learn.microsoft.com/en-us/power-platform/admin/power-automate-licensing/faqs) · [Claude 价格](https://platform.claude.com/docs/en/about-claude/pricing) · [Gemini 价格](https://ai.google.dev/gemini-api/docs/pricing)
- **密钥与数据**。由流程作者通过受管连接或 Azure Key Vault 取密钥，给取密钥、HTTP 和处理问答的步骤开启可用的「安全输入 / 安全输出」。密钥只放在对应请求头，勿写入聊天、URL、流程定义或仓库。只将获准发送至相应供应商的文字交给模型。[保护流程数据](https://learn.microsoft.com/en-us/power-automate/guidance/coding-guidelines/use-secure-inputs-outputs-triggers)

## 方案一 · 自己选一句，Flow bot 私信回答

1. 在组织默认环境建即时流程，选 Teams 的 `For a selected message`。也可从消息的 **… → More actions → Create new action** 进入。需要管理员允许 Power Automate Actions 和 Workflows。
2. 用触发器的可选输入卡片提供 `Claude` / `Gemini` 单选项。仅当原消息发送者 ID 与操作发起人 ID 一致时，取消息的纯文本。遇到他人的消息、转发、引用或附件时，改用卡片里主动填写的问题，留空则停止。用 `Compose`（撰写）保存最终问题，将动作命名为 `Prompt`。
3. 按选择进入对应的 API 分支，未识别的选项停止。回复用 `Post a message in a chat or channel` → `Flow bot` → `Chat with Flow bot`。收件人选**操作发起人**，若只有 `Originating user ID`，用 `Get user profile (V2)` 查询其 UPN。查询失败就停止。
4. 保存后，在自己的消息上从「更多操作」运行流程。回答出现在与 Flow bot 的独立私聊中。原对话中的成员看得到原消息。

[选中消息与发起人字段](https://learn.microsoft.com/en-us/power-automate/trigger-flow-teams-message) · [查询用户](https://learn.microsoft.com/en-us/connectors/office365users/) · [私信动作](https://learn.microsoft.com/en-us/power-automate/teams/send-a-message-in-teams)

## 方案二 · 在指定群聊发关键词

1. 在 **Teams → Keywords are mentioned in a conversation**（连接器文档称 `When keywords are mentioned`）选择 `Group chat`，指定一个专用群聊。该入口提供频道和群聊选项。设置单个英文关键词 `askai`，使用 `askai claude 解释递归` 或 `askai gemini 解释递归`。群成员能看到问题。
2. 触发器可能匹配发送者等元数据。调用模型前再次核对群聊 ID、发信人的用户 ID 白名单和纯文本开头的完整前缀 `askai claude ` 或 `askai gemini `。排除应用消息、引用、转发和附件。按群聊 ID 与消息 ID 去重，去掉前缀并去除首尾空白，空问题停止，剩余文本放入 `Prompt`。只走匹配的一个分支。
3. 默认用 Flow bot 私信发问人。确需群内共享时选择 `Group chat` 和同一群聊，回复带模型名并避免触发关键词。若看到 `A new message is sent in a chat`，先检查范围，通用新聊天消息触发器会覆盖连接账号参与的所有聊天。

[关键词和消息触发器](https://learn.microsoft.com/en-us/connectors/teams/) · [向群聊发消息](https://learn.microsoft.com/en-us/power-automate/teams/send-a-message-in-teams)

## 两种流程共用的 HTTP 分支

以下 JSON 展示请求结构。实际运行时，将下方对应表达式整个放进 HTTP 的 **Body → fx**。`Prompt` 是前面撰写动作的内部名称。用对象属性传入问题，双引号和换行由平台序列化，避免用字符串拼接 JSON。[对象与数组函数](https://learn.microsoft.com/en-us/azure/logic-apps/workflow-definition-language-functions-reference) · [Power Automate 表达式](https://learn.microsoft.com/en-us/power-automate/expression-cookbook)

### Claude

```http
POST https://api.anthropic.com/v1/messages
Content-Type: application/json
anthropic-version: 2023-06-01
x-api-key: <取自密钥库的 Anthropic API 密钥>
```

```json
{
  "model": "claude-haiku-5-5",
  "max_tokens": 2048,
  "messages": [{"role": "user", "content": "解释递归"}]
}
```

```text
setProperty(
  json('{"model":"claude-haiku-5-5","max_tokens":2048}'),
  'messages',
  array(setProperty(json('{"role":"user"}'), 'content', outputs('Prompt')))
)
```

将请求命名为 `Claude_HTTP`。对 `body('Claude_HTTP')?['content']` 使用「筛选数组」，只留 `type` 为 `text` 且 `text` 非空的块。若 `stop_reason` 为 `refusal`，走无答案分支。[Messages API](https://platform.claude.com/docs/en/api/http/messages/create) · [版本](https://platform.claude.com/docs/en/api/versioning)

### Gemini

```http
POST https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent
Content-Type: application/json
x-goog-api-key: <取自密钥库的 Gemini API 密钥>
```

```json
{
  "contents": [{"role": "user", "parts": [{"text": "解释递归"}]}],
  "generationConfig": {"maxOutputTokens": 2048}
}
```

```text
setProperty(
  json('{"generationConfig":{"maxOutputTokens":2048}}'),
  'contents',
  array(setProperty(
    json('{"role":"user"}'),
    'parts',
    array(setProperty(json('{}'), 'text', outputs('Prompt')))
  ))
)
```

将请求命名为 `Gemini_HTTP`。确认没有 `promptFeedback.blockReason`，且首个候选的 `finishReason` 为 `STOP` 或 `MAX_TOKENS`。筛选 `body('Gemini_HTTP')?['candidates']?[0]?['content']?['parts']`，只留 `text` 非空且 `thought` 不为 `true` 的部分。[生成内容](https://ai.google.dev/api/generate-content) · [API 密钥](https://ai.google.dev/gemini-api/docs/api-key) · [模型](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite)

## 回信和异常处理

- 先判空，再用「选择」的文本模式提取 `item()?['text']`，用「联接」按原顺序合并。发回 Teams 前对富文本中的 `&`、`<`、`>` 做 HTML 转义。超出输出上限时注明答案已截断。没有候选、被拦截或筛完为空时，只回「没有可显示的回答，请换个问法」。[数据操作](https://learn.microsoft.com/en-us/power-automate/data-operations)
- 将模型调用和解析放进一个作用域，添加「运行后」失败和超时分支。401/403 提示检查授权，429 提示稍后重试或检查额度，超时和 5xx 提示服务暂时不可用。限制自动重试次数，避免重复计费。只回简短提示，保留密钥、原始报错及响应详情在受保护的流程内。[错误处理](https://learn.microsoft.com/en-us/power-automate/guidance/coding-guidelines/error-handling)
