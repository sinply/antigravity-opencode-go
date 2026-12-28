# Antigravity 中文界面启动器

在官方 Language 设置还没灰度到你的账号时，用 Antigravity 桌面端**自带的简体中文词库**开启中文界面。不修改 `Antigravity.exe`、`app.asar` 或 `language_server.exe`，不破坏代码签名。

> 适用：**Windows** 上的 Antigravity App（测试版本 2.43.1，Electron 44.9.1）。界面上的中文覆盖取决于官方词库本身，未翻译的部分仍可能显示英文。

## 先看这里

- 如果 **Settings → Appearance → Language** 已经出现，请直接用官方设置里的“简体中文”，不需要本工具。
- 如果该选项不存在，说明账号尚未进入灰度；本工具通过本地注入临时启用内置词库。
- 本工具与仓库里的 OpenCode Go 网关配置互不影响，可以同时使用。

## 环境要求

- Windows 10 / 11
- Node.js **22+**（需要原生 `WebSocket`；已在 Node.js 26.15 上验证）
- 已安装 Antigravity 桌面端，并且至少正常启动过一次（生成 `%APPDATA%\Antigravity\app_storage.json`）

## 快速开始

```powershell
# 1. 在仓库目录下创建桌面快捷方式“Antigravity 中文”
powershell -NoProfile -ExecutionPolicy Bypass -File zh-ui/install.ps1

# 2. 先从托盘完全退出 Antigravity（包括后台进程）
# 3. 双击桌面上的“Antigravity 中文”
```

也可以直接命令行运行：

```powershell
node zh-ui/launch-zh.mjs
```

启动成功后终端会显示类似：

```text
注入成功: devMode=true, locale=zh-CN, htmlLang=zh-CN, 含中文=true
中文界面已启用；启动器将保持运行，以便重载/新窗口时重新注入。关闭 Antigravity 后本启动器会自动结束。
```

如果安装位置不在默认路径，可用环境变量 `ANTIGRAVITY_EXE` 指定 `Antigravity.exe` 的完整路径。

## 工作原理

短版：官方前端在 `window.__APP_CONFIG__.devMode` 为 true 且配置里存在 `enable-i18n` 覆盖项时，才会读取内置多语言词库。普通启动时这两个条件都由服务端灰度控制，所以只改 `app_storage.json` 不够。

启动器做三件事：

1. 备份 `%APPDATA%\Antigravity\app_storage.json` 为 `app_storage.json.bak-i18n`（只备份一次），然后在 `jetski.developer.customFlagOverrides` 这个 **JSON 字符串**里合并 `{"enable-i18n": true}`，并写入 `agy.locale = "zh-CN"`；
2. 以 `--remote-debugging-port=19222 --remote-debugging-address=127.0.0.1` 启动 Antigravity，只监听本机回环地址；同时从子进程环境里移除可能干扰启动的 `ELECTRON_RUN_AS_NODE`；
3. 通过 CDP 对 `127.0.0.1` 的界面执行 `Page.addScriptToEvaluateOnNewDocument`，在页面脚本执行前把 `window.__APP_CONFIG__` 的 `devMode` 强制为 `true`、`locale` 强制为 `zh-CN`，然后重载页面。启动器会保持运行，页面刷新或新开窗口时自动重新注入。

内置词库位于 `resources\bin\language_server.exe`（`i18n/zh-CN.json` 等），由本机 `language_server` 提供，不依赖外网下载。

## 已验证

验证环境：Windows、Antigravity App 2.43.1、Node.js 26.15，验证时间 2026-12-28。

- `devMode=true`、`locale=zh-CN`、`document.documentElement.lang=zh-CN`
- 页面侧栏与欢迎语显示中文
- 浏览器缓存中出现 `/i18n/zh-CN.json`
- 未修改安装目录下的任何文件

## 注意事项

- **不要同时启动两份**：如果 Antigravity 已经在运行（包括托盘驻留），`launch-zh.mjs` 会直接退出并提示先完全退出。启动器不会强制结束正在运行的实例，避免丢失未保存的会话。
- **调试端口**：启动器运行期间，本机 `127.0.0.1:19222` 对外开放 CDP 调试接口，本机其他程序理论上可以借此控制 Antigravity。不要在不可信的本机环境中长期运行；关闭 Antigravity 后启动器会自动退出并释放端口。
- **回到英文**：关闭 Antigravity 后，直接用原图标正常启动即可（未带注入参数时是英文界面）。`app_storage.json` 中残留的 `enable-i18n` 覆盖项不会让普通启动变中文；若要彻底清理，可删除该键，或用 `app_storage.json.bak-i18n` 还原（会覆盖之后的设置，请先确认）。
- **应用更新**：官方修复灰度后（设置里出现 Language），建议改用官方设置并停用本工具。若应用升级导致注入失效，启动器校验不会成功，请查看终端输出。
- **非官方方案**：依赖 Antigravity 当前前端的内部配置键与内置词库路径，后续版本可能变化。
- **仅 Windows**：脚本使用 `%LOCALAPPDATA%`、`%APPDATA%` 与 `tasklist`，未适配 macOS / Linux。

## 文件说明

| 文件 | 作用 |
| --- | --- |
| `launch-zh.mjs` | 启动器主体：写配置、启动、CDP 注入与校验 |
| `launch-zh.vbs` | 无窗口运行 `launch-zh.mjs`，供桌面快捷方式调用 |
| `install.ps1` | 在桌面创建“Antigravity 中文”快捷方式 |

## License

与仓库一致，见上级目录的 [LICENSE](../LICENSE)。
