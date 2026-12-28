# Antigravity Desktop × OpenCode Go

在 **Google Antigravity 桌面端** 里直接使用 **OpenCode Go** 的模型：不安装 Antigravity CLI，不运行第三方网关，不修改应用本体，只写它原生的 `gateway` 配置。

> 非官方方案。Antigravity 的 `gateway` 块原本是给 Enterprise Gateway 用的，个人账号使用属于未文档化用法；Google 或 OpenCode 后续更新都可能让它失效。已在 **Antigravity 2.43.1（Windows）** 上验证通过。

## 它解决什么问题

新版 Antigravity 桌面端的个人 Gemini API Key（BYOK）只支持 Gemini 模型，而且只能连 Google 官方端点；界面里没有“OpenAI 兼容地址 / 自定义模型供应商”的选项。

但 Antigravity 桌面端（2.30+）会从 `~/.gemini/config/config.json` 读取一个 `gateway` 块：

```json
{
  "gateway": {
    "enabled": true,
    "url": "https://opencode.ai/inference/go",
    "apiKey": "<OpenCode Go API key>",
    "wireProtocol": "openai",
    "customHeaders": {
      "x-opencode-session": "ses_antigravity_desktop_opencode_go"
    }
  },
  "models": {
    "defaultModelId": "deepseek-v4.1-flash",
    "list": [{ "modelId": "deepseek-v4.1-flash" }]
  }
}
```

启用后，桌面端：

- 不再要求 Google 登录，也不向 Google 发送推理请求；
- 用 `Authorization: Bearer <apiKey>` 请求 `<gateway.url>/v1/models` 和 `<gateway.url>/v1/chat/completions`；
- 支持 `gateway.customHeaders`，所以可以把 OpenCode Go 强制要求的 `x-opencode-session` 头一起发给服务端。

OpenCode Go 正好原生支持这些 OpenAI 兼容路径，所以 **App 可以直接连它**，中间不需要任何代理或协议转换。仓库里的脚本只是把配置正确地写进去，并帮你处理模型目录与限制。

## 已验证

- Antigravity 2.43.1 桌面端以网关模式启动，日志显示 `Resolving models from Tier 1 (Inline models.list)`；
- 在 Antigravity 界面内用 `deepseek-v4.1-flash` 发起对话成功收到回复；
- 白名单内 28 个模型逐个请求 OpenCode Go `/v1/chat/completions`，28/28 返回 HTTP 200；
- 启动日志无 32 模型上限警告，也无 4096 token 输出截断警告。

以上验证时间为 2026-12-28，模型目录以后可能变化。

## 环境要求

- Antigravity 桌面端（测试版本 2.43.1；网关配置需要 2.30+）；
- Node.js 18+（脚本不需要 npm 依赖）；
- 可用的 OpenCode Go 订阅，并且满足以下任一条件：
  - 已登录 OpenCode（脚本自动读取 OpenCode 的 `auth.json` 里的 `opencode-go` key）；
  - 或通过环境变量 `OPENCODE_GO_API_KEY` 提供；
  - 或用 `--auth <file>` 指定 auth 文件。

脚本会按以下顺序寻找 auth 文件：`$XDG_DATA_HOME/opencode/auth.json`（或 `~/.local/share/opencode/auth.json`）、macOS 的 `~/Library/Application Support/opencode/auth.json`、Windows 的 `%APPDATA%\opencode\auth.json` 与 `%LOCALAPPDATA%\opencode\auth.json`。找不到时才回退到 `OPENCODE_GO_API_KEY`。

## 快速开始

```bash
git clone https://github.com/sinply/antigravity-opencode-go.git
cd antigravity-opencode-go

# 先看看会选哪些模型、默认模型是什么（不写文件）
node scripts/setup.mjs --dry-run

# 写入 Antigravity 网关配置（会自动备份现有 config.json）
node scripts/setup.mjs

# 完全退出 Antigravity 再重新打开。Windows 可以用：
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/restart-antigravity.ps1

# 可选：真实调用白名单内全部模型，确认可达（会消耗少量 OpenCode Go 额度）
node scripts/smoke-test.mjs
```

