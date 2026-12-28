# 雾杉更新记录

这里记录 DSH 原生插件的版本。MCP 服务使用单独的版本号，根包、主命令和服务名统一为 `mistcedar`。

## 1.0.5

雾杉 · MistCedar，适配 **DSH Desktop >=0.3.0-rc.4**（含 0.3.x、0.4.x 及后续版本）。安装包为 `dsh-mistcedar-1.0.5.tgz`。

- **兼容 DSH 0.4.0 及后续版本。** 1.0.4 的宿主范围 `^0.3.0-rc.4` 上界停在 0.4.0 之前，升级到 DSH 0.4.0-rc.1 后插件会被标记 `incompatible-version` 并拒载。现改为只保留下界 `>=0.3.0-rc.4`，DSH 后续版本不再因版本范围拒载。已对照 0.4.0-rc.1 的升级指南与源码核实，插件用到的宿主接口（`createUserMessage`、`agent/pre-step`、`agent/turn-stopping`、工具注册、设置页插槽）均未变化，本次不含功能改动。

桌面版先到 **插件 → 已安装插件** 查看是否有 `dsh-mistcedar`。已装本地 TGZ 时，新包使用[本地升级流程](https://github.com/DamonYanglong/mistcedar/blob/main/docs/dsh-install.md)。新用户可在 **插件 → 添加插件** 输入 [`dsh-mistcedar@1.0.5`](https://www.npmjs.com/package/dsh-mistcedar/v/1.0.5) 或已校验的本地 TGZ 绝对路径，安装后点 **立即启用**。

[安装、迁移与同步说明](https://github.com/DamonYanglong/mistcedar/tree/main/plugins/dsh)

## 1.0.4

雾杉 · MistCedar，适配 **DSH Desktop ^0.3.0-rc.4**（支持 0.3.0-rc.4 与 0.3.0-rc.5）。安装包为 `dsh-mistcedar-1.0.4.tgz`。

- **记忆库不再限定文件范围。** 库就是一个目录，里面放什么由你决定。Git 同步改为提交整个目录：规则、文档等其他内容一并拉取、提交、推送，`.gitignore` 照常生效，只有本机候选队列留在本机。**从远端恢复** 和 **连接空仓库** 同样接受混有其他内容的仓库，子目录按原样复制。仍只认含 `.meta/registry.yaml` 且正文完整的记忆库。
- **非 Git 模式不显示 Git 信息。** 目录不是 Git 仓库时，设置页不再出现同步状态徽标和"连接空仓库"入口；该入口移到 **记忆库设置 → 切换记忆库**。跨设备交给网盘等第三方时，雾杉只负责整理和召回。
- **识别网盘同步。** 目录位于 OneDrive、iCloud 云盘、Dropbox、Google Drive、坚果云、Nextcloud 等网盘同步范围内时，设置页标出"由某某同步"。只看路径，不读文件、不联网；识别不出就不显示。
- 同步被跳过（目录未识别、远端与设置不符、记忆文件被忽略）时不再当作 Git 出错处理：不再展开 SSH / 凭据帮助，状态显示"待检查"并给出对应提示。
- 放宽宿主兼容范围至 `^0.3.0-rc.4`（兼容 DSH Desktop 0.3.0-rc.5），将网络类 Git 同步命令超时放宽至 30 秒；补充 macOS 软链配置迁移兼容与 CLI `--zcode` JSON 输出支持。

桌面版先到 **插件 → 已安装插件** 查看是否有 `dsh-mistcedar`。已装本地 TGZ 时，新包使用[本地升级流程](https://github.com/DamonYanglong/mistcedar/blob/main/docs/dsh-install.md)。新用户可在 **插件 → 添加插件** 输入 [`dsh-mistcedar@1.0.4`](https://www.npmjs.com/package/dsh-mistcedar/v/1.0.4) 或已校验的本地 TGZ 绝对路径，安装后点 **立即启用**。

[安装、迁移与同步说明](https://github.com/DamonYanglong/mistcedar/tree/main/plugins/dsh)

## 1.0.3

雾杉 · MistCedar，适配 **DSH Desktop 0.3.0-rc.4**。安装包为 `dsh-mistcedar-1.0.3.tgz`。

- 在 **设置 → 记忆** 新建本地库、打开已有库，或从私有 Git 仓库恢复。可选择目录或输入绝对路径，切换会保留原库。
- 在 **记忆库设置** 测试连接、确认首传到空仓库、手动同步，或开关自动同步。支持 SSH、HTTPS 和本地 Git 裸仓库，复用系统 Git 身份。
- 使用 GitHub.com 的 HTTPS 地址时，桌面端可通过已启用的 Git Credential Manager 从浏览器登录。授权后仅测试连接。Web 版和 SSH 连接显示对应的配置指导。
- 安装说明覆盖首次安装、旧版升级和本地安装。连接失败时按网络、SSH 主机信任、凭据和仓库权限等原因给出处理办法。
- Markdown 文件头仅解析 YAML 数据，移除随旧解析器引入的脚本执行代码。保留对无文件头记忆和旧版日期、换行格式的支持。
- 首次上传需要明确确认。非空目标、无效记忆库和不安全的地址会被拒绝。已确认的远端地址变化时自动同步暂停。
- **升级提醒**　符合条件的独立雾杉 Git 记忆库将默认尝试同步。升级前请核对私有远端。如果其他客户端已在同步，或希望只保存在本机，请先设置 `gitSync: false`。普通目录不会自动建仓或上传。
- 在不同用户目录验证安装、重启和迁移。保留现有插件 ID 和包名，安装包不携带个人数据。

桌面版先到 **插件 → 已安装插件** 查看是否有 `dsh-mistcedar`。已装本地 TGZ 时，新包使用[本地升级流程](https://github.com/DamonYanglong/mistcedar/blob/main/docs/dsh-install.md)。新用户可在 **插件 → 添加插件** 输入 [`dsh-mistcedar@1.0.3`](https://www.npmjs.com/package/dsh-mistcedar/v/1.0.3) 或已校验的本地 TGZ 绝对路径，安装后点 **立即启用**。市场卡片可能仍显示安装按钮，是否启用以 DSH 自带插件列表及设置页为准。

[安装、迁移与同步说明](https://github.com/DamonYanglong/mistcedar/tree/main/plugins/dsh)

## 1.0.2

雾杉（MistCedar）让 DeepSeek Harness 和 MCP 客户端共用本地 Markdown 记忆库。兼容 **DSH Desktop 0.3.0-rc.4**，插件包名为 `dsh-mistcedar`。

- 在普通工作区对话中识别中文偏好，模型核实后保存。新会话根据问题匹配相关摘要。
- 在 **设置 → 记忆** 按摘要或关键词搜索，按原则、细节和案例筛选，展开查看原文。
- 新增中英文插件名称、介绍和图标。DSH 包名改为 `dsh-mistcedar`，记忆目录保持不变。另有 MCP 配置的用户可按[迁移说明](https://github.com/DamonYanglong/mistcedar#从-ai-memory-engine-升级)更新服务名。
- 补充“请勿保存”“别读我的记忆”等拒绝表达的处理。查询项目、环境或历史时，需要明确说明检索意图。
- 修正 Claude Code 安装示例，支持从标准输入读取提示，避免改名后的重复安装。手动回顾命令会保留未审核的候选。

### 安装和升级

如果安装过 `dsh-ai-memory-engine` 或 `dsh-ame-demo`，请先记录自定义配置并停用旧插件。下载 `dsh-mistcedar-1.0.2.tgz` 及对应的 `.sha256` 校验文件。核对后解压到固定目录，在 **插件 → 添加插件** 中选择里面的 `package` 文件夹。确认记忆目录和同步设置后启用雾杉，在 **设置 → 记忆** 核对原有条目。

记忆以明文保存，默认目录为 `~/ai-memory/memory`。相关摘要或原文可能进入宿主模型请求。插件自身的 Git 同步默认关闭。请避免多个客户端同时写入同一个目录。

[完整安装与数据说明](https://github.com/DamonYanglong/mistcedar/tree/main/plugins/dsh)

## 1.0.1

本地验证版。修复 Windows 换行导致索引重复分组的问题，减少模型整理记忆时的过程说明。验证了独立会话间的偏好召回。

## 1.0.0

本地验证版。接入共享引擎，加入只读设置页、原生检索与保存工具，以及需要用户裁决的冲突处理。
