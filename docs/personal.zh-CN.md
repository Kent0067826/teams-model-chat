# 个人版 Teams 能当 Claude 或 Gemini 联系人吗？

**用同一个个人账号在两台设备上自聊**，可试[本机 Edge 扩展](../edge-relay/README.txt)。它通过界面操作本人自聊和 Gemini 网页，不依赖 Teams Graph 接口。它没有启用与其他账号之间的消息转发。

用学校账号向自己的个人号发消息，取决于组织的外部聊天策略。让个人号通过官方接口自动读取消息、调用模型并回信，还有独立的接口限制。

以下是按微软公开资料整理的核对步骤。它们不代表任何具体账号已经通过测试。

## 在客户端逐项验证

| 测什么 | 在哪里看 | 哪些结果有意义 |
| --- | --- | --- |
| 给自己发消息 | 在个人账号打开名字后标有「你」的会话，发一句无敏感信息的测试文字，再切走并返回 | 能看到已发消息只表明自聊可用。该窗口不会自动连接本项目的服务器。 |
| 添加现成应用 | 查看输入框旁的「+」和消息的「…」。如有现成的纯个人版群聊，可在确认允许操作的群中另看「操作和应用」目录 | 区分自聊和群聊。微软曾在[个人版更新说明](https://support.microsoft.com/en-us/teams/personal/get-started/what-s-new-in-microsoft-teams-personal)中列出天气、维基百科等应用。某个会话没有应用入口，不能据此推断所有场景都没有。 |
| 验证模型 | 打开个人版 Copilot，查看进入的是订阅介绍还是可输入的对话，再检查能否明确选择模型 | [个人版 Copilot 说明](https://support.microsoft.com/en-gb/teams/personal/premium-copilot/chat-with-copilot-teams-personal)列出订阅要求。能打开 Copilot 不代表可以选 Claude 或 Gemini。不要只根据模型自报的名字判断。 |
| 个人号查找学校号 | 在个人版点新建聊天，输入自己的学校邮箱，等待完整匹配 | [组织可以禁止外部个人账号先发起联系](https://learn.microsoft.com/en-us/microsoftteams/trusted-organizations-external-meetings-chat)。搜不到时再看反方向。 |
| 学校号查找个人号 | 在学校版新建聊天，用自己的个人邮箱查找，区分已存在的外部联系人和「邀请加入」 | [微软的外部聊天说明](https://support.microsoft.com/en-us/teams/chat/add-or-invite-people-outside-your-org-to-a-chat-in-microsoft-teams)指出，邀请可能发出邮件。只验证可搜索性时，停在搜索结果即可。 |
| 两端收发文字 | 仅在允许外部聊天、双方均为自己且已核对账号后，用一条无敏感内容的消息测试。若收端出现聊天请求，先看清发起人和接受的影响 | 以收端实际看到同一条消息为准。需要验证双向时，再从收端回一条不同的文字。测试请勿包含学校材料、他人消息或任何密钥。 |

## 为什么不把个人号当成自动回复服务？

- **外部聊天**。微软说明组织用户与 Teams Free 用户之间的外部聊天不支持在会话中使用应用或选项卡。即使两边能互发文字，也不能据此把聊天机器人加进该对话。[外部用户的聊天能力](https://support.microsoft.com/en-us/teams/chat/add-or-invite-people-outside-your-org-to-a-chat-in-microsoft-teams) · [个人版与组织账号的功能差异](https://support.microsoft.com/en-au/teams/personal/chat/why-are-some-features-not-available-in-chat-in-microsoft-teams-personal)
- **Microsoft Graph**。Teams [列出聊天消息](https://learn.microsoft.com/en-us/graph/api/chat-list-messages?view=graph-rest-1.0)和[发送聊天消息](https://learn.microsoft.com/en-us/graph/api/chat-post-messages?view=graph-rest-1.0)两个接口都将个人 Microsoft 账号的委托权限列为不支持。用个人账号登录无法通过这对接口实现自动问答。
- **Power Automate 云端流程**。微软要求使用工作或学校账号登录。要试[选中消息后由 Flow bot 私信回复](workflows.zh-CN.md)，应先在组织允许的内部聊天里检查触发器、连接器和许可。[登录规则](https://learn.microsoft.com/en-us/power-automate/frequently-asked-questions) · [创建云端流程的账号要求](https://learn.microsoft.com/en-us/power-automate/sign-up-sign-in)

## 想像给联系人发消息一样使用两个模型

让组织部署一个有独立身份的[私聊机器人](../README.md)，或使用组织已批准的[现成应用](options.zh-CN.md)。清单里的 `personal` 指与机器人的一对一聊天范围。此项目验证 Entra 租户和用户对象 ID，面向组织账号，不会登录个人号或读取两个账号之间的聊天。
