import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { lstat, readFile, realpath, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { Storage } from '../../src/core/storage/index.ts'
import { validateLibrary, withLibraryWrite } from './guard.js'

const exec = promisify(execFile)
const syncMarker = /^# --- (?:mistcedar|ai-memory(?:-engine)?) sync ---\r?$/m
const queue = /^\.meta\/candidates-queue(?:\.[^/\\]+)?\.yaml$/
// 雾杉自己维护的记忆文件。只用来发现"记忆文件被 .gitignore 排除、推不上去"的情况，
// 从不用来限定记忆库能放什么：库里的内容以用户所有为准，同步时整库提交。
export const managed = /^(?:\.gitignore|\.gitattributes|(?:MEMORY|GUIDE)\.md|\.meta\/(?:registry|pending-conflicts)\.yaml|(?:principles|cases|details)\/[^/\\]+\.md)$/
const unmerged = ['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']

async function stat(path) {
  try { return await lstat(path) }
  catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

// 记忆库就是一个目录，里面还可以放规则、文档或任何别的东西。这里只回答"它是不是雾杉记忆库"，
// 不检查目录里还有什么。未显式开启时要求 .gitignore/.gitattributes 带同步标记，避免把无关的
// Git 仓库当成记忆库自动同步；显式开启（设置页或 gitSync: true）时以注册表为准。
// 其他条件都满足但还没有注册表时返回 'empty'，首次保存记忆后再开始同步。
export async function recognized(dir, explicit) {
  if (!explicit) {
    for (const file of ['.gitignore', '.gitattributes']) {
      const path = join(dir, file)
      if (!(await stat(path))?.isFile() || !syncMarker.test(await readFile(path, 'utf8'))) return false
    }
  }
  return (await stat(join(dir, '.meta/registry.yaml')))?.isFile() || 'empty'
}

const networkCommands = new Set(['fetch', 'push', 'ls-remote', 'clone'])
export function gitCommandTimeout(args) {
  for (let i = 0; i < args.length; i++) {
    const token = args[i]
    if (token === '-c' || token === '-C') { i++; continue }
    if (typeof token === 'string' && token.startsWith('-')) continue
    return networkCommands.has(token) ? 30000 : 8000
  }
  return 8000
}

export function commands(dir, signal, protocol) {
  const env = {
    ...process.env, GIT_CEILING_DIRECTORIES: dirname(dir), GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'Never', SSH_ASKPASS_REQUIRE: 'never', GIT_LITERAL_PATHSPECS: '1',
    GIT_AUTHOR_NAME: 'MistCedar', GIT_AUTHOR_EMAIL: 'mistcedar@localhost',
    GIT_COMMITTER_NAME: 'MistCedar', GIT_COMMITTER_EMAIL: 'mistcedar@localhost'
  }
  for (const key of ['DIR', 'WORK_TREE', 'COMMON_DIR', 'INDEX_FILE', 'OBJECT_DIRECTORY', 'ALTERNATE_OBJECT_DIRECTORIES']) {
    delete env['GIT_' + key]
  }
  // 初次接入时限制传输协议。继承宿主更严格的离线限制，禁止交互式 SSH 阻塞桌面端。
  if (protocol) {
    env.GIT_ALLOW_PROTOCOL = env.GIT_ALLOW_PROTOCOL == null || env.GIT_ALLOW_PROTOCOL.split(':').includes(protocol)
      ? protocol : ''
  }
  if (protocol === 'ssh' && !env.GIT_SSH && !env.GIT_SSH_COMMAND) {
    env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15'
  }
  return async (...args) => {
    const { stdout } = await exec('git', ['-C', dir, '-c', 'core.hooksPath=' + join(dir, '.git', 'HEAD'),
      '-c', 'commit.gpgSign=false', '-c', 'submodule.recurse=false', ...args], {
      env, signal, windowsHide: true, timeout: gitCommandTimeout(args), maxBuffer: 8 * 1024 * 1024
    })
    return stdout.trimEnd()
  }
}

export function localPath(path) {
  return typeof path === 'string' && isAbsolute(path) && !/^[\\/]{2}|[\x00-\x1f\x7f]/.test(path) &&
    (process.platform !== 'win32' || /^[A-Za-z]:[\\/]/.test(path)) &&
    !path.split(/[\\/]/).includes('..') && resolve(path) !== dirname(resolve(path))
}

export function remoteProtocol(url) {
  if (typeof url !== 'string' || url.length > 2048 || url !== url.trim() || /[\x00-\x1f\x7f]/.test(url)) {
    return
  }
  if (localPath(url)) return 'file'
  if (/(?:github_pat_|gh[pousr]_|glpat-)[a-zA-Z0-9_-]+|-----BEGIN [^\n]*PRIVATE KEY-----/.test(url)) return
  // SSH 仅接收主机、可选用户名和仓库路径，禁止选项、shell 片段和带凭据的 HTTP URL。
  if (!/[\s\\?#%"'`$|&;<>()[\]{}!]/.test(url)) {
    if (/^(?:https|ssh):\/\//.test(url)) {
      let parsed
      try { parsed = new URL(url) } catch { return }
      if (!parsed.hostname || parsed.hostname.startsWith('-') || parsed.pathname.length < 2 ||
          parsed.password || (parsed.protocol === 'https:' && url.includes('@')) ||
          (parsed.username && !/^[\w.][\w.-]{0,63}$/.test(parsed.username))) return
      return parsed.protocol.slice(0, -1)
    }
    if (/^[\w.][\w.-]{0,63}@[\w][\w.-]*:[\w~/.][\w~/.+-]*$/.test(url)) return 'ssh'
    // ~/.ssh/config 里的别名可自带用户名，例如 nas:/srv/memory.git。
    if (!/^(?:file|http|https|ssh|git|ext):/i.test(url) && /^[\w][\w.-]+:\/[\w~.][\w~/.+-]*$/.test(url)) return 'ssh'
  }
}

// 不依赖父仓库、全局默认推送目标或多个 URL 的顺序。
export async function destination(git, dir) {
  const top = await git('rev-parse', '--show-toplevel')
  if (!top || relative(await realpath(top), await realpath(dir))) return
  const remotes = await git('remote', '-v')
  if (!remotes) return null
  const match = /^([\w.-]+)\t(.+) \(fetch\)\r?\n\1\t\2 \(push\)$/.exec(remotes)
  if (!match || match[1].startsWith('-') || !remoteProtocol(match[2])) return
  const branch = await git('symbolic-ref', '--short', 'HEAD')
  return { remote: match[1], url: match[2], branch, ref: 'refs/remotes/' + match[1] + '/' + branch }
}

const records = output => output.split('\0').filter(Boolean)

// 提交记忆库里的全部变更，不替用户挑选文件：只排除本机候选队列，并尊重用户的 .gitignore。
// 非合并状态下，若索引里已有别的程序暂存的内容则中止，不把他人未完成的工作一并提交；
// 合并状态下遇到未解决的冲突也中止，交还给用户处理。
export async function commit(git, merging = false) {
  const status = records(await git('status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'))
  const paths = []
  for (const row of status) {
    const path = row.slice(3)
    const code = row.slice(0, 2)
    if (row.startsWith('?? ') && queue.test(path)) continue
    if (unmerged.includes(code) || (!merging && !['??', ' M', ' D'].includes(code))) throw new Error()
    paths.push(path)
  }
  for (let i = 0; i < paths.length; i += 200) await git('add', '--', ...paths.slice(i, i + 200))
  if (merging || paths.length) await git('commit', '-m', 'memory: sync MistCedar library')
}

async function pull(git, dir, target) {
  const { remote, ref, branch } = target
  await git('fetch', '--no-tags', '--no-recurse-submodules', '--refmap=', remote, 'refs/heads/' + branch + ':' + ref)
  const incoming = await git('rev-parse', '--verify', ref)
  if (incoming === await git('rev-parse', 'HEAD')) return
  const base = await git('merge-base', 'HEAD', incoming)
  if (base === incoming) return
  await commit(git)
  const fastForward = base === await git('rev-parse', 'HEAD')
  try {
    // 快进会绕过 --no-commit。先保留可撤销的合并现场，验证通过才移动本地分支。
    await git('merge', '--no-ff', '--no-edit', '--no-commit', incoming)
    if (fastForward) {
      await validateLibrary(dir)
      await git('merge', '--abort')
      await git('merge', '--ff-only', incoming)
    } else {
      // 两台设备各自新增记录后，union 合并的索引需要从独立文件重建。
      await new Storage(dir).rebuild()
      await validateLibrary(dir)
      await commit(git, true)
    }
  } catch (error) {
    if (await stat(join(dir, '.git/MERGE_HEAD'))) await commands(dir)('merge', '--abort')
    throw error
  }
}

async function push(git, target) {
  await commit(git)
  const head = await git('rev-parse', 'HEAD')
  const base = await git('rev-parse', '--verify', target.ref)
  if (base === head) return
  await git('merge-base', '--is-ancestor', base, head)
  // 只允许快进。若拉取后远端分支已被更新或删除，拒绝覆盖或重新创建。
  const branch = 'refs/heads/' + target.branch
  await git('push', '--no-follow-tags', '--no-recurse-submodules', '--force-with-lease=' + branch + ':' + base,
    target.remote, head + ':' + branch)
}

export const remoteId = url => createHash('sha256').update(url).digest('hex')

// 常见网盘客户端的文件夹名前缀 → 显示名。匹配不到的按原文件夹名显示。
// 名称后面必须是结尾、"-" 或空格，避免把 OneDriveTool 这类项目文件夹当成网盘。
// 模式按规范大小写书写且不带 /i：Linux 原样比较（区分大小写），其他平台把两边都小写化。
const clouds = [
  [/^OneDrive(?:$|[- ])/, 'OneDrive'], [/^Dropbox(?:$|[- ])/, 'Dropbox'],
  [/^Google ?Drive(?:$|[- ])/, 'Google Drive'], [/^iCloud(?:Drive)?(?:$|[- ])/, 'iCloud 云盘'],
  [/^(?:Nutstore|坚果云)(?:$|[- ])/, '坚果云'], [/^Nextcloud(?:$|[- ])/, 'Nextcloud'],
  [/^Box(?:$|[- ])/, 'Box'], [/^pCloud(?:$|[- ])/, 'pCloud'], [/^(?:Baidu|百度网盘)(?:$|[- ])/, '百度网盘'],
]
const lowerClouds = clouds.map(([pattern, name]) => [new RegExp(pattern.source.toLowerCase()), name])

// 识别记忆目录是否落在网盘等第三方同步范围内，只看路径，不读文件、不联网。
// 识别不出来返回 undefined：界面不显示任何同步信息，怎么同步由用户自己决定。
export async function syncProvider(dir, home = homedir(), platform = process.platform) {
  if (typeof dir !== 'string' || !isAbsolute(dir)) return
  const fold = value => platform === 'linux' ? value : value.toLowerCase()
  const table = platform === 'linux' ? clouds : lowerClouds
  const cloudName = label => table.find(([pattern]) => pattern.test(fold(label)))?.[1] ?? label
  const isCloud = label => table.some(([pattern]) => pattern.test(fold(label)))
  let path = resolve(dir)
  try { path = await realpath(dir) } catch { /* 目录暂不可达时按原路径比较 */ }
  const folded = fold(path)
  // dir 在 root 之下时返回原大小写的剩余路径（正好等于 root 时为空串），否则 undefined。
  // 只在比较时折叠大小写，截取始终按原路径，服务商名称才不会变成全小写。
  const within = root => {
    let target = root
    try { target = realpathSync(root) } catch { /* 未安装该客户端时按原路径比较 */ }
    const prefix = fold(target)
    if (folded === prefix) return ''
    return folded.startsWith(prefix + sep) ? path.slice(target.length + 1) : undefined
  }
  if (platform === 'darwin') {
    // 文件提供者风格的网盘都挂在 ~/Library/CloudStorage/<名称> 下，名称即服务商。
    const cloud = within(join(home, 'Library', 'CloudStorage'))
    if (cloud !== undefined) return cloud ? cloudName(cloud.split(sep)[0]) : undefined
    if (within(join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs')) !== undefined) return 'iCloud 云盘'
  }
  // 旧式客户端直接在家目录下建文件夹：~/OneDrive-个人、~/Dropbox、~/Google Drive、~/Nutstore 等。
  const first = within(home)
  if (first) {
    const label = first.split(sep)[0]
    if (isCloud(label)) return cloudName(label)
  }
}

export function librarySync(dir, setting, report, logger, expectedId) {
  const targets = new WeakMap()
  return async (action, signal, agent) => {
    if (setting === false) return
    try {
      if (!(await stat(dir))?.isDirectory() ||
          !(await stat(join(dir, '.git')))?.isDirectory() ||
          !(await stat(join(dir, '.git/config')))?.isFile()) return report('local')
      const eligibility = await recognized(dir, setting === true)
      if (eligibility !== true) {
        report('skipped')
        return eligibility === 'empty' ? 'empty' : undefined
      }
      const git = commands(dir, signal)
      const result = await withLibraryWrite(dir, signal, async () => {
        if (!(await stat(join(dir, '.git')))?.isDirectory() || await stat(join(dir, '.git/MERGE_HEAD')) ||
            await recognized(dir, setting === true) !== true) return report('skipped')
        const current = await destination(git, dir)
        if (current === null) return report('local')
        if (!current || (expectedId && remoteId(current.url) !== expectedId)) return report('skipped')
        // 待推标记只放在本机 .git，绑定已核对的远端与分支，不写入网址、凭据或正文。
        const key = createHash('sha256').update(JSON.stringify(current)).digest('hex')
        const pending = join(dir, '.git', 'mistcedar-pending-' + key)
        if ((targets.has(agent) || action !== 'pull') && targets.get(agent) !== key) return report('skipped')
        // 记忆文件若被 .gitignore 排除，其他设备就拿不到。这时不同步，而不是悄悄推一份缺页的库。
        const ignored = await git('ls-files', '-z', '--others', '--ignored', '--exclude-standard')
        if (records(ignored).some(path => managed.test(path))) return report('skipped')
        if (action === 'pull') {
          targets.set(agent, key)
          report('pulling')
          await pull(git, dir, current, setting === true)
          return (await stat(pending))?.isFile() ? 'pending' : true
        }
        if (!(await stat(pending))) await writeFile(pending, '', { flag: 'wx', mode: 0o600 })
        if (action === 'pending') return
        report('pushing')
        await push(git, current)
        await unlink(pending)
        return true
      })
      if (result === true) report('synced')
      return result
    } catch {
      report('error')
      if (!signal.aborted) {
        logger.warn('记忆库同步未完成，已保留本地数据。下轮会重试，请检查远端和网络。')
      }
      return false
    }
  }
}
