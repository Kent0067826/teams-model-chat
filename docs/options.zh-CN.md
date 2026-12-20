# 只打开 Teams，怎样向 Claude 或 Gemini 提问？

以下按 Microsoft Teams 工作或学校账号讨论。实际可用的应用和模型取决于所在地区及组织配置。

**想要一个像联系人一样的聊天对象，直接给机器人发私信。** 用户只需打开 Teams。部署者负责把机器人接入 Teams，并从获准的服务端调用模型。这里的 `personal` 指机器人与用户一对一聊天，和使用个人微软账号登录的 Teams Free 是两个概念。本项目面向单个 Microsoft Entra 租户。个人账号参见[个人版核对步骤与接入限制](personal.zh-CN.md)。[Teams 应用范围](https://learn.microsoft.com/en-us/microsoftteams/platform/reference/teams-developer-cli/app) · [上传自定义应用](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/apps/apps-upload)

## 按实际权限选路线

| 你现在能做什么 | 具体操作 | 适用条件 |
| --- | --- | --- |
| 想先试现成的第三方应用 | 在 Teams 商店搜索 WEARFITS 发布的 [PLAI](https://marketplace.microsoft.com/en-us/product/WA200011356)，检查是否允许添加。 | 厂商列出 Claude、Gemini、私聊和群聊 @提及，同时说明可能自动切换模型。试用前核实费用、数据处理方式和能否固定指定模型。若显示需要审批，由组织决定是否开通。 |
| 已能在 Teams 打开 Copilot Cowork，只想先用 Claude | 新建对话，查看模型选择器里有没有 Claude。有就直接选中提问。 | 取决于组织授权、所在地区和客户端功能。微软公布的 Cowork 模型列表中未列出 Gemini。[可用平台](https://learn.microsoft.com/en-us/microsoft-365/copilot/responsible-ai/copilot-cowork-application-card) · [模型列表](https://learn.microsoft.com/en-us/copilot/microsoft-365/cowork/cowork-models) |
| 需要在同一个聊天窗口切换 Claude 和 Gemini | 让部署者安装本仓库的 Teams 应用，在 Teams 中打开机器人私聊。 | 需要组织允许安装应用、运行后端，并授权相应模型 API。公开仓库只提供源代码。[Teams 自定义应用策略](https://learn.microsoft.com/en-us/microsoftteams/teams-custom-app-policies-and-settings) |
| 组织已开放 Copilot Studio | 创建智能体，按环境可用性选择 Anthropic 模型，发布到 Teams。需要 Gemini 时，可另外接入组织批准的调用工具。 | 管理员需同时允许外部模型及具体供应商。微软连接器目录中的 Google Gemini 项目由独立发布者提供，标为预览、Premium，需核实支持的模型和区域。[外部模型](https://learn.microsoft.com/en-us/microsoft-copilot-studio/authoring-select-external-response-model) · [发布到 Teams](https://learn.microsoft.com/en-us/microsoft-copilot-studio/publication-add-bot-to-microsoft-teams) · [Gemini 连接器](https://learn.microsoft.com/en-us/connectors/googlegemini/) |
| 只能用 Teams 中已获准的 Workflows | 选中一条消息，从「更多操作」运行提问流程，让 Flow bot 私信回复。也可为专用群聊设置自动触发。 | 要有可用的工作流、连接器与模型调用权限。模型调用可能需要额外许可，具体步骤见下文。[从消息运行流程](https://learn.microsoft.com/en-us/power-automate/trigger-flow-teams-message) |

如果 Teams 里只有普通聊天，既无法使用现成智能体或流程，也无法添加应用，需要管理员部署或开通其中一个入口。下面这段话可以用于申请试点。

> 希望试用一个只向指定用户开放的 Teams 私聊机器人。用户主动提问后，后台把问题和必要的对话上下文发给选定的 Claude 或 Gemini 服务。请确认可用的模型服务、允许处理的数据类型、预算和应用安装方式。无需授予读取全租户聊天记录的权限。

## 已经有一个聊天，想在里面问 AI

- **和某个人的现有私聊**。消息仍然发给对方。若只想自己收到 AI 回复，打开机器人私聊，或在获准分享该消息的前提下运行下方的手动流程。Microsoft Graph 可以订阅特定聊天的变化，但读取和发送分别需要授权。普通用户身份发言需要委托权限，Graph 的发送接口把应用权限 `Teamwork.Migrate.All` 用于迁移场景。[聊天变更通知](https://learn.microsoft.com/en-us/graph/teams-changenotifications-chatmessage) · [发送聊天消息](https://learn.microsoft.com/en-us/graph/api/chat-post-messages?view=graph-rest-1.0)
- **专用群聊**。本项目提供 `groupChat` 范围。在服务端开启 `ENABLE_GROUP_CHAT=true`，将机器人加入群聊，提问时从候选列表中 @提及机器人。群成员能看到回复。项目未实现频道，也未申请接收群中所有消息的资源特定同意（RSC）权限。[群聊和频道的消息权限](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/channel-messages-for-bots-and-agents)
- **个人微软账号**。[Microsoft Graph 的聊天发送接口](https://learn.microsoft.com/en-us/graph/api/chat-post-messages?view=graph-rest-1.0)不支持个人微软账号的委托权限，因此不能直接用该接口把 Teams Free 账号变成自动回复的联系人。

### 不自建机器人时的两个流程

[详细配置指南](workflows.zh-CN.md)包含触发器、HTTP 请求、回复收件人和错误处理。

1. **手动选消息，私下收答案**。在默认环境创建 `For a selected message` 流程，使用选中消息的纯文本，请调用者选择模型，经批准的接口返回后执行 `Post a message in a chat or channel`。选择 `Flow bot` → `Chat with Flow bot`，收件人填发起流程的人，避免误发给原消息作者。管理员需要开放 Power Automate Actions 和 Workflows。[手动触发与身份字段](https://learn.microsoft.com/en-us/power-automate/trigger-flow-teams-message) · [向个人发送](https://learn.microsoft.com/en-us/power-automate/teams/send-a-message-in-teams)
2. **指定群聊，自动回复**。在连接器能选择该群聊时，用 `When a new message is added to a chat or channel` 指定目标。只接受允许的用户发出的、带约定前缀的提问，过滤机器人和重复消息，再调用模型并将结果发回该群。名称相近的 `When a new chat message is added` 会覆盖连接账号参与的任意聊天，范围更广。[Teams 触发器和限制](https://learn.microsoft.com/en-us/connectors/teams/)

## 官方集成的方向

Anthropic 的 Claude Tag 页面仍提供 Teams 候补登记。Claude 和 Gemini Enterprise 都有在各自产品里访问 Microsoft 365 的连接器。连接器允许从模型产品操作 Teams 数据，单独配置它们不会在 Teams 通讯录里生成可私聊的机器人。[Claude Tag](https://claude.com/product/tag) · [Claude 的 Microsoft 365 连接器](https://support.claude.com/en/articles/15183774-connect-to-microsoft-365) · [Gemini Enterprise 的 Microsoft 365 连接器](https://docs.cloud.google.com/gemini/enterprise/docs/connectors/ms-365)