再次提醒：Antigravity **只在启动时**读取网关配置，改完后必须完整退出再打开。macOS / Linux 直接手动退出并重开 App 即可。

脚本会把配置写到 `~/.gemini/config/config.json`，并在第一次覆盖前保存一份备份。默认模型是 `deepseek-v4.1-flash`，模型列表来自 [`profiles/curated.json`](profiles/curated.json)。

## 默认模型列表（28 个）

默认 profile 是 `curated-28`，只保留实际可用于 Antigravity 聊天/Agent 的模型：

| 分组 | 模型 |
| --- | --- |
| DeepSeek | `deepseek-v4.1-flash`、`deepseek-v4-pro`、`deepseek-v4.1-flash-fast` |
| 智谱 GLM | `glm-5.3`、`glm-5.3-flash`、`glm-5.4`、`glm-5.3-fast` |
| Kimi | `kimi-k3`、`kimi-k3.1-pro`、`kimi-k3.1-pro-fast`、`kimi-k3.2-flash` |
| 小米 MiMo | `mimo-v2.6-flash`、`mimo-v2.6-pro` |
| MiniMax | `minimax-m3`、`minimax-m3.1-flash`、`minimax-m4` |
| Qwen | `qwen3.8-max`、`qwen3.8-flash`、`qwen3.7-plus`、`qwen4-max` |
| 腾讯混元 / 美团 / 阶跃 | `hy4`、`hy4-flash`、`longcat-2.5`、`step-5` |
| GPT | `gpt-5.6-luna`、`gpt-6-luna` |
| Claude | `claude-haiku-5-5` |
| Gemini | `gemini-4-argon` |

### 为什么不是“OpenCode Go 全部模型”

截至验证日，OpenCode Go 返回 42 个模型：34 个 `chat`、5 个 `decision`、3 个 `embedding`。这个方案有两个硬约束：

1. **Antigravity 自定义模型上限为 32 个**。内置目录之外的模型最多接受 32 个，超出部分会被跳过（日志：`N custom gateway model(s) exceeded the maximum placeholder limit (32)`）。所以 `setup.mjs` 会明确使用白名单，并把列表裁剪到 32 个以内；`--all-chat` 也会在 32 个处截断并打印被丢弃的模型。
2. **只有 `chat` 类型模型适合聊天界面**。`embedding` 模型不能对话；`decision` 模型走的是专用决策 API，走 Chat Completions 会返回 `Model does not support this protocol`（`gemini-decision-1/2` 即如此），部分还受地区限制（`gpt-6-luna-decision` 在部分地区返回 403）。所以默认 profile 不包含这些模型。

你完全可以按自己的使用地区/口味换白名单：

```bash
# 按 OpenCode Go 返回顺序取所有 type=chat 模型，最多 32 个
node scripts/setup.mjs --all-chat

# 用自己的白名单（JSON 数组，或 { "models": [...], "defaultModelId": "..." }）
node scripts/setup.mjs --allow profiles/my-models.json

# 单独换默认模型（必须在选中的列表里）
node scripts/setup.mjs --default glm-5.4

# 不写 maxTokens / maxOutputTokens（不推荐：可能出现 4096 token 输出截断）
node scripts/setup.mjs --no-limits
```

### 上下文窗口与输出上限

Antigravity 对“不认识的模型家族”默认只给 4096 token 输出，并提示：

> `"xxx" is not a recognized model family, so its output is capped at 4096 tokens ... set models.list[].maxOutputTokens`

脚本默认从 OpenCode Go 的 `/v1/models` 元数据里读取每个模型的窗口并写入：

- `maxTokens`：`limit.input`，没有时回退到 `limit.context`；
- `maxOutputTokens`：`limit.output`；
- `displayName`：模型的可读名称。

