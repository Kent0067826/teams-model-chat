# Teams Model Chat

## 学校或个人 Teams 自聊 · Gemini 网页助手

[下载 Edge 扩展 0.3.1](https://github.com/Kent0067826/teams-model-chat/releases/download/edge-v0.3.1/Teams-Gemini-Edge-0.3.1.zip) · [安装步骤与模式选择](edge-relay/README.txt) · [测试记录](docs/edge-checks.zh-CN.md) · [扩展源码](edge-relay)

**只需一台电脑安装扩展。** 在这台电脑的 Edge 里打开 Teams 本人自聊和空白的 Gemini 对话，选择正确的账号并启动。其他设备只要登录同一个 Teams 账号，打开同一个自聊即可。不需要模型 API 密钥、ChatGPT 或公网服务器。浏览器重启后需要重新绑定。使用模型 API 的独立机器人见下方。

| 操作 | 效果 |
| --- | --- |
| 启动前勾选「全部新消息 · 无需前缀」 | 直接发文字、截图或图文。每条回复以【Gemini】开头。发「停止转发」即可停用。 |
| 保留默认的前缀模式，发送「Gemini，解释一下光年」 | 提交文字问题。默认每轮优先选 Neon，保留网页已有的思考等级。 |
| 发送「Gemini，请读图」并在同一条消息粘贴截图 | 将正文和 1 至 3 张内嵌图片发到选中的 Gemini 网页。 |
| 点击「允许只发图」后仅发送一张图片 | 本次运行中，新发的纯图片消息也会提交。普通带图笔记仍需 Gemini 前缀。 |
| 让 Gemini 写长文 | 回发基础富文本。超过单条预算时按完整段落分条，遇到无法核实的内容会暂停。 |

**免前缀模式会把日常笔记一起发给 Google。** 本次绑定只处理启动后本人自聊里的新消息，支持普通文字和每条最多 3 张内嵌图片。请勿发送受限信息。文件卡片、转发、引用和旧消息编辑不在支持范围内。

**验证范围**　0.3.1 在学校版 Teams 自聊中连续完成三轮实际测试，包含图文长回复、无需前缀的上下文追问和纯图片算式。三轮都由扩展选择 Neon、提交并回发，各收到一条回复。界面变化、登录过期、电脑休眠或标签页被丢弃都可能中断工作。[Edge 本地加载](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading) · [扩展后台的生命周期](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)

请确认账号和组织允许这种使用方式。只有本人自聊和专用 Gemini 会话适用。网页仍按自身订阅及限额处理问题。扩展不操作 Claude 网页，[Anthropic 个人版条款](https://www.anthropic.com/legal/consumer-terms)限制未经明确许可的自动访问。[Google 服务条款](https://policies.google.com/terms)也适用。重建扩展包可运行 `pnpm run package:edge`。

## 组织版 Teams · 使用模型 API 的独立机器人

在 Microsoft Teams 里打开 **Model Chat**，像给联系人发消息一样向 Claude 或 Gemini 提问。也可以把机器人加到专用群聊，用 @提及 发问。部署完成后，提问者只需要 Teams。

**组织版当前状态**　机器人面向单个 Microsoft Entra 组织。仓库包含可运行的服务端、Teams 应用打包工具和中文研究笔记。已用模拟模型及 Teams SDK 做本地测试，尚未在真实租户中完成机器人模型对话。仓库本身不提供在线服务、模型额度或登录凭据。

## 先选一种用法

| 希望怎么用 | 从哪里开始 |
| --- | --- |
| 想用学校账号给个人号发消息，由个人号自动回复 | 先看[个人版 Teams 核对步骤与接口限制](docs/personal.zh-CN.md)，分别测试外部聊天和模型接入 |
| 只能使用学校或单位允许的应用 | 看[现成应用与权限对照](docs/options.zh-CN.md)，先检查商店里的 PLAI 和 Microsoft Cowork |
| 选中一条消息让 AI 私信回复，或让固定群聊里的关键词触发回答 | 看[Teams Workflows 操作指南](docs/workflows.zh-CN.md)，需要获准的模型接口和流程权限 |
| 在一个固定聊天窗口随时切换模型、连续追问 | 按下文部署机器人，限制为指定用户使用 |

机器人有独立的聊天窗口。给真实联系人发的私信仍会发给那个人。应用中的 `personal` 表示与机器人的一对一对话，本项目要求使用工作或学校账号。[Teams 机器人交互方式](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/design/bots)

## 部署后怎样聊天

逐条发送以下消息，观察回复开头的服务商名称。

```text
/claude 请用一个生活中的例子解释递归
再短一点，控制在三句话内
/gemini 请用一个生活中的例子解释递归
/claude 把你刚才的例子改成伪代码
/reset
```

- `/claude` 和 `/gemini` 选择后续提问使用的服务，可单独发送。两边各自保留上下文，切换不会把上一家的对话发给另一家。指定的服务不可用时会提示失败。
- `/help` 查看已配置的服务。若客户端拦截斜杠，可以单独发送 `claude`、`gemini`、`help`、`whoami` 或 `reset`，再发问题。
- 群聊默认关闭。开启后，每次提问都要从 Teams 提及列表中选中机器人，例如 `@Model Chat /gemini 解释递归`。群成员可以看到提问和答案。

## 先在本地试用

使用 Node.js 24 和 pnpm 11。演示脚本只用 Node.js，使用模拟回答，不联网也不计费。

```sh
git clone https://github.com/Kent0067826/teams-model-chat.git
cd teams-model-chat
node scripts/demo.mjs
```

安装依赖并测试模型请求格式、消息授权、会话隔离、回发和 ZIP 内容。

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
```

## 部署者指南

### 1. 确认组织权限

在 Teams 的 **应用 → 管理应用 → 上传应用** 检查可用选项。如果只有 **Submit an app to your org**，请让管理员审核应用。确认组织允许将问题发送到对应的外部模型，并准备可长期运行 Node.js 的主机。主机可以与日常使用 Teams 的设备分开。[上传应用](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/apps/apps-upload) · [自定义应用策略](https://learn.microsoft.com/en-us/microsoftteams/teams-custom-app-policies-and-settings)

在部署环境安装 [Teams Developer CLI](https://learn.microsoft.com/en-us/microsoftteams/platform/teams-sdk/get-started/quickstart-register)，登录目标工作或学校账号。

```sh
npm install -g @microsoft/teams.cli
teams login
teams status
```

### 2. 注册一个应用

已有机器人时直接使用对应的注册值。新建时从以下两种方式中选一种。在受保护、没有现存 `.env` 的项目目录运行。CLI 会把 `CLIENT_ID`、`CLIENT_SECRET`、`TENANT_ID` 写入 `.env`。另行保存输出中的 Teams 应用 ID，后续命令用它替换 `<teamsAppId>`。[注册、通信模式及更新参数](https://learn.microsoft.com/en-us/microsoftteams/platform/reference/teams-developer-cli/app)

**长期运行用 HTTPS**　把示例域名替换为获准使用的域名。配置 TLS 反向代理，将 `POST /api/messages` 转到本服务的同一路径，默认端口 `3978`。保留 Authorization 请求头，供 Teams SDK 验证签名。

```sh
teams app create --name "Model Chat" --teams-managed --sign-in-audience myOrg --endpoint https://bot.example.org/api/messages --env .env
```

**开发测试可试 Socket 模式**　需要对应 Entra 应用所有者权限。检查返回的 `socketMode` 是否为 `true`，确认后设置 `TEAMS_TRANSPORT=socket`。

```sh
teams app create --name "Model Chat" --teams-managed --sign-in-audience myOrg --messaging-mode socket --env .env
teams app get <teamsAppId> --json
```

若 Socket 启用失败，应用可能已创建。沿用原 ID，配置 HTTPS 入口后执行 `teams app update <teamsAppId> --messaging-mode http --endpoint https://bot.example.org/api/messages` 并设 `TEAMS_TRANSPORT=http`。

### 3. 先验证 Teams 回信

1. 仅私聊可执行 `teams app update <teamsAppId> --scopes personal`。需要群聊时使用 `--scopes personal,groupChat`，并在服务器设置 `ENABLE_GROUP_CHAT=true`。
2. 对照 [.env.example](.env.example) 补充变量，保留 CLI 已写入的三项。先留空 `ALLOWED_USER_IDS` 和模型密钥，执行 `pnpm start`。将服务保持运行。
3. 使用注册时返回的安装链接，或通过管理员批准的应用包安装。打开与机器人的私聊，发送 `/whoami`。收到自己的 Entra 用户对象 ID 即可确认消息往返，此步不调用模型。
4. 将获准用户的对象 ID 写入 `ALLOWED_USER_IDS`，多人用英文逗号分隔。留空时任何人都不能调用模型。

**需要自定义安装包时**，将 `BOT_APP_ID` 设为 `CLIENT_ID`，`TEAMS_APP_ID` 填注册时得到的 Teams 应用 ID。填入实际的 `APP_DEVELOPER_NAME`，以及官网、隐私政策、使用条款对应的三个 HTTPS 地址。运行 `pnpm run package:teams`。提交 `dist/teams-model-chat.zip`，其中只有清单和两张图标。包声明私聊和群聊两个范围，群聊仍需服务端启用。更新已发布的包时递增[清单](appPackage/manifest.template.json)中的 `version`。

### 4. 接入模型并验收

在服务端的密钥管理器或受保护的本地环境中配置至少一行所需的密钥。模型名称可按账号可用性更改。

| 服务 | 密钥变量 | 模型变量与默认值 |
| --- | --- | --- |
| [Anthropic Messages](https://platform.claude.com/docs/en/api/messages/create) | `ANTHROPIC_API_KEY` | `CLAUDE_MODEL` · [claude-haiku-5-5](https://platform.claude.com/docs/en/models/overview) |
| [Google generateContent](https://ai.google.dev/api/generate-content) | `GEMINI_API_KEY` | `GEMINI_MODEL` · [gemini-3.5-flash-lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite) |

可将 `DEFAULT_PROVIDER` 设置为 `claude` 或 `gemini`。留空时优先使用已配置的 Claude，其次是 Gemini。重启服务，先发 `/help` 检查配置，再分别发 `/claude 请回答 2+3` 和 `/gemini 请回答 3+4`。只有收到对应服务的正常回答，才说明真实模型调用成功。请核对 [Claude 计费](https://platform.claude.com/docs/en/about-claude/pricing) 和 [Gemini 计费](https://ai.google.dev/gemini-api/docs/pricing)。

## 数据和运行边界

- 只处理文本。模型收到本次问题和该用户在该聊天中向同一服务发出的最近 5 轮问答。代码不附加 Teams 身份字段，也不下载附件。正文中主动写入的个人信息仍会随问题发送。
- 会话仅存在服务内存中，空闲 30 分钟后失效，最多保留 256 个。`/reset` 清除本聊天中本人两个模型的本地上下文，恢复默认选择。Teams 记录和服务商保存的数据仍受各自保留策略约束。
- 每条消息最多 6000 个字符，每名用户跨聊天每分钟最多请求 10 次。服务先确认收到 Teams 消息，再异步回发。单进程在内存中排队并去重，重启会丢失会话和未完成工作。多实例部署前需配置共享状态与持久队列。
- 请勿把真实密钥写进 Teams、安装包、公开仓库或共享同步目录。生产部署还应配置预算、访问审查和不记录问答正文的监控。
