# 雾杉 · DSH 插件发布指南

雾杉的 GitHub 仓库是 [DamonYanglong/mistcedar](https://github.com/DamonYanglong/mistcedar)。插件源码位于 [plugins/dsh](../plugins/dsh)，DSH 安装包名为 `dsh-mistcedar`。为兼容已有配置补丁，Cordis 条目的 `id` 仍为 `ai-memory-engine`。MCP 服务独立运行，根包、主命令与服务名均为 `mistcedar`。

DSH 插件通过 npm 和 GitHub Release 分发同一份预编译包，再向社区目录投稿。MCP 主包独立发版。以下只发布插件 1.0.5。

## 1. 在本地验证发行包

在干净的源码副本里使用 Node.js 22 或 24，确保命令行有 `tar`。确认插件版本、`engines.dsh` 和宿主依赖版本与测试结果相符。当前适配 DSH Desktop >=0.3.0-rc.4（含 0.3.x、0.4.x 及后续版本）。先在 [CHANGELOG.md](../CHANGELOG.md) 顶部写好对应版本的更新说明、兼容性与附件名。

~~~sh
npm ci
npm run typecheck
npm run build
npm test
npm run release:check
~~~

`release:check` 逐一核对压缩包的文件清单与构建内容，检查版本、入口、插件声明和中英文元数据，然后在 `dist/` 生成以下文件。命令不会访问 GitHub 或发布 npm 包。

| 文件 | 用途 |
| --- | --- |
| `dsh-mistcedar-1.0.5.tgz` | 插件安装包 |
| `dsh-mistcedar-1.0.5.tgz.sha256` | 与安装包一起上传的校验文件 |
| `Start-MistCedar.html` | 与 TGZ 放在同一目录，离线复制安装路径和核对文件完整性。内含本次包的校验值与安装提示 |
| `dsh-v1.0.5.md` | 从更新记录生成的 Release 正文 |
| `DamonYanglong__mistcedar--plugins-dsh.yml` | 发布后用于社区目录投稿 |

不要提交整个 `dist` 目录、开发配置、个人截图或记忆库。Windows 可用以下命令复核校验值。

~~~powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\dist\dsh-mistcedar-1.0.5.tgz
~~~

按 [DSH 组合包文档](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)在单独的 profile 验证安装。以下 PowerShell 示例只修改新开的终端进程中的变量。测试结束后关掉这个终端。

~~~powershell
$run = Join-Path $env:TEMP ("mistcedar-" + [guid]::NewGuid().ToString("N"))
$env:DSH_HOME = Join-Path $run "dsh"
$env:MEMORY_DIR = Join-Path $run "memory"
$file = (Resolve-Path .\dist\dsh-mistcedar-1.0.5.tgz).Path
dsh plugin --profile preview add --ignore-scripts $file
dsh plugin --profile preview peers check
dsh --profile preview --dump-config | Select-String 'dsh-mistcedar'
~~~

在独立配置分别验证旧版升级、登录提示和设备授权引导。不要将登录完成当作已确认上传。请检查静态能力扫描的证据，核对打包代码未引入动态执行的记忆文件头解析器。

使用独立测试库和匹配版本的桌面端检查插件名称、设置 → 记忆、搜索与展开原文。用虚构偏好确认保存成功，另开会话询问，检查召回和实际写入。仅新建工作区仍会共用默认记忆目录。桌面进程必须使用测试目录才能隔离数据。

## 2. 发布 npm 和 GitHub Release

确认 npm 账号、包名和[发布认证要求](https://docs.npmjs.com/creating-and-publishing-unscoped-public-packages/)。插件构建时包含共享核心，无需安装 MCP 主包。只从已验证的压缩包发布插件，避免误发缺少客户端的源码目录。主包有独立的版本和文件清单，仅在需要发布 MCP 时打包。先在仓库根执行预演。

~~~sh
npm whoami
npm publish ./dist/dsh-mistcedar-1.0.5.tgz --access public --ignore-scripts --registry=https://registry.npmjs.org/ --dry-run
~~~

核对文件清单和版本，确认不含个人数据，测试本地安装。正式发布时只对本次发版的包移除 `--dry-run`。通过 `npm view <包名>@<版本> dist.integrity` 核对完整性，并在干净环境安装验证。npm 上已发布的名称与版本组合无法覆盖。更新共享核心后，如需让插件用户获得变更，须重新构建并发布新插件版本。

确认远端主分支包含插件源码和共享核心。检查工作区无未提交的变化，使用通过测试的提交 SHA 作为目标。下面的命令会在 GitHub 创建未公开的草稿并上传两个附件。已有同名草稿时请在原草稿核对版本和附件，避免重复创建。

~~~sh
gh release create dsh-v1.0.5 --repo DamonYanglong/mistcedar --draft --target "$(git rev-parse HEAD)" --title "雾杉 · MistCedar for DSH 1.0.5" --notes-file dist/dsh-v1.0.5.md dist/dsh-mistcedar-1.0.5.tgz dist/dsh-mistcedar-1.0.5.tgz.sha256
~~~

核对草稿目标提交、正文和附件，重新下载并比对 SHA-256。决定上线时再到 GitHub 公开草稿并验证匿名下载。源码归档缺少编译好的客户端，请指引用户选择手动上传的 `.tgz` 附件。

用户也可以在 DSH 自带的 **插件 → 添加插件** 中粘贴已校验的本地 `.tgz` 绝对路径。插件使用本地 Markdown，匹配到的内容可能送入用户选择的模型。1.0.2 默认关闭 Git 同步，1.0.3 会自动识别符合条件的专用记忆仓库，升级前请核对[同步条件和关闭方式](../plugins/dsh/README.md#同步)。

## 3. 提交社区目录

[dshmarket](https://github.com/dsh-market/dsh-market) 使用 [awesome-dsh-plugin 社区目录](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md)。公开发行包后，给仓库添加 `dsh-plugin` 主题，确认默认分支能读取 `plugins/dsh/package.json` 中的 `dsh.bundle`，并确认下方附件地址已经可下载。

向目录仓库提交一个仅更新 `data/plugins/DamonYanglong__mistcedar--plugins-dsh.yml` 的 PR。条目指向子包，`tarball` 指向预构建文件。维护者审核通过后才会收录。升级时同步更新固定版本链接。

~~~yaml
url: https://github.com/DamonYanglong/mistcedar/tree/main/plugins/dsh
name: DamonYanglong/mistcedar#dsh
category: memory
icon: https://raw.githubusercontent.com/DamonYanglong/mistcedar/main/plugins/dsh/icon.png
description:
  en: MistCedar recalls preferences across chats. Browse local Markdown, share a library with MCP, or sync through a private Git repository.
  zh: 雾杉在对话中记住偏好，跨会话召回。在设置中查看原文、选择本地记忆库或从私有 Git 仓库恢复，可与 MCP 共用。
tarball: https://github.com/DamonYanglong/mistcedar/releases/download/dsh-v1.0.5/dsh-mistcedar-1.0.5.tgz
~~~

## 4. 自定义索引

DSH 的[自定义插件索引](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.zh.md)没有预设来源，支持 npm 和固定 Git 提交。社区目录的 Release 附件字段不能直接填入这个索引。源码子目录需要构建，不能当作现成的安装目录。

社区目录会通过插件子包的 `name` 和 npm 元数据中的 `repository.url` 核验包归属。请保持二者准确，目录条目无需手填 npm 字段。

## 5. 验收社区市场

合并后检查 [公开目录](https://awesome-dsh-plugin.com/plugins.json) 中完整子目录 URL 对应的条目。核对 `npm`、`version`、`tarball` 和能力扫描结果。目录生成和 npm 镜像刷新各有延迟，发布 npm 成功不代表市场已切换来源。

分别用全新配置和已安装过上一版的配置检查发现页、已安装列表、重复安装保护和重启。固定版本的 GitHub 附件可能只提供仓库根标识，市场 1.88.6 在缺少 npm 映射时可能无法关联子目录。若发现页仍显示安装，以 DSH 自带的已安装列表和设置页核实结果。不得以反复卸载安装来验证用户的真实环境。