模型目录再变化时重新运行 `node scripts/setup.mjs` 即可刷新名称和限制。

## 常用选项

```text
node scripts/setup.mjs [options]

  --dry-run              只拉取并校验，不写文件
  --print-redacted       额外打印脱敏后的最终配置（apiKey 显示为 <redacted>）
  --all-chat             选择全部 type=chat 模型（最多 32 个）
  --allow <file.json>    自定义白名单
  --default <modelId>    默认模型，默认 deepseek-v4.1-flash（或 profile 里的默认值）
  --base-url <url>       OpenCode Go 基础地址，默认 https://opencode.ai/inference/go
  --session-id <value>   固定 x-opencode-session 头的值
  --no-limits            不写 maxTokens / maxOutputTokens
  --catalog <file.json>  使用已保存的 /v1/models 响应作离线元数据
  --auth <file.json>     指定 OpenCode auth.json
  --config <file.json>   指定 Antigravity 配置文件路径
  --restore <backup>     恢复指定备份后退出（不需要 API key）
  -h, --help             帮助
```

脚本会保留现有 `config.json` 里的其他字段（插件、userSettings 等），只替换/合并 `gateway` 与 `models` 两段；已有的自定义 `gateway.customHeaders` 会保留，并写入 `x-opencode-session`。为避免远程目录覆盖内联白名单，会移除 `models.listSource`。

## 备份、恢复与卸载

`setup.mjs` 每次写入前会在配置旁边创建备份：

```text
~/.gemini/config/config.json.backup-<时间戳>.json
```

恢复网关写入前的配置：

```bash
node scripts/setup.mjs --restore "~/.gemini/config/config.json.backup-2026-12-28T04-00-00-000Z.json"
```

路径请替换成实际存在的备份文件。恢复后同样需要完整退出并重开 Antigravity。也可以手动删除 `config.json` 里的 `gateway` 和 `models` 两段；但直接使用 `--restore` 更稳妥。

## 排查

| 现象 | 原因 / 处理 |
| --- | --- |
| 应用内对话报 `MissingSessionID` 或 HTTP 400 | `gateway.customHeaders.x-opencode-session` 丢了。重新运行 `node scripts/setup.mjs`，再重启 Antigravity。 |
| HTTP 401 / `API key has expired` | OpenCode Go key 失效。重新登录 OpenCode 或更新 `OPENCODE_GO_API_KEY`，然后重跑 `setup.mjs`。注意：key 以写入时的值为准，旧 key 不会自动刷新。 |
| 模型列表没变化 / 仍是旧列表 | Antigravity 只在启动时读取配置。完全退出所有 Antigravity 与 `language_server` 进程后重开；Windows 可用 `scripts/restart-antigravity.ps1`。 |
| 输出被截断到 4096 token | `models.list` 条目缺少 `maxOutputTokens`。用新版脚本重跑 `setup.mjs`（默认会写入上限），重启 App。 |
| 某模型 400 `Model does not support this protocol` | 该模型不是 chat 类型（如 decision），不要加入白名单。 |
| 某模型 403 `not available in your country` | 模型有地区限制（如 `gpt-6-luna-decision`），从白名单移除即可。 |
| 日志里出现 `exceeded the maximum placeholder limit (32)` | 白名单超过 32 个自定义模型，超出部分被跳过。裁剪 `--allow` 文件或换 profile。 |
| Antigravity 重启后是登录页 / 模型为空 | 网关配置没被读取。确认改的是 2.30+ 读取的 `~/.gemini/config/config.json`，且没有组织级 `admin_settings.json` / `AGY_LLM_GATEWAY_*` 覆盖。看 App 日志：`%APPDATA%\Antigravity\logs\language_server.log`（Windows）。 |
| 从脚本里启动 Antigravity 瞬间崩溃 | 当前 shell 可能设置了 `ELECTRON_RUN_AS_NODE=1`。使用 `scripts/restart-antigravity.ps1`，它会先清除该变量。 |

