<p align="center"><img src="https://raw.githubusercontent.com/DamonYanglong/mistcedar/main/plugins/dsh/icon.png" width="72" alt=""></p>

# 雾杉 · MistCedar

**让 AI 助手在新会话里记得你的偏好。** 雾杉把每条记忆保存为本地 Markdown 文件。DeepSeek Harness、Claude Code 和 Codex 可以共用同一个目录，换客户端也能查到原文。

[DSH 安装与使用](https://github.com/DamonYanglong/mistcedar/tree/main/plugins/dsh) · [Claude Code](https://github.com/DamonYanglong/mistcedar/blob/main/docs/claude-code.md) · [Codex](https://github.com/DamonYanglong/mistcedar/blob/main/docs/codex-integration.md) · [更新记录](https://github.com/DamonYanglong/mistcedar/blob/main/CHANGELOG.md) · [发行包](https://github.com/DamonYanglong/mistcedar/releases)

## 在 DSH 中试一次

在 **设置 → 记忆** 新建本地记忆库、打开已有 MCP 目录，或从私有 Git 仓库恢复。只在本机使用时无需 Git 账号。已有记忆时，展开 **记忆库设置** 可切换目录、测试连接和同步。查看[图文介绍](docs/dsh-introduction.md)和[首次使用说明](plugins/dsh/README.md#第一次打开)。

下面是两次独立会话中的示例。第一轮表达习惯，第二轮只问落款。

| 会话 | 用户输入 | 结果 |
| --- | --- | --- |
| 第一次 | 我习惯把雪枫笺的落款统一写成云帆六号 | 模型判断值得保存，写入一条个人偏好 |
| 新会话 | 雪枫笺的落款是什么？只回答落款。 | 云帆六号 |

在 **设置 → 记忆** 搜索“雪枫笺”，展开条目就能检查原文、关键词和来源。记忆原文只读，AI 在普通对话中整理记忆。用户无需切换到创造模式。

<details>
<summary>查看实际截图（虚构数据）</summary>

![在 DSH 设置中搜索雪枫笺并展开一条原则记忆](https://raw.githubusercontent.com/DamonYanglong/mistcedar/main/docs/images/dsh-settings.png)

</details>

## 安装

### MCP 客户端

使用 Node.js 22 或 24 安装 [mistcedar](https://www.npmjs.com/package/mistcedar)，然后在客户端把 MCP 服务名和启动命令都设为 `mistcedar`，传输方式选择 stdio。将环境变量 `MEMORY_DIR` 设为记忆目录的绝对路径，例如 `/home/you/ai-memory/memory`。首次连接后调用 `get_memory_stats` 核对目录。

~~~sh
npm install -g mistcedar
~~~

如果客户端找不到全局命令，可改用 `npx`，参数为 `["-y", "mistcedar@0.1.0"]`。同一个客户端只需注册一次。

### DeepSeek Harness Desktop

目前适配 **DSH ^0.3.0-rc.4**（支持 0.3.0-rc.4 与 0.3.0-rc.5）。[dsh-mistcedar](https://www.npmjs.com/package/dsh-mistcedar) 已将记忆核心打包进插件，只用 DSH 时无需安装 MCP 主包或另配模型密钥。

1. 在 DSH 自带的 **插件 → 已安装** 中查找 **雾杉 · MistCedar**。已有 1.0.4 时打开右侧开关即可。旧版本用户请先阅读[升级说明](docs/dsh-install.md#从旧版升级)。社区市场对部分 GitHub 附件仍会显示“安装”，请勿重复安装。
2. 首次安装时，打开 **插件 → 添加插件**，在包名框输入 `dsh-mistcedar@1.0.4`，优先使用 npm 官方源。也可以粘贴已校验的 `dsh-mistcedar-1.0.4.tgz` 绝对路径。看到“已安装”后，点击 **立即启用**。
3. 打开 **设置 → 记忆**。新电脑可直接选择 **新建本地记忆库**。如果原来的条目没有显示，先检查[目录选择规则](plugins/dsh/README.md#接入原有记忆库)。新建工作区仍然使用同一份共享库。

遇到“安装中”长时间不结束、重复安装提示或看不到记忆入口时，请看[桌面端安装与故障排查](docs/dsh-install.md)。

DSH Web 用户可运行 `dsh plugin --profile web add dsh-mistcedar@1.0.4`。预编译包和校验文件可在 [Releases](https://github.com/DamonYanglong/mistcedar/releases) 获取。换电脑时，可选择 **从远端恢复**，也可以复制完整记忆目录（含隐藏的 `.meta`）后打开。安装包不携带个人数据。

### 从源码构建

建议使用 Node.js 22 或 24。以下命令在仓库根目录安装依赖并编译引擎。

~~~sh
git clone https://github.com/DamonYanglong/mistcedar.git
cd mistcedar
npm ci
npm run build
~~~

`npm ci` 按 [package-lock.json](package-lock.json) 安装 SDK、解析库和构建工具等依赖。雾杉引擎的代码来自刚克隆的仓库。MCP 客户端运行本机编译的 `dist/adapters/claude-code/mcp-server.js`，DSH 插件在打包时包含同一套核心代码。两种方式都无需从 npm 单独安装雾杉。

根包、MCP 服务和主命令都叫 `mistcedar`。从源码接入时，直接用 `node` 加上服务入口的绝对路径启动。需要命令行入口时，可在编译后运行 `npm link`，再用 `mistcedar` 启动 stdio 服务。DSH 原生插件的包名为 `dsh-mistcedar`。

| 客户端 | 接下来做什么 |
| --- | --- |
| DSH | 运行 `npm run pack:dsh`，在插件管理器选择 `dist/dsh-mistcedar`。直接选择源码目录会缺少编译好的客户端 |
| Claude Code | 运行 `node dist/bin/setup.js`，检查变更计划后安装。只需 MCP 时可[手动配置](docs/claude-code.md#手动注册-mcp) |
| Codex | 按[接入指南](docs/codex-integration.md)注册本地 MCP 服务。按需配置 Hooks |

## 同一份记忆怎样跨客户端使用

[共享核心](src/core)负责提取候选、检索、写入和冲突处理。不同客户端负责在合适的时间把信息交给模型。

| 接入方式 | 什么时候读取 | 什么时候写入 |
| --- | --- | --- |
| [DSH 原生插件](plugins/dsh) | 每轮根据用户输入匹配最多三条摘要，需要时查原文 | 模型从本轮用户原文选取候选，调用 `ame_save` |
| [MCP 服务](src/adapters/claude-code/mcp-server.ts) | 客户端按需调用 `search_memory`、`read_memory`，可选用 Hooks 加载导览 | 宿主审核后调用 `store_memory`，也可以手动回顾候选 |

**共享目录是关键。** DSH 默认使用 `~/ai-memory/memory`，Claude Code 安装向导也建议此路径。手动配置 MCP 时请把 `MEMORY_DIR` 设为同一个绝对路径，否则服务会使用工作目录下的 `memory/`。DSH 不会继承 MCP 子进程的环境变量。

每条记忆在 `principles/`、`details/` 或 `cases/` 中有独立文件。`MEMORY.md` 是索引，`.meta/registry.yaml` 保存检索信息。可选的 `GUIDE.md` 用于启动时的简短导览。详见[存储、检索与多机同步](docs/claude-code.md)。

## 隐私与使用边界

- 记忆以明文存放。召回内容和工具结果可能进入所选模型的请求与会话记录。请勿输入密钥或凭据。
- 候选筛选主要针对中文。模型可能跳过候选，确认写入请查看设置页或工具返回值。遇到矛盾时，在原会话中选择保留、替换或共存。
- 从 1.0.2 升级到 1.0.3 时，如果没有界面配置，雾杉在识别到带同步标记、配置单一远端的专用雾杉仓库后会尝试同步。升级前请核对私有远端，需要关闭时先设 `gitSync: false`。避免多个客户端同时写入或同步。
- 共享库中的个人偏好可能跨项目生效。把仅适用于某个仓库的约定保留在对应项目中。

## 从 AI Memory Engine 升级

**每台用过旧 MCP 的机器各执行一次。** 保留本地路径、`MEMORY_DIR` 和记忆仓库的远端地址。先保存代码仓库里的本地改动，再在该机器实际运行的引擎源码目录更新代码并预览。

~~~sh
git remote set-url origin https://github.com/DamonYanglong/mistcedar.git
git pull --ff-only
npm ci
npm run build
npm run migrate
~~~

确认列表后运行 `npm run migrate -- --apply`。脚本将 `ai-memory-engine` 改为 `mistcedar`，在 `~/.mistcedar/backups/` 备份原配置。备份可能含有凭据，请留在本机。脚本遇到冲突会停止，重复执行不会重复注册。

- 自动检查 Claude Code 用户配置、Codex 标准 MCP 表、ZCode CLI 和 DSH 桌面端的 MCP 客户端配置。项目单独使用的 `.mcp.json` 可通过 `npm run migrate -- --mcp-file /path/to/.mcp.json` 预览，追加 `--apply` 执行。其他自定义启动器和工具权限请核对服务名。
- 原先使用 `node` 和绝对路径启动的配置沿用原路径。直接调用旧命令的用户需先在编译后执行 `npm link`。辅助命令的前缀也从 `ai-memory-` 改为 `mistcedar-`。使用 `node dist/bin/*.js` 的 Hooks 路径不变。
- 重新加载客户端，在新会话调用 `get_memory_stats` 核对原有条目。服务改名不会搬动、同步或重建记忆文件。

**只用 DSH 原生插件时**，无需配置 MCP。若安装过 `dsh-ai-memory-engine` 或 `dsh-ame-demo`，请记录自定义配置并停用旧插件，再启用 `dsh-mistcedar`。核对目录和同步设置后，在 **设置 → 记忆** 查看原有条目。演示库与个人记忆库相互独立。
## 开发与发布

~~~sh
npm run typecheck
npm run build
npm test
npm run release:check
~~~

`release:check` 只在本地打包、检查文件并生成校验值和发布材料。详见[发布流程](docs/dsh-release.md)。

[MIT 许可证](LICENSE)
