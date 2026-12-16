# 分级决策提醒助手（Triage Agent）

基于 HarmonyOS NEXT / ArkUI / Stage 模型开发的期末综合大作业项目。应用对批量消息执行 L0/L1/L2 自动分诊：L0 静默归档，L1 自动归纳，只有 L2 紧急、冲突或需拍板事项进入待决策中心，并联动系统通知与桌面服务卡片。

## 核心能力

- 内置 20 条样例、文本粘贴与 JSON 批量导入。
- 本地确定性规则：去重、中文时间/截止解析、同一事项时间与地点冲突检测。
- LLM Agent：自然语言指令、OpenAI 兼容接口、结构化 JSON 校验、工具白名单和追问。
- 系统能力：Notification Kit 通知授权/发布/取消，Form Kit 桌面服务卡片。
- 待决策中心：展示原话、冲突说明、建议选项与“采纳建议 / 暂缓 / 已处理”。
- Preferences 持久化：规则、消息、分诊结果、处理状态、模型端点与模型名；API Key 不落盘。
- 异常降级：未配置 LLM、请求异常、HTTP 错误、非法 JSON 时自动使用本地规则。

## 数据源

当前 MVP 已实现的数据入口：

1. `entry/src/main/resources/rawfile/sample_messages.json` 内置样例；
2. 用户主动粘贴的文本；
3. 用户主动导入的 JSON；
4. 本地默认规则与用户自定义规则。

用户配置的 OpenAI 兼容 LLM HTTPS 接口用于对已导入消息做摘要与建议增强，不是外部聊天数据源。

平台边界：

- **飞书机器人接入条件可落地**：机器人需被加入会话并由管理员授权，由服务端或本地桥接器接收授权范围内的消息，再转换为统一 JSON；不把 App Secret 写入鸿蒙客户端。该能力属于 P7 可选扩展。
- **微信个人聊天不能直接读取**：没有面向普通第三方应用读取个人聊天或群聊记录的公开 API，本项目不读取、不抓取、不通过无障碍或通知监听绕过。
- **其他社交平台和其他应用通知不能通用读取**：只能使用平台明确开放的官方接口，或由用户主动复制、分享、导入。

完整能力矩阵和落地条件见 [数据源可行性与平台边界](docs/数据源可行性与平台边界.md)。

## 开发与验证环境

- DevEco Studio 26.0
- HarmonyOS SDK API 26
- 工程兼容版本：HarmonyOS 5.0.0(12)
- 已验证设备：DevEco Studio 自带 HarmonyOS 7.0.0(26.0.0) Mate 90 Pro 模拟器

## 常用命令

```powershell
# P0–P5 核心测试
npm run test:p5

# P0–P6 最终回归
npm run test:p6

# 构建 HAP
$env:DEVECO_SDK_HOME='D:\deveco studio\sdk'
$env:NODE_HOME='D:\deveco studio\tools\node'
& 'D:\deveco studio\tools\hvigor\bin\hvigorw.bat' assembleHap --mode module -p product=default -p module=entry@default -p buildMode=debug --no-daemon
```

也可直接用 DevEco Studio 打开项目根目录，在 Run/Debug Configurations 中选择 `entry` 并运行到模拟器或真机。

## 文档

- [需求文档](docs/需求文档-分级决策提醒助手.md)
- [阶段性实现目标与验收标准](docs/阶段性实现目标与验收标准.md)
- [选题论证](docs/选题论证.md)
- [数据源可行性与平台边界](docs/数据源可行性与平台边界.md)
- [技术实现说明](docs/技术实现说明.md)
- [测试与验证](docs/测试与验证.md)
- [发布准备](docs/发布准备.md)

## 阶段性提交

项目按阶段开发，每阶段测试通过后提交 Git：

- P0：工程与数据契约 `8da7b11`
- P1：本地规则引擎 `f3a2168`
- P2：ArkUI 与状态管理 `814b20a`
- P3：LLM Agent 与工具链 `d225771`
- P4：系统通知与服务卡片 `81ccba3`
- P5：本地持久化与恢复 `edfd969`
- DevEco 运行态回归修复：`712b5cb`、`e86dce8`