如何确认配置生效：看 Antigravity 的 `language_server.log`，应出现类似：

```text
[ModelConfig] Resolving models from Tier 1 (Inline models.list)
```

若看到 `Resolving models from Tier 3 (Gateway discovery at ...)`，说明 `models.list` 没被使用（可能 `models` 写错位置或配置被其他来源覆盖）。正常加载后不应再有 `placeholder limit (32)` 或 `output is capped at 4096 tokens` 警告。

## 限制与注意事项

- **非官方用法**：`gateway` 是 Enterprise Gateway 的配置，面向个人账号没有官方支持。Antigravity 升级后字段或行为可能改变；升级后若失效，请检查日志并对照上游文档。
- **没有 Google 登录**：网关模式下 Antigravity 不建立 Google 账号会话，原生 Gemini 模型、与 Google 账号/配额绑定的功能和云端能力不可用；切回原配置后恢复。
- **管理员策略优先**：`%ProgramData%\Antigravity\admin_settings.json`（Windows）及 `AGY_LLM_GATEWAY_*` 环境变量会覆盖用户配置；受管设备上此方案可能无法生效。
- **仅 chat 模型**：decision、embedding 模型不适合放入 Antigravity 的聊天模型列表。
- **32 个上限**：这是 Antigravity 的系统限制，任何 profile / 代理都不能让它在选择器里同时显示超过 32 个“内置目录之外”的模型；本方案用裁剪解决。
- **API Key 明文落盘**：配置里必须保存 key，Antigravity 才能直接鉴权。脚本不会打印或上传 key，也不会把 key 写进仓库；在 POSIX 上会尽量把配置文件设为 `0600`。请把 `~/.gemini/config/config.json` 当作敏感文件，不要提交或分享。备份文件也不应提交。
- **x-opencode-session**：默认值是固定的 `ses_antigravity_desktop_opencode_go`。OpenCode 用这个头做路由和 prompt cache 优化；固定值可用，但不是每个会话唯一。如需自定义，可传 `--session-id`。

## 附赠：Antigravity 中文界面（zh-ui/）

如果 Antigravity 的 **Settings → Appearance** 里还没有 **Language** 选项（账号尚未进入官方中文灰度），仓库里的 [`zh-ui/`](zh-ui/README.md) 提供一个 Windows 启动器：不修改安装目录，通过本机 CDP 注入运行配置，启用 Antigravity 自带的简体中文词库。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File zh-ui/install.ps1
# 完全退出 Antigravity 后，双击桌面上的“Antigravity 中文”
```

它和上面的 OpenCode Go 网关配置互相独立，可同时使用。细节、已验证结果与注意事项见 [`zh-ui/README.md`](zh-ui/README.md)。

## 原理与参考

- [Antigravity：选择模型（BYOK 限制）](https://antigravity.google/docs/models/)
- [Antigravity Enterprise Gateway：部署与模型配置](https://docs.cloud.google.com/gemini/enterprise/docs/ai-developer-tools/deploy-enterprise-gateway)
- [OpenCode Go](https://opencode.ai/docs/console/go/) 与 [OpenCode Harnesses（Base URL 与 API 路径）](https://opencode.ai/docs/console/harnesses/)
- [magpie 的 antigravity.go](https://github.com/yetone/magpie/blob/main/internal/agent/antigravity.go)：社区项目，展示了 Antigravity desktop 对 `gateway` 配置的读取方式，以及 32 个自定义模型上限。

这个仓库的核心是把经过验证的最小 `gateway` 配置和模型目录写成脚本，让 Antigravity 桌面端用自己的方式直连 OpenCode Go；`zh-ui/` 另外提供中文界面启动器。欢迎按自己的地区和模型偏好调整 `profiles/curated.json`。

## License

[MIT](LICENSE)

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
